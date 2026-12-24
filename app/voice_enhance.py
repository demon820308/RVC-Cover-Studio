"""Post-recording vocal enhancement for the Voice Recording Booth.

Supports two modes:
- studio_eq: Fast, 100% timbre-preserving broadcast/studio polish (HPF + anti-mud cut + chest warmth + presence + gentle compression).
- resemble:  AI studio-mic restoration via Resemble Enhance (loaded via pure PyTorch without DeepSpeed).
"""

from __future__ import annotations

import io
import math
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import types
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
from scipy import signal

RESEMBLE_REPO = "ResembleAI/resemble-enhance"
RESEMBLE_FILES = (
    "enhancer_stage2/hparams.yaml",
    "enhancer_stage2/ds/G/default/mp_rank_00_model_states.pt",
)
VALID_MODES = ("studio_eq", "resemble")
MAX_ENHANCE_BYTES = 128 * 1024 * 1024

_RESEMBLE_LOCK = threading.Lock()
_RESEMBLE_CACHE: dict[str, Any] = {"run_dir": None, "device": None, "model": None}


def _resemble_run_dir(models_dir: Path) -> Path:
    return models_dir / "resemble-enhance" / "enhancer_stage2"


def _resemble_model_ready(models_dir: Path) -> bool:
    base = models_dir / "resemble-enhance"
    return all((base / rel).is_file() for rel in RESEMBLE_FILES)


def _install_inference_stubs() -> None:
    """Stub training-only imports (deepspeed/matplotlib/pandas) so resemble_enhance runs on Windows PyTorch."""
    class _DummyDF:
        def __init__(self, *a, **k):
            pass

        def __str__(self) -> str:
            return ""

        def to_markdown(self, *a, **k) -> str:
            return ""

    stubs = {
        "deepspeed": {"DeepSpeedConfig": object},
        "deepspeed.accelerator": {"get_accelerator": lambda: None},
        "deepspeed.runtime": {},
        "deepspeed.runtime.engine": {"DeepSpeedEngine": object},
        "deepspeed.runtime.utils": {"clip_grad_norm_": lambda *a, **k: None},
        "matplotlib": {},
        "matplotlib.pyplot": {},
        "pandas": {"DataFrame": _DummyDF},
    }
    for name, attrs in stubs.items():
        if name in sys.modules:
            continue
        mod = types.ModuleType(name)
        for k, v in attrs.items():
            setattr(mod, k, v)
        sys.modules[name] = mod


def _resemble_pkg_available() -> bool:
    try:
        import importlib.util

        return (
            importlib.util.find_spec("resemble_enhance") is not None
            and importlib.util.find_spec("omegaconf") is not None
        )
    except Exception:
        return False


def get_enhance_status(models_dir: Path) -> dict[str, Any]:
    import torch

    device = "cuda" if torch.cuda.is_available() else "cpu"
    return {
        "studio_eq": {"available": True},
        "resemble": {
            "available": _resemble_pkg_available(),
            "model_ready": _resemble_model_ready(models_dir),
            "device": device,
        },
    }


def _biquad_peaking(sr: int, f0: float, q: float, gain_db: float) -> tuple[np.ndarray, np.ndarray]:
    a = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * f0 / sr
    alpha = math.sin(w0) / (2.0 * q)
    cw = math.cos(w0)
    b = np.array([1.0 + alpha * a, -2.0 * cw, 1.0 - alpha * a], dtype=np.float64)
    a_coef = np.array([1.0 + alpha / a, -2.0 * cw, 1.0 - alpha / a], dtype=np.float64)
    return b / a_coef[0], a_coef / a_coef[0]


def _biquad_highshelf(sr: int, f0: float, gain_db: float, s: float = 0.7) -> tuple[np.ndarray, np.ndarray]:
    a = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * f0 / sr
    cw = math.cos(w0)
    sw = math.sin(w0)
    alpha = (sw / 2.0) * math.sqrt((a + 1.0 / a) * (1.0 / s - 1.0) + 2.0)
    sq = 2.0 * math.sqrt(a) * alpha
    b = np.array([
        a * ((a + 1.0) + (a - 1.0) * cw + sq),
        -2.0 * a * ((a - 1.0) + (a + 1.0) * cw),
        a * ((a + 1.0) + (a - 1.0) * cw - sq),
    ], dtype=np.float64)
    a_coef = np.array([
        (a + 1.0) - (a - 1.0) * cw + sq,
        2.0 * ((a - 1.0) - (a + 1.0) * cw),
        (a + 1.0) - (a - 1.0) * cw - sq,
    ], dtype=np.float64)
    return b / a_coef[0], a_coef / a_coef[0]


def _decode_with_ffmpeg(audio_bytes: bytes, filename: str = "") -> tuple[np.ndarray, int]:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise ValueError("无法解码该音频格式（未找到 ffmpeg），请转换为 WAV 后重试")
    suffix = Path(filename).suffix.lower() if filename else ""
    if not suffix or len(suffix) > 8 or not suffix[1:].isalnum():
        suffix = ".bin"
    with tempfile.TemporaryDirectory(prefix="yoyo_enh_") as tmpdir:
        in_path = Path(tmpdir) / f"in{suffix}"
        out_path = Path(tmpdir) / "out.wav"
        in_path.write_bytes(audio_bytes)
        res = subprocess.run(
            [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(in_path), "-ac", "1", "-ar", "48000", "-f", "wav", "-c:a", "pcm_f32le", str(out_path)],
            capture_output=True,
            timeout=120,
        )
        if res.returncode != 0 or not out_path.is_file():
            err_msg = res.stderr.decode("utf-8", errors="ignore").strip()
            raise ValueError(f"音频解码失败：{err_msg or '格式不受支持'}")
        audio, sr = sf.read(str(out_path), dtype="float32", always_2d=False)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    return np.ascontiguousarray(audio, dtype=np.float32), int(sr)


def _read_mono_wav(wav_bytes: bytes, filename: str = "") -> tuple[np.ndarray, int]:
    try:
        audio, sr = sf.read(io.BytesIO(wav_bytes), dtype="float32", always_2d=False)
    except Exception:
        audio, sr = _decode_with_ffmpeg(wav_bytes, filename)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    if audio.size < 64:
        raise ValueError("音频过短，无法进行润色处理")
    return np.ascontiguousarray(audio, dtype=np.float32), int(sr)


def _write_pcm16_wav(audio: np.ndarray, sr: int) -> bytes:
    y = np.asarray(audio, dtype=np.float32)
    peak = float(np.max(np.abs(y))) if y.size else 0.0
    if peak > 0.92:
        y = y * (0.92 / peak)
    y = np.clip(y, -1.0, 1.0)
    buf = io.BytesIO()
    sf.write(buf, y, sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def enhance_studio_eq(wav_bytes: bytes, filename: str = "") -> bytes:
    """Timbre-preserving studio vocal polish: HPF, anti-mud cut, chest warmth, air shelf, gentle RMS comp."""
    y, sr = _read_mono_wav(wav_bytes, filename)
    nyq = sr * 0.5

    # 1. Remove sub-bass rumble / DC offset
    sos_hp = signal.butter(2, min(65.0 / nyq, 0.45), btype="high", output="sos")
    y = signal.sosfiltfilt(sos_hp, y).astype(np.float32)

    # 2. Gentle tonal shaping: cut boxiness (340 Hz), boost chest warmth (165 Hz), mild presence/air (3.8 kHz)
    for b, a in (
        _biquad_peaking(sr, 340.0, 1.2, -2.0),
        _biquad_peaking(sr, 165.0, 1.0, 2.2),
        _biquad_highshelf(sr, min(3800.0, nyq * 0.6), 1.5, 0.7),
    ):
        y = signal.lfilter(b, a, y).astype(np.float32)

    # 3. Gentle 2.2:1 RMS compressor relative to active loudness
    hop = max(64, int(0.01 * sr))
    n_blk = int(math.ceil(y.size / hop))
    pad_n = n_blk * hop - y.size
    y_pad = np.pad(y, (0, pad_n)) if pad_n > 0 else y
    env_rms = np.sqrt(np.mean(y_pad.reshape(n_blk, hop) ** 2, axis=1) + 1e-12)
    active = env_rms[env_rms > np.percentile(env_rms, 30)]
    ref_rms = float(np.median(active)) if active.size else float(np.mean(env_rms))
    if ref_rms > 1e-5:
        thr = max(1e-3, ref_rms * 0.9)
        over = np.maximum(env_rms / thr, 1.0)
        gain_blk = np.clip(np.power(over, -(1.0 - 1.0 / 2.2)), 0.56, 1.0).astype(np.float32)
        # Smooth attack/release (10ms / 110ms)
        atk_c = 1.0 - math.exp(-hop / (0.010 * sr))
        rel_c = 1.0 - math.exp(-hop / (0.110 * sr))
        sm = np.empty_like(gain_blk)
        g = 1.0
        for i, tgt in enumerate(gain_blk):
            c = atk_c if tgt < g else rel_c
            g += (float(tgt) - g) * c
            sm[i] = g
        centers = np.arange(n_blk, dtype=np.float32) * hop + hop * 0.5
        gain = np.interp(np.arange(y.size, dtype=np.float32), centers, sm).astype(np.float32)
        y = y * gain
        # Restore target loudness cleanly (around -18 dBFS active RMS) without clipping
        post_rms = float(np.sqrt(np.mean((y * y)[np.abs(y) > ref_rms * 0.25]) + 1e-12)) if np.any(np.abs(y) > ref_rms * 0.25) else ref_rms
        if post_rms > 1e-5:
            makeup = min(2.2, 0.125 / post_rms)
            y = y * makeup

    # 4. Soft knee saturation ceiling to prevent hard clipping
    y = np.tanh(y * 1.05).astype(np.float32) / math.tanh(1.05)
    return _write_pcm16_wav(y, sr)


def ensure_resemble_weights(models_dir: Path) -> Path:
    """Download Resemble Enhance stage2 weights via HuggingFace with hf-mirror fallback."""
    from huggingface_hub import hf_hub_download

    base = models_dir / "resemble-enhance"
    endpoints = ["https://huggingface.co", "https://hf-mirror.com"]
    env_ep = os.environ.get("HF_ENDPOINT", "").strip()
    if env_ep and env_ep not in endpoints:
        endpoints.insert(0, env_ep)

    for rel in RESEMBLE_FILES:
        dest = base / rel
        if dest.is_file():
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        last_err: Exception | None = None
        for ep in endpoints:
            try:
                cached = hf_hub_download(repo_id=RESEMBLE_REPO, filename=rel, endpoint=ep)
                tmp = dest.with_name(dest.name + ".part")
                shutil.copy2(cached, tmp)
                os.replace(tmp, dest)
                last_err = None
                break
            except Exception as err:
                last_err = err
        if last_err is not None:
            raise RuntimeError(f"下载 Resemble Enhance 模型失败（{rel}）：{last_err}") from last_err
    return _resemble_run_dir(models_dir)


def _get_resemble_model(models_dir: Path):
    import torch

    _install_inference_stubs()
    from resemble_enhance.enhancer.enhancer import Enhancer
    from resemble_enhance.enhancer.hparams import HParams

    run_dir = ensure_resemble_weights(models_dir)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    if (
        _RESEMBLE_CACHE["model"] is not None
        and _RESEMBLE_CACHE["run_dir"] == str(run_dir)
        and _RESEMBLE_CACHE["device"] == device
    ):
        return _RESEMBLE_CACHE["model"], device

    import pathlib

    _orig_posix = pathlib.PosixPath
    if os.name == "nt":
        pathlib.PosixPath = pathlib.WindowsPath  # type: ignore[misc]
    try:
        hp = HParams.load(run_dir)
    finally:
        pathlib.PosixPath = _orig_posix  # type: ignore[misc]
    model = Enhancer(hp)
    ckpt_path = run_dir / "ds" / "G" / "default" / "mp_rank_00_model_states.pt"
    state_dict = torch.load(ckpt_path, map_location="cpu", weights_only=False)["module"]
    model.load_state_dict(state_dict)
    model.eval()
    model.to(device)
    _RESEMBLE_CACHE.update({"run_dir": str(run_dir), "device": device, "model": model})
    return model, device


def enhance_resemble(
    wav_bytes: bytes,
    models_dir: Path,
    *,
    filename: str = "",
    lambd: float = 0.5,
    tau: float = 0.4,
    nfe: int = 32,
) -> bytes:
    """AI studio-mic restoration using Resemble Enhance with conservative voice-preserving defaults."""
    if not _resemble_pkg_available():
        raise RuntimeError("当前 Python 环境未安装 resemble-enhance / omegaconf")

    import torch
    import torchaudio.functional as AF

    y, sr = _read_mono_wav(wav_bytes, filename)
    with _RESEMBLE_LOCK:
        model, device = _get_resemble_model(models_dir)
        from resemble_enhance.inference import inference

        model.configurate_(nfe=nfe, solver="midpoint", lambd=lambd, tau=tau)
        dwav = torch.from_numpy(y)
        with torch.inference_mode():
            hwav, out_sr = inference(model=model, dwav=dwav, sr=sr, device=device)
        hwav = hwav.detach().cpu()
        if int(out_sr) != sr:
            hwav = AF.resample(hwav, int(out_sr), sr)
        out = hwav.numpy().astype(np.float32)

    return _write_pcm16_wav(out, sr)


def enhance_recording(wav_bytes: bytes, mode: str, models_dir: Path, filename: str = "") -> bytes:
    if mode == "studio_eq":
        return enhance_studio_eq(wav_bytes, filename=filename)
    if mode == "resemble":
        return enhance_resemble(wav_bytes, models_dir, filename=filename)
    raise ValueError(f"Unsupported enhance mode: {mode}")
