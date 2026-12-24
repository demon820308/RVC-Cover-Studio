"""Unit tests for staged FP32 separation cache, F0 cache, and LRU pruning."""

from __future__ import annotations

import os
import sys
import tempfile
import types
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
APP_DIR = REPO_ROOT / "app"
sys.path.insert(0, str(APP_DIR))

import rvc_manager  # noqa: E402
import rvc_worker  # noqa: E402


def _make_fake_separator_module(calls: list[dict[str, object]]):
    mod = types.ModuleType("audio_separator.separator")

    class FakeSeparator:
        def __init__(self, *, model_file_dir: str, output_dir: str, output_format: str, use_autocast: bool = False):
            self.output_dir = Path(output_dir)
            self.use_autocast = use_autocast
            self.model_filename = ""

        def load_model(self, *, model_filename: str) -> None:
            self.model_filename = model_filename

        def separate(self, input_path: str) -> list[str]:
            calls.append({
                "model": self.model_filename,
                "input": Path(input_path).name,
                "use_autocast": self.use_autocast,
            })
            payload = (b"RIFF" + self.model_filename.encode("utf-8")) * 128  # > 1024 bytes
            if self.model_filename == rvc_worker.SEPARATOR_MODELS["vocals"]:
                f1 = self.output_dir / "song_(Vocals).wav"
                f2 = self.output_dir / "song_(Instrumental).wav"
                f1.write_bytes(b"VOC1" + payload)
                f2.write_bytes(b"INS1" + payload)
                return [str(f1), str(f2)]
            if self.model_filename in rvc_worker.KARAOKE_MODELS.values():
                f1 = self.output_dir / "lead_(Vocals).wav"
                f2 = self.output_dir / "back_(Instrumental).wav"
                f1.write_bytes(b"VOC2" + payload)
                f2.write_bytes(b"BCK2" + payload)
                return [str(f1), str(f2)]
            f1 = self.output_dir / "dry_(NoReverb).wav"
            f1.write_bytes(b"DRY3" + payload)
            return [str(f1)]

    mod.Separator = FakeSeparator  # type: ignore[attr-defined]
    parent = types.ModuleType("audio_separator")
    parent.separator = mod  # type: ignore[attr-defined]
    return parent, mod


def test_staged_separation_cache_flow() -> None:
    calls: list[dict[str, object]] = []
    parent_mod, sep_mod = _make_fake_separator_module(calls)
    old_parent = sys.modules.get("audio_separator")
    old_sep = sys.modules.get("audio_separator.separator")
    sys.modules["audio_separator"] = parent_mod
    sys.modules["audio_separator.separator"] = sep_mod
    try:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            song = root / "song.wav"
            song.write_bytes(b"FAKE_AUDIO_CONTENT_123456" * 200)
            song_cache = root / "cache" / rvc_worker._file_sha256_prefix(song)

            # 1) Simulate analyze-f0: Stage 1 + Stage 2 (gabox), no dereverb, FP32
            stems1 = rvc_worker.run_separation_pipeline(
                input_path=song,
                out_dir=root / "out1",
                sep_model_dir=root,
                remove_backing=True,
                remove_reverb=False,
                karaoke_model="gabox",
                use_autocast=False,
                cache_dir=song_cache,
            )
            assert len(calls) == 2, f"Expected 2 passes on cold analyze, got {calls}"
            assert all(c["use_autocast"] is False for c in calls)
            assert stems1["vocals"].is_file() and stems1["instrumental"].is_file() and stems1["backing"].is_file()

            # 2) Simulate convert (same karaoke + dereverb enabled): reuses Stage 1+2, runs only Stage 3
            calls.clear()
            stems2 = rvc_worker.run_separation_pipeline(
                input_path=song,
                out_dir=root / "out2",
                sep_model_dir=root,
                remove_backing=True,
                remove_reverb=True,
                karaoke_model="gabox",
                dereverb_model="less_aggressive",
                use_autocast=False,
                cache_dir=song_cache,
            )
            assert len(calls) == 1, f"Expected only Stage 3 pass on convert, got {calls}"
            assert calls[0]["model"] == rvc_worker.DEREVERB_MODELS["less_aggressive"]
            assert stems2["vocals"].read_bytes().startswith(b"DRY3")

            # 3) Second convert with same params: all 3 stages hit cache (0 Separator calls)
            calls.clear()
            stems3 = rvc_worker.run_separation_pipeline(
                input_path=song,
                out_dir=root / "out3",
                sep_model_dir=root,
                remove_backing=True,
                remove_reverb=True,
                karaoke_model="gabox",
                dereverb_model="less_aggressive",
                use_autocast=False,
                cache_dir=song_cache,
            )
            assert len(calls) == 0, f"Expected 0 passes on full cache hit, got {calls}"
            assert stems3["vocals"].is_file() and stems3["instrumental"].is_file() and stems3["backing"].is_file()

            # 4) Switching karaoke model reuses Stage 1, recomputes Stage 2 & Stage 3 without mixing stems
            calls.clear()
            stems4 = rvc_worker.run_separation_pipeline(
                input_path=song,
                out_dir=root / "out4",
                sep_model_dir=root,
                remove_backing=True,
                remove_reverb=True,
                karaoke_model="aufr33_viperx",
                dereverb_model="less_aggressive",
                use_autocast=False,
                cache_dir=song_cache,
            )
            assert len(calls) == 2, f"Expected Stage 2+3 recompute on karaoke model switch, got {calls}"
            assert calls[0]["model"] == rvc_worker.KARAOKE_MODELS["aufr33_viperx"]
            assert stems4["vocals"].is_file()

            # 5) Corrupted cached file (< 1KB) is ignored and safely regenerated
            (song_cache / "s3_dry_karaoke_gabox_less_aggressive.wav").write_bytes(b"bad")
            calls.clear()
            stems5 = rvc_worker.run_separation_pipeline(
                input_path=song,
                out_dir=root / "out5",
                sep_model_dir=root,
                remove_backing=True,
                remove_reverb=True,
                karaoke_model="gabox",
                dereverb_model="less_aggressive",
                use_autocast=False,
                cache_dir=song_cache,
            )
            assert len(calls) == 1, f"Expected corrupted Stage 3 to regenerate, got {calls}"
            assert stems5["vocals"].stat().st_size > 1024
    finally:
        if old_parent is None:
            sys.modules.pop("audio_separator", None)
        else:
            sys.modules["audio_separator"] = old_parent
        if old_sep is None:
            sys.modules.pop("audio_separator.separator", None)
        else:
            sys.modules["audio_separator.separator"] = old_sep


def test_f0_cache_and_lru_prune() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        cache_dir = root / "song_a"
        stats = {"f0_p05_hz": 120.5, "f0_p50_hz": 220.0, "f0_p95_hz": 390.2}
        rvc_worker._save_cached_f0(cache_dir, "karaoke_gabox", stats)
        assert rvc_worker._load_cached_f0(cache_dir, "karaoke_gabox") == stats
        assert rvc_worker._load_cached_f0(cache_dir, "no_karaoke") is None

        # Invalid F0 cache is rejected
        (cache_dir / "f0_bad.json").write_text('{"f0_p05_hz": 0, "f0_p50_hz": 10, "f0_p95_hz": 20}', encoding="utf-8")
        assert rvc_worker._load_cached_f0(cache_dir, "bad") is None

        # LRU pruning keeps 5 newest entries
        mgr = rvc_manager.RvcManager(out_dir=root / "data")
        mgr.sep_cache_dir.mkdir(parents=True, exist_ok=True)
        for i in range(7):
            d = mgr.sep_cache_dir / f"song_{i}"
            d.mkdir()
            marker = d / ".last_used"
            marker.write_text(str(1000 + i), encoding="utf-8")
            os.utime(marker, (1000 + i, 1000 + i))
        mgr._prune_sep_cache(max_entries=5)
        kept = sorted(p.name for p in mgr.sep_cache_dir.iterdir() if p.is_dir())
        assert kept == ["song_2", "song_3", "song_4", "song_5", "song_6"], f"Unexpected LRU kept: {kept}"


def test_cli_flags() -> None:
    parser = rvc_worker.build_parser()
    a1 = parser.parse_args(["analyze-f0", "--input", "x.wav", "--no-karaoke", "--karaoke-model", "aufr33_viperx", "--cache-dir", "tmp/c"])
    assert a1.no_karaoke is True and a1.karaoke_model == "aufr33_viperx" and a1.cache_dir == "tmp/c"
    a2 = parser.parse_args(["convert", "--target", "x.wav", "--model", "m", "--output", "o.wav", "--cache-dir", "tmp/c"])
    assert a2.cache_dir == "tmp/c"


if __name__ == "__main__":
    test_staged_separation_cache_flow()
    test_f0_cache_and_lru_prune()
    test_cli_flags()
    print("ALL SEP CACHE TESTS PASSED")
