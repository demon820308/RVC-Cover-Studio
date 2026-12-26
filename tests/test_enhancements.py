"""Tests for ES module static routing, dynamic de-esser, and async lyrics alignment VRAM staggering."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import numpy as np
import soundfile as sf

REPO_ROOT = Path(__file__).resolve().parent.parent
APP_DIR = REPO_ROOT / "app"
sys.path.insert(0, str(APP_DIR))

import rvc_manager  # noqa: E402
import rvc_studio  # noqa: E402


def test_js_module_routes() -> None:
    srv = ThreadingHTTPServer(("127.0.0.1", 0), rvc_studio.Handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        base = f"http://127.0.0.1:{port}"
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for name in ("state.js", "player-lyrics.js", "detail-mixer.js", "recorder.js", "modals.js", "main.js"):
            with opener.open(f"{base}/js/{name}", timeout=5) as r:
                assert r.status == 200
                assert "javascript" in r.headers.get("Content-Type", "")
                body = r.read()
                assert len(body) > 100
        # Ensure traversal / unknown paths are rejected
        for bad in ("/js/../rvc_studio.py", "/js/missing.js"):
            try:
                opener.open(f"{base}{bad}", timeout=5)
                raise AssertionError(f"Expected 404 for {bad}")
            except urllib.error.HTTPError as err:
                assert err.code == 404, f"Expected 404 for {bad}, got {err.code}"
    finally:
        srv.shutdown()
        srv.server_close()


def test_remix_deesser_attenuates_sibilance() -> None:
    sr = 44100
    dur = 1.5
    t = np.arange(int(sr * dur), dtype=np.float32) / sr
    # 400 Hz sustained body + brief loud 7.5 kHz sibilance burst (0.5s - 0.8s)
    body = 0.25 * np.sin(2 * np.pi * 400.0 * t)
    sib = np.where((t >= 0.5) & (t < 0.8), 0.35 * np.sin(2 * np.pi * 7500.0 * t), 0.0).astype(np.float32)
    dry = (body + sib).astype(np.float32)
    inst = np.zeros((dry.size, 2), dtype=np.float32)

    def _band_rms(x: np.ndarray, lo: float, hi: float, s0: float, s1: float) -> float:
        seg = x[int(s0 * sr) : int(s1 * sr)]
        spec = np.fft.rfft(seg)
        freqs = np.fft.rfftfreq(seg.size, d=1.0 / sr)
        mask = (freqs >= lo) & (freqs <= hi)
        return float(np.sqrt(np.mean(np.fft.irfft(spec * mask, n=seg.size) ** 2)))

    with tempfile.TemporaryDirectory() as tmp:
        mgr = rvc_manager.RvcManager(out_dir=Path(tmp) / "data")
        cid = "vc_deess1"
        cdir = mgr.voice_covers_dir / cid
        cdir.mkdir(parents=True, exist_ok=True)
        sf.write(str(cdir / "vocals_dry.wav"), dry, sr, subtype="PCM_16")
        sf.write(str(cdir / "instrumental.wav"), inst, sr, subtype="PCM_16")
        (cdir / "meta.json").write_text(json.dumps({"reverb": 0.0}), encoding="utf-8")

        res0 = mgr.remix_cover(cid, reverb=0.0, deesser=0.0)
        assert res0["deesser"] == 0.0
        voc0, _ = sf.read(str(cdir / "vocals.wav"), dtype="float32", always_2d=True)
        sib0 = _band_rms(voc0[:, 0], 6000, 9000, 0.55, 0.75)
        body0 = _band_rms(voc0[:, 0], 300, 500, 0.1, 0.3)

        res1 = mgr.remix_cover(cid, reverb=0.0, deesser=0.9)
        assert abs(res1["deesser"] - 0.9) < 1e-3
        voc1, _ = sf.read(str(cdir / "vocals.wav"), dtype="float32", always_2d=True)
        sib1 = _band_rms(voc1[:, 0], 6000, 9000, 0.55, 0.75)
        body1 = _band_rms(voc1[:, 0], 300, 500, 0.1, 0.3)

        assert sib1 < sib0 * 0.6, f"Expected strong sibilance cut: before={sib0:.4f}, after={sib1:.4f}"
        assert abs(body1 - body0) < body0 * 0.05, f"Body tone shifted unexpectedly: before={body0:.4f}, after={body1:.4f}"


def test_align_vram_staggering_and_cli() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        mgr = rvc_manager.RvcManager(out_dir=Path(tmp) / "data")
        cdir = mgr.voice_covers_dir / "vc_align1"
        cdir.mkdir(parents=True, exist_ok=True)

        cmd_cpu, env_cpu = mgr._build_align_cmd_and_env(cdir, "cpu")
        assert "--device" in cmd_cpu and cmd_cpu[cmd_cpu.index("--device") + 1] == "cpu"
        assert env_cpu.get("CUDA_VISIBLE_DEVICES") == ""

        cmd_auto, env_auto = mgr._build_align_cmd_and_env(cdir, "auto")
        assert "--device" in cmd_auto and cmd_auto[cmd_auto.index("--device") + 1] == "auto"
        assert env_auto.get("CUDA_VISIBLE_DEVICES", None) != ""

        # While a GPU job is active, align must choose cpu mode (not block) and expose align_job in status
        mgr._job["active"] = True
        try:
            snap = mgr.start_align_cover_lyrics("vc_align1", "hello world")
            assert snap["active"] is True and snap["device_mode"] == "cpu"
            assert mgr.get_status()["align_job"]["device_mode"] == "cpu"
            # Wait for background subprocess (will fail fast because no audio file)
            deadline = time.time() + 15.0
            while mgr.get_status()["align_job"]["active"] and time.time() < deadline:
                time.sleep(0.1)
            assert not mgr.get_status()["align_job"]["active"]
        finally:
            mgr._job["active"] = False

    # Confirm align_lyrics.py CLI exposes --device
    py = REPO_ROOT / "runtime" / "python" / "python.exe"
    proc = subprocess.run([str(py), str(APP_DIR / "align_lyrics.py"), "--help"], capture_output=True, text=True, timeout=20)
    assert proc.returncode == 0 and "--device" in proc.stdout, proc.stdout + proc.stderr


def test_remix_gate_mud_ducking() -> None:
    sr = 44100
    t = np.arange(int(sr * 1.6), dtype=np.float32) / sr
    # Low-level noise floor (0.0-0.5s) + voiced 320Hz + 1kHz (0.6-1.2s) + noise tail (1.3-1.6s)
    voiced_mask = ((t >= 0.6) & (t < 1.2)).astype(np.float32)
    noise = 0.015 * np.sin(2 * np.pi * 1200.0 * t)
    voiced = voiced_mask * (0.25 * np.sin(2 * np.pi * 320.0 * t) + 0.20 * np.sin(2 * np.pi * 1500.0 * t))
    dry = (noise + voiced).astype(np.float32)
    # Steady 200Hz instrumental bed to observe ducking while vocal is active
    inst_mono = (0.20 * np.sin(2 * np.pi * 200.0 * t)).astype(np.float32)
    inst = np.stack([inst_mono, inst_mono], axis=1)

    def _seg_rms(x: np.ndarray, s0: float, s1: float) -> float:
        seg = x[int(s0 * sr) : int(s1 * sr)]
        return float(np.sqrt(np.mean(seg ** 2)))

    def _band_rms(x: np.ndarray, lo: float, hi: float, s0: float, s1: float) -> float:
        seg = x[int(s0 * sr) : int(s1 * sr)]
        spec = np.fft.rfft(seg)
        freqs = np.fft.rfftfreq(seg.size, d=1.0 / sr)
        return float(np.sqrt(np.mean(np.fft.irfft(spec * ((freqs >= lo) & (freqs <= hi)), n=seg.size) ** 2)))

    with tempfile.TemporaryDirectory() as tmp:
        mgr = rvc_manager.RvcManager(out_dir=Path(tmp) / "data")
        cid = "vc_gmd1"
        cdir = mgr.voice_covers_dir / cid
        cdir.mkdir(parents=True, exist_ok=True)
        sf.write(str(cdir / "vocals_dry.wav"), dry, sr, subtype="PCM_16")
        sf.write(str(cdir / "instrumental.wav"), inst, sr, subtype="PCM_16")
        (cdir / "meta.json").write_text(json.dumps({"reverb": 0.0}), encoding="utf-8")

        # 1. Soft gate attenuates quiet region without harming voiced section
        mgr.remix_cover(cid, reverb=0.0, gate=0.0)
        v0, _ = sf.read(str(cdir / "vocals.wav"), dtype="float32", always_2d=True)
        mgr.remix_cover(cid, reverb=0.0, gate=0.8)
        v1, _ = sf.read(str(cdir / "vocals.wav"), dtype="float32", always_2d=True)
        assert _seg_rms(v1[:, 0], 0.1, 0.4) < _seg_rms(v0[:, 0], 0.1, 0.4) * 0.65, "Expected gate to reduce quiet floor"
        assert abs(_seg_rms(v1[:, 0], 0.75, 1.05) - _seg_rms(v0[:, 0], 0.75, 1.05)) < _seg_rms(v0[:, 0], 0.75, 1.05) * 0.05

        # 2. Mud EQ at 320 Hz cuts 320 Hz while sparing 1500 Hz
        mgr.remix_cover(cid, reverb=0.0, mud_db=-4.0)
        vm, _ = sf.read(str(cdir / "vocals.wav"), dtype="float32", always_2d=True)
        m_lo0, m_lo1 = _band_rms(v0[:, 0], 280, 360, 0.7, 1.1), _band_rms(vm[:, 0], 280, 360, 0.7, 1.1)
        m_hi0, m_hi1 = _band_rms(v0[:, 0], 1400, 1600, 0.7, 1.1), _band_rms(vm[:, 0], 1400, 1600, 0.7, 1.1)
        assert m_lo1 < m_lo0 * 0.72, f"Expected 320Hz cut: before={m_lo0:.4f}, after={m_lo1:.4f}"
        assert abs(m_hi1 - m_hi0) < m_hi0 * 0.05, f"1500Hz shifted unexpectedly: before={m_hi0:.4f}, after={m_hi1:.4f}"

        # 3. Ducking lowers 200 Hz instrumental during voiced segment, leaves pause intact
        mgr.remix_cover(cid, reverb=0.0, ducking=0.0)
        c0, _ = sf.read(str(cdir / "cover.wav"), dtype="float32", always_2d=True)
        res_d = mgr.remix_cover(cid, reverb=0.0, ducking=1.0)
        c1, _ = sf.read(str(cdir / "cover.wav"), dtype="float32", always_2d=True)
        assert res_d["ducking"] == 1.0
        d_pause0, d_pause1 = _band_rms(c0[:, 0], 150, 250, 0.1, 0.4), _band_rms(c1[:, 0], 150, 250, 0.1, 0.4)
        d_voc0, d_voc1 = _band_rms(c0[:, 0], 150, 250, 0.8, 1.1), _band_rms(c1[:, 0], 150, 250, 0.8, 1.1)
        assert d_voc1 < d_voc0 * 0.72, f"Expected inst ducking under vocal: before={d_voc0:.4f}, after={d_voc1:.4f}"
        assert abs(d_pause1 - d_pause0) < d_pause0 * 0.05, f"Pause inst shifted: before={d_pause0:.4f}, after={d_pause1:.4f}"

        # 4. list_covers persists all 4 new mixer parameters
        listed = {item["id"]: item for item in mgr.list_covers()}
        assert listed[cid]["ducking"] == 1.0 and "gate" in listed[cid] and "mud_db" in listed[cid] and "deesser" in listed[cid]


def test_fixed_default_port_and_fallback() -> None:
    from unittest.mock import patch

    # 1. Explicit port 0 binds an ephemeral port
    srv0 = rvc_studio._create_server(0)
    try:
        assert srv0.server_address[1] > 0
    finally:
        srv0.server_close()

    # 2. Default (None) binds DEFAULT_PORT when available, or a valid fallback port if in use
    srv_def = rvc_studio._create_server(None)
    try:
        assert srv_def.server_address[1] > 0
    finally:
        srv_def.server_close()

    # 3. When DEFAULT_PORT raises OSError, falls back to ephemeral port 0
    real_server = rvc_studio.ThreadingHTTPServer
    seen_ports: list[int] = []

    def _fake_server(addr, handler):
        seen_ports.append(addr[1])
        if addr[1] == rvc_studio.DEFAULT_PORT:
            raise OSError("address already in use")
        return real_server(addr, handler)

    with patch.object(rvc_studio, "ThreadingHTTPServer", side_effect=_fake_server):
        srv_fb = rvc_studio._create_server(None)
        try:
            assert seen_ports == [rvc_studio.DEFAULT_PORT, 0]
            assert srv_fb.server_address[1] > 0
        finally:
            srv_fb.server_close()


if __name__ == "__main__":
    test_js_module_routes()
    test_fixed_default_port_and_fallback()
    test_remix_deesser_attenuates_sibilance()
    test_remix_gate_mud_ducking()
    test_align_vram_staggering_and_cli()
    print("ALL ENHANCEMENT TESTS PASSED")
