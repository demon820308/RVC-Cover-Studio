"""Unit tests for post-recording vocal enhancement (app/voice_enhance.py)."""

from __future__ import annotations

import io
import sys
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "app"))

import voice_enhance  # noqa: E402


def _make_test_wav(sr: int = 48000, sec: float = 1.5) -> bytes:
    t = np.linspace(0.0, sec, int(sr * sec), endpoint=False, dtype=np.float32)
    # Synthetic voice-like harmonic signal (150 Hz fundamental + harmonics)
    y = (
        0.25 * np.sin(2 * np.pi * 150.0 * t)
        + 0.15 * np.sin(2 * np.pi * 340.0 * t)
        + 0.08 * np.sin(2 * np.pi * 1200.0 * t)
        + 0.04 * np.sin(2 * np.pi * 4200.0 * t)
    ).astype(np.float32)
    buf = io.BytesIO()
    sf.write(buf, y, sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


class VoiceEnhanceTests(unittest.TestCase):
    def test_studio_eq_preserves_sr_and_no_clipping(self) -> None:
        raw = _make_test_wav(48000, 1.5)
        out = voice_enhance.enhance_recording(raw, "studio_eq", REPO_ROOT / "models")
        audio, sr = sf.read(io.BytesIO(out), dtype="float32")
        self.assertEqual(sr, 48000)
        self.assertEqual(audio.ndim, 1)
        self.assertTrue(np.all(np.isfinite(audio)))
        self.assertLessEqual(float(np.max(np.abs(audio))), 0.96)
        self.assertGreater(float(np.sqrt(np.mean(audio ** 2))), 0.02)

    def test_invalid_mode_and_short_audio_rejected(self) -> None:
        raw = _make_test_wav(48000, 1.0)
        with self.assertRaises(ValueError):
            voice_enhance.enhance_recording(raw, "unknown_mode", REPO_ROOT / "models")
        tiny = io.BytesIO()
        sf.write(tiny, np.zeros(10, dtype=np.float32), 48000, format="WAV", subtype="PCM_16")
        with self.assertRaises(ValueError):
            voice_enhance.enhance_studio_eq(tiny.getvalue())

    def test_status_shape(self) -> None:
        st = voice_enhance.get_enhance_status(REPO_ROOT / "models")
        self.assertTrue(st["studio_eq"]["available"])
        self.assertIn("available", st["resemble"])
        self.assertIn("model_ready", st["resemble"])

    def test_ffmpeg_fallback_handles_m4a_or_mp3(self) -> None:
        import shutil
        import subprocess
        import tempfile

        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            self.skipTest("ffmpeg not available")
        raw_wav = _make_test_wav(48000, 1.2)
        with tempfile.TemporaryDirectory() as td:
            src = Path(td) / "in.wav"
            dst = Path(td) / "in.m4a"
            src.write_bytes(raw_wav)
            subprocess.run([ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src), "-c:a", "aac", str(dst)], check=True)
            m4a_bytes = dst.read_bytes()
        out = voice_enhance.enhance_recording(m4a_bytes, "studio_eq", REPO_ROOT / "models", filename="voice_memo.m4a")
        audio, sr = sf.read(io.BytesIO(out), dtype="float32")
        self.assertEqual(sr, 48000)
        self.assertEqual(audio.ndim, 1)
        self.assertGreater(audio.size, 40000)


if __name__ == "__main__":
    unittest.main()
