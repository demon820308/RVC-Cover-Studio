"""Stage 1 verification: standalone Python runtime, weight checks, and API session auth."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
APP_DIR = REPO_ROOT / "app"
sys.path.insert(0, str(APP_DIR))

import rvc_manager  # noqa: E402
import rvc_studio  # noqa: E402


def test_standalone_python_path() -> None:
    mgr = rvc_manager.RvcManager(out_dir=REPO_ROOT / "data")
    py = mgr.venv_python()
    assert py.is_file(), f"Missing python executable: {py}"
    assert "rvc-venv" not in str(py), f"Still resolving legacy rvc-venv instead of runtime/python: {py}"
    assert not (py.parent / "pyvenv.cfg").exists(), "Standalone runtime/python should not depend on pyvenv.cfg"
    st = mgr.get_status()
    assert st["venv_ready"] is True
    assert st["weights_ready"] is True, f"Missing core weights: {st['missing_weights']}"
    assert st["train_ready"] is True
    assert st["missing_weights"] == []


def test_missing_weights_detection() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        old = os.environ.get("YOYO_MODELS_DIR")
        os.environ["YOYO_MODELS_DIR"] = tmp
        try:
            mgr = rvc_manager.RvcManager(out_dir=Path(tmp) / "data")
            st = mgr.get_status()
            assert st["weights_ready"] is False
            assert st["train_ready"] is False
            assert len(st["missing_weights"]) == 6, f"Expected 6 missing core files, got {st['missing_weights']}"
        finally:
            if old is None:
                os.environ.pop("YOYO_MODELS_DIR", None)
            else:
                os.environ["YOYO_MODELS_DIR"] = old


def test_worker_selftest() -> None:
    py = REPO_ROOT / "runtime" / "python" / "python.exe"
    proc = subprocess.run(
        [str(py), str(APP_DIR / "rvc_worker.py"), "selftest"],
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert proc.returncode == 0, f"selftest failed ({proc.returncode}): {proc.stdout}\n{proc.stderr}"
    lines = [l.strip() for l in proc.stdout.splitlines() if l.strip().startswith("{")]
    assert lines, f"No JSON output from selftest: {proc.stdout}"
    ev = json.loads(lines[-1])
    assert ev.get("event") == "done" and ev.get("cuda_available") is True, f"Unexpected selftest payload: {ev}"


def test_studio_session_auth_and_health() -> None:
    rvc_studio.AUTH_ENABLED = True
    srv = ThreadingHTTPServer(("127.0.0.1", 0), rvc_studio.Handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        base = f"http://127.0.0.1:{port}"
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f"{base}/api/studio/rvc/health", timeout=5) as r:
            assert json.loads(r.read())["ok"] is True

        # Unauthenticated POST must be rejected with 403
        req = urllib.request.Request(f"{base}/api/studio/rvc/logs/clear", method="POST", data=b"")
        try:
            opener.open(req, timeout=5)
            raise AssertionError("Expected 403 for unauthenticated POST")
        except urllib.error.HTTPError as err:
            assert err.code == 403, f"Expected 403, got {err.code}"

        # Authenticated POST via X-YoYo-Token succeeds
        req_ok = urllib.request.Request(
            f"{base}/api/studio/rvc/logs/clear",
            method="POST",
            data=b"",
            headers={"X-YoYo-Token": rvc_studio.SESSION_TOKEN},
        )
        with opener.open(req_ok, timeout=5) as r:
            assert json.loads(r.read())["ok"] is True
    finally:
        srv.shutdown()
        srv.server_close()


def test_recording_skip_vocal_sep_pipeline() -> None:
    import rvc_worker

    with tempfile.TemporaryDirectory() as tmp:
        dummy = Path(tmp) / "mic.wav"
        dummy.write_bytes(b"RIFF")
        # All 3 separation stages skipped -> returns input directly without loading Separator
        res = rvc_worker.run_separation_pipeline(
            input_path=dummy,
            out_dir=Path(tmp) / "out",
            sep_model_dir=Path(tmp),
            remove_backing=False,
            remove_reverb=False,
            skip_vocal_sep=True,
        )
        assert res == {"vocals": dummy}, f"Unexpected result: {res}"

    # Verify CLI exposes --skip-vocal-sep on train subcommand
    py = REPO_ROOT / "runtime" / "python" / "python.exe"
    proc = subprocess.run(
        [str(py), str(APP_DIR / "rvc_worker.py"), "train", "--help"],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert proc.returncode == 0 and "--skip-vocal-sep" in proc.stdout, proc.stdout + proc.stderr


def test_settings_storage_and_clean_cache():
    import rvc_manager
    with tempfile.TemporaryDirectory() as tmp:
        out_dir = Path(tmp) / "data"
        mgr = rvc_manager.RvcManager(out_dir=out_dir)
        sample = mgr.uploads_dir / "u1" / "clip.wav"
        sample.parent.mkdir(parents=True, exist_ok=True)
        sample.write_bytes(b"0" * 4096)

        info = mgr.get_storage_info()
        assert info["data_dir"] == str(out_dir)
        assert info["cache_bytes"] >= 4096

        # Refuse cache cleanup while a job is active
        mgr._job["active"] = True
        try:
            try:
                mgr.clean_cache()
                assert False, "Expected clean_cache to refuse while job is active"
            except RuntimeError:
                pass
        finally:
            mgr._job["active"] = False

        cleaned = mgr.clean_cache()
        assert cleaned["freed_bytes"] >= 4096 and cleaned["cache_bytes"] == 0
        assert mgr.uploads_dir.is_dir()


if __name__ == "__main__":
    test_standalone_python_path()
    test_missing_weights_detection()
    test_worker_selftest()
    test_studio_session_auth_and_health()
    test_recording_skip_vocal_sep_pipeline()
    test_settings_storage_and_clean_cache()
    print("ALL STAGE 1 TESTS PASSED")
