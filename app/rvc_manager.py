"""RVC v2 voice model training, full-song cover inference, and VRAM sleep/wake orchestration."""

from __future__ import annotations

import collections
import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Optional

TOOLS_DIR = Path(__file__).resolve().parent
REPO_ROOT = TOOLS_DIR.parent
COVERS_DIR = REPO_ROOT / "assets" / "covers"
SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
COVER_GENRE_RULES = (
    ("guofeng_trap", ("国风嘻哈", "国风说唱", "古风嘻哈", "古风说唱", "中式说唱", "侠客", "暗黑国风", "guofeng trap", "chinese trap", "oriental trap", "guofeng hiphop", "guofeng hip-hop", "guofeng-hiphop", "guofeng rap")),
    ("guofeng_epic", ("古风史诗", "国风史诗", "战鼓", "金戈", "沙场", "苍凉", "史诗国风", "guofeng epic", "chinese epic", "oriental epic", "wuxia")),
    ("guofeng", ("国风", "古风", "戏腔", "中国风", "民乐", "二胡", "古筝", "琵琶", "竹笛", "guofeng", "oriental", "chinese traditional", "erhu", "guzheng")),
    ("synthwave", ("复古合成器", "合成器波", "80s", "霓虹复古", "synthwave", "retrowave", "vaporwave", "outrun")),
    ("cyberpunk", ("赛博朋克", "赛博", "工业电子", "cyberpunk", "darksynth", "industrial")),
    ("electronic", ("电子", "电音", "舞曲", "合成器", "electronic", "edm", "techno", "house", "trance", "dubstep", "electro", "dnb")),
    ("hiphop", ("说唱", "嘻哈", "饶舌", "hip-hop", "hiphop", "hip hop", "rap", "trap", "drill", "boom bap")),
    ("rnb", ("灵魂乐", "节奏布鲁斯", "当代r&b", "r&b", "rnb", "neo-soul", "neosoul", "soul")),
    ("lofi", ("学习", "深夜", "咖啡厅", "lo-fi", "lofi", "chillhop", "beats")),
    ("jazz", ("爵士", "蓝调", "布鲁斯", "慵懒", "jazz", "blues", "bossa")),
    ("ballad", ("华语抒情", "抒情", "伤感", "怀旧", "苦情", "慢歌", "华语流行", "ballad", "mandopop", "c-pop", "cpop")),
    ("jpop", ("日系", "日语", "日系清新", "轻快流行", "二次元", "j-pop", "jpop", "anisong", "anime", "city pop", "citypop")),
    ("kpop", ("韩流", "韩语", "女团", "男团", "k-pop", "kpop", "idol", "dance pop")),
    ("folk", ("乡村", "公路", "篝火", "民谣", "folk", "country", "americana")),
    ("acoustic", ("原声", "木吉他", "校园", "弹唱", "acoustic", "indie", "singer-songwriter", "unplugged")),
    ("metal", ("重金属", "金属", "朋克", "硬摇", "metal", "heavy metal", "hardcore", "punk")),
    ("rock", ("摇滚", "rock", "grunge", "alt-rock")),
    ("piano", ("钢琴曲", "钢琴独奏", "独奏", "piano", "solo piano", "neoclassical")),
    ("cinematic", ("古典", "交响", "史诗", "配乐", "管弦", "大提琴", "电影", "主题曲", "classical", "orchestral", "cinematic", "symphony", "soundtrack", "epic", "baroque")),
    ("ambient", ("氛围", "梦幻", "纯音乐", "轻音乐", "治愈", "冥想", "睡眠", "白噪音", "ambient", "dream pop", "chill", "chillout", "new age", "ethereal", "instrumental")),
    ("pop", ("流行", "都市", "复古", "迪斯科", "放克", "pop", "disco", "funk")),
)
COVER_VARIANT_GROUPS = {
    "ballad": ("ballad", "ballad_2", "ballad_3", "ballad_4"),
    "guofeng": ("guofeng", "guofeng_2", "guofeng_3", "guofeng_4", "guofeng_5"),
    "jpop": ("jpop", "jpop_2", "jpop_3", "jpop_4", "jpop_5"),
    "studio": ("studio", "studio_2", "studio_3"),
    "cassette": ("cassette", "cassette_2", "cassette_3"),
    "vinyl": ("vinyl", "vinyl_2", "vinyl_3"),
    "ambient": ("ambient", "ambient_2", "ambient_3"),
    "pop": ("pop", "pop_2", "pop_3"),
}
COVER_FALLBACK_ORDER = (
    "vinyl", "vinyl_2", "vinyl_3", "pop", "pop_2", "pop_3",
    "ballad", "ballad_2", "ballad_3", "ballad_4",
    "jpop", "jpop_2", "jpop_3", "jpop_4", "jpop_5", "kpop",
    "electronic", "synthwave", "cyberpunk", "acoustic", "folk",
    "rock", "metal", "jazz", "lofi", "rnb",
    "guofeng", "guofeng_2", "guofeng_3", "guofeng_4", "guofeng_5",
    "guofeng_epic", "guofeng_trap", "cinematic", "piano",
    "ambient", "ambient_2", "ambient_3", "hiphop",
    "studio", "studio_2", "studio_3", "cassette", "cassette_2", "cassette_3",
)
_COVER_GENRE_PATTERNS = tuple(
    (
        name,
        re.compile(
            "|".join(
                rf"(?<![a-z]){re.escape(kw)}(?![a-z])" if kw.isascii() else re.escape(kw)
                for kw in keywords
            )
        ),
    )
    for name, keywords in COVER_GENRE_RULES
)


def _pick_default_cover(cover_id: str, cover_dir: Path) -> Optional[Path]:
    """Pick a deterministic genre-matched cover from assets/covers/ when no custom cover exists."""
    if not COVERS_DIR.is_dir():
        return None
    available = {p.stem: p for p in COVERS_DIR.glob("*.webp") if p.is_file()}
    if not available:
        return None
    haystack = ""
    meta_path = cover_dir / "meta.json"
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8-sig"))
            haystack = " ".join(str(meta.get(k) or "") for k in ("title", "source_name", "model_name")).lower()
        except Exception:
            pass
    seed = int.from_bytes(hashlib.sha256(cover_id.encode("utf-8")).digest()[:4], "big")
    if haystack.strip():
        for name, pattern in _COVER_GENRE_PATTERNS:
            if pattern.search(haystack):
                variants = [available[v] for v in COVER_VARIANT_GROUPS.get(name, (name,)) if v in available]
                if variants:
                    return variants[seed % len(variants)]
    pool = [available[n] for n in COVER_FALLBACK_ORDER if n in available] or sorted(available.values())
    return pool[seed % len(pool)]
SEPARATOR_MODEL_FILES = {
    "karaoke": {
        "aufr33_viperx": "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt",
        "gabox": "mel_band_roformer_karaoke_gabox.ckpt",
    },
    "dereverb": {
        "anvuew": "dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt",
        "less_aggressive": "dereverb_mel_band_roformer_less_aggressive_anvuew_sdr_18.8050.ckpt",
    },
}
PRETRAINED_BASE_FILES = {
    "klm43_x3": {
        "40k": ("G_KLM43_X3_40k.pth", "D_KLM43_X3_40k.pth"),
        "48k": ("G_KLM43_X3_48k.pth", "D_KLM43_X3_48k.pth"),
    },
    "titan": {
        "40k": ("G-f040k-TITAN-Medium.pth", "D-f040k-TITAN-Medium.pth"),
        "48k": ("G-f048k-TITAN-Medium.pth", "D-f048k-TITAN-Medium.pth"),
    },
    "lj1995": {
        "40k": ("f0G40k.pth", "f0D40k.pth"),
    },
}


def _safe_replace(src: Path, dst: Path, retries: int = 12, delay: float = 0.05) -> None:
    """Retry os.replace briefly to ride out transient Windows read-handle locks."""
    for i in range(retries):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if i == retries - 1:
                src.unlink(missing_ok=True)
                raise
            time.sleep(delay)


def _atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".part")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    _safe_replace(tmp, path)


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".part")
    tmp.write_bytes(data)
    _safe_replace(tmp, path)


def _kill_process_tree(proc: subprocess.Popen[Any]) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                capture_output=True,
                timeout=10,
                creationflags=0x08000000,
            )
            return
        except Exception:
            pass
    try:
        proc.terminate()
        proc.wait(timeout=5)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


class RvcManager:
    def __init__(self, out_dir: Path, update_bridge_url: str = ""):
        self.out_dir = out_dir
        self.update_bridge_url = update_bridge_url.rstrip("/")
        self.models_root = Path(os.environ.get("YOYO_MODELS_DIR", str(REPO_ROOT / "models")))
        self.runtime_root = Path(os.environ.get("YOYO_RUNTIME_DIR", str(REPO_ROOT / "runtime")))
        self.voice_models_dir = self.out_dir / "voice-models"
        self.voice_covers_dir = self.out_dir / "voice-covers"
        self.uploads_dir = self.out_dir / "tmp" / "rvc-uploads"
        self.sep_cache_dir = self.out_dir / "tmp" / "sep_cache"
        self.voice_models_dir.mkdir(parents=True, exist_ok=True)
        self.voice_covers_dir.mkdir(parents=True, exist_ok=True)

        self._lock = threading.RLock()  # reentrant: _append_log() is called while already holding the lock
        self._align_cond = threading.Condition(self._lock)
        self._wake_lock = threading.Lock()
        self._proc: Optional[subprocess.Popen[str]] = None
        self._align_proc: Optional[subprocess.Popen[str]] = None
        self._cancelled = False
        self._align_cancelled = False
        self._engine_sleeping_hint = False
        self._job_start_ts: float = 0.0
        self._job_end_ts: float = 0.0
        self._eta_updated_ts: float = 0.0
        self._cpu_prev: Optional[tuple[int, int]] = None
        self._sys_cache: Optional[tuple[float, dict[str, Any]]] = None
        self._logs: collections.deque[str] = collections.deque(maxlen=400)
        self._append_log("YoYo-RVC-Cover 服务已启动")
        self._job: dict[str, Any] = {
            "active": False,
            "kind": "",
            "stage": "",
            "progress": 0.0,
            "message": "",
            "warning": "",
            "error": "",
            "result": None,
            "started_at": 0,
            "finished_at": 0,
            "elapsed_sec": 0.0,
            "eta_sec": None,
            "eta_scope": "",
        }
        self._align_job: dict[str, Any] = {
            "active": False,
            "cover_id": "",
            "device_mode": "",
            "stage": "",
            "message": "",
            "error": "",
            "started_at": 0,
            "finished_at": 0,
        }

    def venv_python(self) -> Path:
        candidates = (
            [
                self.runtime_root / "python" / "python.exe",
                self.runtime_root / "rvc-venv" / "Scripts" / "python.exe",
            ]
            if os.name == "nt"
            else [
                self.runtime_root / "python" / "bin" / "python",
                self.runtime_root / "rvc-venv" / "bin" / "python",
            ]
        )
        for cand in candidates:
            if cand.is_file():
                return cand
        return candidates[0]

    def worker_script(self) -> Path:
        return TOOLS_DIR / "rvc_worker.py"

    def is_venv_ready(self) -> bool:
        return self.venv_python().is_file()

    def pretrained_bases_status(self) -> dict[str, dict[str, bool]]:
        pre_dir = self.models_root / "rvc" / "pretrained_v2"
        return {
            name: {sr_tag: all((pre_dir / f).is_file() for f in files) for sr_tag, files in sr_map.items()}
            for name, sr_map in PRETRAINED_BASE_FILES.items()
        }

    def missing_core_weights(self) -> list[str]:
        rvc = self.models_root / "rvc"
        sep = self.models_root / "separator"
        required = [
            ("rvc/rmvpe.pt", rvc / "rmvpe.pt"),
            ("rvc/content-vec-best/config.json", rvc / "content-vec-best" / "config.json"),
            ("rvc/content-vec-best/pytorch_model.bin", rvc / "content-vec-best" / "pytorch_model.bin"),
            ("separator/model_bs_roformer_ep_317_sdr_12.9755.ckpt", sep / "model_bs_roformer_ep_317_sdr_12.9755.ckpt"),
            ("separator/mel_band_roformer_karaoke_gabox.ckpt", sep / "mel_band_roformer_karaoke_gabox.ckpt"),
            ("separator/dereverb_mel_band_roformer_less_aggressive_anvuew_sdr_18.8050.ckpt", sep / "dereverb_mel_band_roformer_less_aggressive_anvuew_sdr_18.8050.ckpt"),
        ]
        return [label for label, p in required if not p.is_file()]

    def is_weights_ready(self) -> bool:
        return len(self.missing_core_weights()) == 0

    def has_any_pretrained_base(self) -> bool:
        return any(ok for sr_map in self.pretrained_bases_status().values() for ok in sr_map.values())

    def _call_bridge(self, method: str, path: str, timeout: float = 30.0) -> Optional[dict[str, Any]]:
        if not self.update_bridge_url:
            return None
        req = urllib.request.Request(f"{self.update_bridge_url}{path}", method=method)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception:
            return None

    def engine_state(self) -> str:
        if not self.update_bridge_url:
            return "running"
        res = self._call_bridge("GET", "/engine/status", timeout=3.0)
        if res and isinstance(res.get("state"), str):
            st = res["state"]
            self._engine_sleeping_hint = st == "sleeping"
            return st
        return "sleeping" if self._engine_sleeping_hint else "running"

    def is_engine_sleeping(self) -> bool:
        if not self.update_bridge_url:
            return False
        if not self._engine_sleeping_hint:
            return False
        return self.engine_state() == "sleeping"

    def sleep_engine_for_gpu(self) -> None:
        if not self.update_bridge_url:
            return
        if self.engine_state() != "running":
            return
        res = self._call_bridge("POST", "/engine/sleep", timeout=30.0)
        if res and res.get("ok"):
            self._engine_sleeping_hint = True

    def wake_engine_if_sleeping(self) -> tuple[bool, str]:
        if not self.update_bridge_url:
            return True, ""
        with self._wake_lock:
            if self.engine_state() != "sleeping":
                self._engine_sleeping_hint = False
                return True, ""
            res = self._call_bridge("POST", "/engine/wake", timeout=240.0)
            if res and res.get("ok"):
                self._engine_sleeping_hint = False
                return True, ""
            err = (res or {}).get("error") or "唤醒 ACE Music 引擎失败"
            return False, str(err)

    def get_status(self) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            job_copy = dict(self._job)
            if job_copy["active"] and self._job_start_ts > 0:
                job_copy["elapsed_sec"] = round(max(0.0, now - self._job_start_ts), 1)
                raw_eta = job_copy.get("eta_sec")
                if raw_eta is not None and self._eta_updated_ts > 0:
                    decayed = float(raw_eta) - max(0.0, now - self._eta_updated_ts)
                    job_copy["eta_sec"] = round(max(1.0, decayed), 1)
            elif self._job_start_ts > 0 and self._job_end_ts >= self._job_start_ts:
                job_copy["elapsed_sec"] = round(self._job_end_ts - self._job_start_ts, 1)
                job_copy["eta_sec"] = 0.0 if job_copy.get("stage") == "done" else None
            align_copy = dict(self._align_job)
        sep = self.models_root / "separator"
        separator_models = {
            group: {key: (sep / fname).is_file() for key, fname in items.items()}
            for group, items in SEPARATOR_MODEL_FILES.items()
        }
        missing_weights = self.missing_core_weights()
        weights_ready = len(missing_weights) == 0
        venv_ready = self.is_venv_ready()
        return {
            "venv_ready": venv_ready,
            "python_path": str(self.venv_python()) if venv_ready else "",
            "weights_ready": weights_ready,
            "train_ready": venv_ready and weights_ready and self.has_any_pretrained_base(),
            "ready": venv_ready and weights_ready,
            "missing_weights": missing_weights,
            "engine_state": self.engine_state(),
            "separator_models": separator_models,
            "pretrained_bases": self.pretrained_bases_status(),
            "system": self.get_system_stats(),
            "job": job_copy,
            "align_job": align_copy,
        }

    def _dir_size_bytes(self, root: Path) -> int:
        if not root.is_dir():
            return 0
        total = 0
        for p in root.rglob("*"):
            try:
                if p.is_file():
                    total += p.stat().st_size
            except OSError:
                continue
        return total

    def get_storage_info(self) -> dict[str, Any]:
        tmp_dir = self.out_dir / "tmp"
        return {
            "data_dir": str(self.out_dir),
            "models_dir": str(self.models_root),
            "cache_bytes": self._dir_size_bytes(tmp_dir),
        }

    def clean_cache(self) -> dict[str, Any]:
        with self._lock:
            if self._job["active"]:
                raise RuntimeError("当前有任务正在运行，请等待完成后再清理缓存")
        tmp_dir = self.out_dir / "tmp"
        before = self._dir_size_bytes(tmp_dir)
        if tmp_dir.is_dir():
            for child in list(tmp_dir.iterdir()):
                try:
                    if child.is_dir():
                        shutil.rmtree(child, ignore_errors=True)
                    else:
                        child.unlink(missing_ok=True)
                except OSError:
                    continue
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        after = self._dir_size_bytes(tmp_dir)
        return {"freed_bytes": max(0, before - after), "cache_bytes": after}

    def _prune_sep_cache(self, max_entries: int = 5) -> None:
        if max_entries < 0 or not self.sep_cache_dir.is_dir():
            return
        entries: list[tuple[float, Path]] = []
        for child in self.sep_cache_dir.iterdir():
            if not child.is_dir():
                continue
            marker = child / ".last_used"
            try:
                ts = marker.stat().st_mtime if marker.is_file() else child.stat().st_mtime
            except OSError:
                ts = 0.0
            entries.append((ts, child))
        entries.sort(key=lambda item: item[0], reverse=True)
        for _, stale in entries[max_entries:]:
            shutil.rmtree(stale, ignore_errors=True)

    def _read_win_cpu_ram(self) -> tuple[Optional[float], Optional[float], Optional[float], Optional[float]]:
        # shortcut: CPU/RAM uses Windows ctypes; add psutil or /proc fallback if running on Linux/macOS.
        if os.name != "nt":
            return None, None, None, None
        import ctypes
        from ctypes import wintypes

        class _FILETIME(ctypes.Structure):
            _fields_ = [("low", wintypes.DWORD), ("high", wintypes.DWORD)]

        class _MEMORYSTATUSEX(ctypes.Structure):
            _fields_ = [
                ("dwLength", wintypes.DWORD),
                ("dwMemoryLoad", wintypes.DWORD),
                ("ullTotalPhys", ctypes.c_uint64),
                ("ullAvailPhys", ctypes.c_uint64),
                ("ullTotalPageFile", ctypes.c_uint64),
                ("ullAvailPageFile", ctypes.c_uint64),
                ("ullTotalVirtual", ctypes.c_uint64),
                ("ullAvailVirtual", ctypes.c_uint64),
                ("ullAvailExtendedVirtual", ctypes.c_uint64),
            ]

        k32 = ctypes.windll.kernel32
        cpu_pct: Optional[float] = None
        ft_idle, ft_kernel, ft_user = _FILETIME(), _FILETIME(), _FILETIME()
        if k32.GetSystemTimes(ctypes.byref(ft_idle), ctypes.byref(ft_kernel), ctypes.byref(ft_user)):
            idle = (ft_idle.high << 32) | ft_idle.low
            kernel = (ft_kernel.high << 32) | ft_kernel.low
            user = (ft_user.high << 32) | ft_user.low
            total = kernel + user
            with self._lock:
                prev = self._cpu_prev
                self._cpu_prev = (idle, total)
            if prev is not None:
                d_total = total - prev[1]
                d_idle = idle - prev[0]
                if d_total > 0:
                    cpu_pct = round(max(0.0, min(100.0, (d_total - d_idle) * 100.0 / d_total)), 1)

        ram_used_gb: Optional[float] = None
        ram_total_gb: Optional[float] = None
        ram_pct: Optional[float] = None
        mem = _MEMORYSTATUSEX()
        mem.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
        if k32.GlobalMemoryStatusEx(ctypes.byref(mem)) and mem.ullTotalPhys > 0:
            gib = 1024.0 ** 3
            ram_total_gb = round(mem.ullTotalPhys / gib, 1)
            ram_used_gb = round((mem.ullTotalPhys - mem.ullAvailPhys) / gib, 1)
            ram_pct = round((mem.ullTotalPhys - mem.ullAvailPhys) * 100.0 / mem.ullTotalPhys, 1)

        return cpu_pct, ram_used_gb, ram_total_gb, ram_pct

    def _read_nvidia_gpu(self) -> Optional[dict[str, Any]]:
        try:
            proc = subprocess.run(
                [
                    "nvidia-smi",
                    "--query-gpu=name,memory.used,memory.total,utilization.gpu",
                    "--format=csv,noheader,nounits",
                ],
                capture_output=True,
                text=True,
                timeout=1.5,
                creationflags=0x08000000 if os.name == "nt" else 0,
            )
            if proc.returncode != 0:
                return None
            line = next((ln.strip() for ln in proc.stdout.splitlines() if ln.strip()), "")
            if not line:
                return None
            parts = [p.strip() for p in line.split(",")]
            if len(parts) < 4:
                return None
            used_mb = float(parts[1])
            total_mb = float(parts[2])
            util_pct = float(parts[3])
            if total_mb <= 0:
                return None
            return {
                "name": parts[0],
                "vram_used_gb": round(used_mb / 1024.0, 1),
                "vram_total_gb": round(total_mb / 1024.0, 1),
                "vram_pct": round(used_mb * 100.0 / total_mb, 1),
                "util_pct": round(max(0.0, min(100.0, util_pct)), 1),
            }
        except Exception:
            return None

    def get_system_stats(self) -> dict[str, Any]:
        now = time.monotonic()
        with self._lock:
            if self._sys_cache is not None and (now - self._sys_cache[0]) < 1.5:
                return self._sys_cache[1]
        cpu_pct, ram_used_gb, ram_total_gb, ram_pct = self._read_win_cpu_ram()
        stats: dict[str, Any] = {
            "cpu_pct": cpu_pct,
            "ram_used_gb": ram_used_gb,
            "ram_total_gb": ram_total_gb,
            "ram_pct": ram_pct,
            "gpu": self._read_nvidia_gpu(),
        }
        with self._lock:
            self._sys_cache = (now, stats)
        return stats

    def list_models(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        if not self.voice_models_dir.is_dir():
            return items
        for d in sorted(self.voice_models_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if not d.is_dir() or not SAFE_ID_RE.fullmatch(d.name):
                continue
            pth = d / "model.pth"
            if not pth.is_file():
                continue
            meta_path = d / "meta.json"
            meta: dict[str, Any] = {}
            if meta_path.is_file():
                try:
                    meta = json.loads(meta_path.read_text("utf-8-sig"))
                except Exception:
                    meta = {}
            items.append({
                "id": d.name,
                "name": str(meta.get("name") or d.name),
                "sr": int(meta.get("sr") or 40000),
                "version": str(meta.get("version") or "v2"),
                "base_model": str(meta.get("base_model") or ""),
                "epochs": int(meta.get("epochs") or 0),
                "clean_vocal_seconds": float(meta.get("clean_vocal_seconds") or 0.0),
                "median_f0_hz": float(meta.get("median_f0_hz") or 0.0),
                "f0_p05_hz": float(meta.get("f0_p05_hz") or 0.0),
                "f0_p95_hz": float(meta.get("f0_p95_hz") or 0.0),
                "has_index": (d / "added.index").is_file(),
                "source": str(meta.get("source") or "trained"),
                "merged_from": meta.get("merged_from") if isinstance(meta.get("merged_from"), list) else [],
                "created_at": int(meta.get("created_at") or int(pth.stat().st_mtime)),
            })
        return items

    def delete_model(self, model_id: str) -> bool:
        if not SAFE_ID_RE.fullmatch(model_id):
            raise ValueError("无效的模型 ID")
        target = self.voice_models_dir / model_id
        if not target.is_dir():
            return False
        shutil.rmtree(target)
        return True

    def import_model(self, name: str, pth_bytes: bytes, index_bytes: Optional[bytes] = None) -> dict[str, Any]:
        if len(pth_bytes) < 1024:
            raise ValueError("无效的 .pth 模型文件")
        model_id = f"vm_{uuid.uuid4().hex[:8]}"
        dest = self.voice_models_dir / model_id
        dest.mkdir(parents=True, exist_ok=True)
        _atomic_write_bytes(dest / "model.pth", pth_bytes)
        if index_bytes:
            _atomic_write_bytes(dest / "added.index", index_bytes)
        meta = {
            "name": name.strip() or model_id,
            "sr": 40000,
            "version": "v2",
            "epochs": 0,
            "clean_vocal_seconds": 0.0,
            "median_f0_hz": 0.0,
            "source": "imported",
            "created_at": int(time.time()),
        }
        _atomic_write_json(dest / "meta.json", meta)
        return {"id": model_id, **meta, "has_index": bool(index_bytes), "merged_from": []}

    def merge_models(self, name: str, items: list[dict[str, Any]]) -> dict[str, Any]:
        if not isinstance(items, list) or len(items) < 2 or len(items) > 3:
            raise ValueError("请选择 2～3 个声模进行融合")

        parsed: list[tuple[str, float]] = []
        seen: set[str] = set()
        for entry in items:
            if not isinstance(entry, dict):
                raise ValueError("无效的融合参数")
            mid = str(entry.get("id") or "").strip()
            if not SAFE_ID_RE.fullmatch(mid):
                raise ValueError(f"无效的模型 ID: {mid}")
            if mid in seen:
                raise ValueError("不能重复选择同一个声模")
            try:
                w = float(entry.get("weight", 0))
            except (TypeError, ValueError) as exc:
                raise ValueError("融合比例必须是数字") from exc
            if not (w > 0) or w != w or w == float("inf"):
                raise ValueError("每个声模的融合比例必须大于 0")
            seen.add(mid)
            parsed.append((mid, w))

        total_w = sum(w for _, w in parsed)
        norm_items = [(mid, w / total_w) for mid, w in parsed]
        # Primary model (highest ratio) supplies non-float buffers and target dtype
        primary_idx = max(range(len(norm_items)), key=lambda i: norm_items[i][1])

        import torch  # lazy import to keep startup fast

        def _parse_sr(val: Any) -> int:
            s = str(val or "").strip().lower()
            if s.endswith("k"):
                return int(round(float(s[:-1]) * 1000))
            return int(float(s)) if s else 40000

        loaded: list[dict[str, Any]] = []
        for mid, w in norm_items:
            d = self.voice_models_dir / mid
            pth = d / "model.pth"
            if not pth.is_file():
                raise ValueError(f"声模不存在: {mid}")
            meta: dict[str, Any] = {}
            mp = d / "meta.json"
            if mp.is_file():
                try:
                    meta = json.loads(mp.read_text("utf-8-sig"))
                except Exception:
                    meta = {}
            ckpt = torch.load(str(pth), map_location="cpu", weights_only=False)
            if not isinstance(ckpt, dict) or not isinstance(ckpt.get("weight"), dict):
                raise ValueError(f"声模 {meta.get('name') or mid} 的权重格式不受支持")
            loaded.append({
                "id": mid,
                "name": str(meta.get("name") or mid),
                "weight_ratio": w,
                "meta": meta,
                "ckpt": ckpt,
                "sr": _parse_sr(ckpt.get("sr") or meta.get("sr") or 40000),
                "f0": int(ckpt.get("f0", 1)),
                "version": str(ckpt.get("version") or meta.get("version") or "v2"),
                "config": list(ckpt.get("config") or []),
            })

        ref = loaded[primary_idx]
        ref_w = ref["ckpt"]["weight"]
        ref_keys = set(ref_w.keys())
        for cur in loaded:
            if cur["sr"] != ref["sr"]:
                raise ValueError(f"采样率不一致（{cur['name']}: {cur['sr']//1000}k vs {ref['name']}: {ref['sr']//1000}k），无法融合")
            if cur["f0"] != ref["f0"] or cur["version"] != ref["version"] or cur["config"] != ref["config"]:
                raise ValueError(f"声模架构不一致（{cur['name']} 与 {ref['name']}），无法融合")
            cur_w = cur["ckpt"]["weight"]
            if set(cur_w.keys()) != ref_keys:
                raise ValueError(f"声模权重层结构不一致（{cur['name']}），无法融合")
            for k in ref_keys:
                if tuple(cur_w[k].shape) != tuple(ref_w[k].shape):
                    raise ValueError(f"声模权重维度不一致（{cur['name']} @ {k}），无法融合")

        merged_weight: dict[str, Any] = {}
        with torch.no_grad():
            for k, ref_t in ref_w.items():
                if torch.is_floating_point(ref_t):
                    acc = torch.zeros_like(ref_t, dtype=torch.float32)
                    for cur in loaded:
                        acc.add_(cur["ckpt"]["weight"][k].to(dtype=torch.float32), alpha=cur["weight_ratio"])
                    merged_weight[k] = acc.to(dtype=ref_t.dtype)
                else:
                    merged_weight[k] = ref_t.clone()

        sr_int = ref["sr"]
        sr_tag = f"{sr_int // 1000}k" if sr_int % 1000 == 0 else str(sr_int)
        recipe = [
            {"id": cur["id"], "name": cur["name"], "ratio": round(cur["weight_ratio"] * 100, 1)}
            for cur in loaded
        ]
        auto_name = " + ".join(f"{r['name']}({int(round(r['ratio']))}%)" for r in recipe)
        final_name = name.strip() or auto_name

        bases = {str(cur["meta"].get("base_model") or "").strip() for cur in loaded}
        bases.discard("")
        base_model = next(iter(bases)) if len(bases) == 1 else ("mixed" if len(bases) > 1 else "")

        def _weighted_f0(field: str) -> float:
            vals = [(float(cur["meta"].get(field) or 0.0), cur["weight_ratio"]) for cur in loaded]
            vals = [(v, w) for v, w in vals if v > 0]
            if not vals:
                return 0.0
            wsum = sum(w for _, w in vals)
            return round(sum(v * w for v, w in vals) / wsum, 2)

        model_id = f"vm_{uuid.uuid4().hex[:8]}"
        dest = self.voice_models_dir / model_id
        dest.mkdir(parents=True, exist_ok=True)
        ckpt_out = {
            "weight": merged_weight,
            "config": ref["config"],
            "info": "merged:" + "+".join(f"{r['ratio']}%" for r in recipe),
            "sr": sr_tag,
            "f0": ref["f0"],
            "version": ref["version"],
        }
        tmp_pth = dest / f"model.pth.{uuid.uuid4().hex[:8]}.tmp"
        torch.save(ckpt_out, str(tmp_pth))
        tmp_pth.replace(dest / "model.pth")

        now_ts = int(time.time())
        meta = {
            "name": final_name,
            "sr": sr_int,
            "version": ref["version"],
            "base_model": base_model,
            "epochs": 0,
            "clean_vocal_seconds": 0.0,
            "median_f0_hz": _weighted_f0("median_f0_hz"),
            "f0_p05_hz": _weighted_f0("f0_p05_hz"),
            "f0_p95_hz": _weighted_f0("f0_p95_hz"),
            "source": "merged",
            "merged_from": recipe,
            "created_at": now_ts,
            "updated_at": now_ts,
        }
        _atomic_write_json(dest / "meta.json", meta)
        return {"id": model_id, **meta, "has_index": False}

    def list_covers(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        if not self.voice_covers_dir.is_dir():
            return items
        for d in sorted(self.voice_covers_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if not d.is_dir() or not SAFE_ID_RE.fullmatch(d.name):
                continue
            wav = d / "cover.wav"
            if not wav.is_file():
                continue
            meta_path = d / "meta.json"
            meta: dict[str, Any] = {}
            if meta_path.is_file():
                try:
                    meta = json.loads(meta_path.read_text("utf-8-sig"))
                except Exception:
                    meta = {}
            items.append({
                "id": d.name,
                "title": str(meta.get("title") or d.name),
                "model_id": str(meta.get("model_id") or ""),
                "model_name": str(meta.get("model_name") or ""),
                "pitch_shift": int(meta.get("pitch_shift") or 0),
                "inst_pitch_shift": int(meta.get("inst_pitch_shift") or 0),
                "song_f0_p05_hz": float(meta.get("song_f0_p05_hz") or 0.0),
                "song_f0_p50_hz": float(meta.get("song_f0_p50_hz") or 0.0),
                "song_f0_p95_hz": float(meta.get("song_f0_p95_hz") or 0.0),
                "duration_seconds": float(meta.get("duration_seconds") or 0.0),
                "has_vocals": (d / "vocals.wav").is_file(),
                "has_vocals_dry": (d / "vocals_dry.wav").is_file(),
                "has_inst": (d / "instrumental.wav").is_file(),
                "has_backing": (d / "backing.wav").is_file(),
                "vocal_gain_db": float(meta.get("vocal_gain_db") or 0.0),
                "inst_gain_db": float(meta.get("inst_gain_db") or 0.0),
                "backing_gain_db": float(meta.get("backing_gain_db") or 0.0),
                "reverb": float(meta.get("reverb") if meta.get("reverb") is not None else 0.15),
                "presence_db": float(meta.get("presence_db") or 0.0),
                "lowcut_hz": float(meta.get("lowcut_hz") or 0.0),
                "comp": float(meta.get("comp") or 0.0),
                "delay": float(meta.get("delay") or 0.0),
                "deesser": float(meta.get("deesser") or 0.0),
                "gate": float(meta.get("gate") or 0.0),
                "mud_db": float(meta.get("mud_db") or 0.0),
                "ducking": float(meta.get("ducking") or 0.0),
                "audio_url": f"/api/studio/rvc/covers/{d.name}/audio",
                "cover_url": f"/api/studio/rvc/covers/{d.name}/cover",
                "has_lyrics": (d / "lyrics.lrc").is_file(),
                "liked": bool(meta.get("liked")),
                "vocals_url": f"/api/studio/rvc/covers/{d.name}/vocals" if (d / "vocals.wav").is_file() else "",
                "inst_url": f"/api/studio/rvc/covers/{d.name}/instrumental" if (d / "instrumental.wav").is_file() else "",
                "backing_url": f"/api/studio/rvc/covers/{d.name}/backing" if (d / "backing.wav").is_file() else "",
                "created_at": int(meta.get("created_at") or int(wav.stat().st_mtime)),
            })
        return items

    def _append_log(self, message: str) -> None:
        ts = datetime.datetime.now().strftime("%H:%M:%S")
        line = f"[{ts}] {str(message).strip()}"
        if len(line) > 400:
            line = line[:397] + "..."
        with self._lock:
            self._logs.append(line)

    def get_logs(self, tail: int = 250) -> list[str]:
        with self._lock:
            items = list(self._logs)
        return items[-max(1, min(400, int(tail))):]

    def clear_logs(self) -> None:
        with self._lock:
            self._logs.clear()

    def _cover_dir(self, cover_id: str) -> Optional[Path]:
        if not SAFE_ID_RE.fullmatch(cover_id):
            return None
        d = self.voice_covers_dir / cover_id
        return d if d.is_dir() else None

    def get_cover_audio_path(self, cover_id: str, kind: str = "audio") -> Optional[Path]:
        if not SAFE_ID_RE.fullmatch(cover_id):
            return None
        fname = {
            "vocals": "vocals.wav",
            "vocals_dry": "vocals_dry.wav",
            "instrumental": "instrumental.wav",
            "backing": "backing.wav",
        }.get(kind, "cover.wav")
        p = self.voice_covers_dir / cover_id / fname
        return p if p.is_file() else None

    def get_cover_image_path(self, cover_id: str) -> Optional[Path]:
        d = self._cover_dir(cover_id)
        if d is None:
            return None
        for name in ("cover.jpg", "cover.jpeg", "cover.png", "cover.webp"):
            p = d / name
            if p.is_file():
                return p
        return _pick_default_cover(cover_id, d)

    def save_cover_image(self, cover_id: str, data: bytes, ext: str) -> Path:
        d = self._cover_dir(cover_id)
        if d is None:
            raise FileNotFoundError("翻唱记录不存在")
        norm_ext = ext.lower().lstrip(".")
        if norm_ext == "jpeg":
            norm_ext = "jpg"
        if norm_ext not in ("png", "jpg", "webp"):
            raise ValueError("仅支持 png / jpg / webp 图片")
        for old in ("cover.jpg", "cover.jpeg", "cover.png", "cover.webp"):
            (d / old).unlink(missing_ok=True)
        dest = d / f"cover.{norm_ext}"
        _atomic_write_bytes(dest, data)
        return dest

    def reset_cover_image(self, cover_id: str) -> None:
        d = self._cover_dir(cover_id)
        if d is None:
            raise FileNotFoundError("翻唱记录不存在")
        for old in ("cover.jpg", "cover.jpeg", "cover.png", "cover.webp"):
            (d / old).unlink(missing_ok=True)

    def get_cover_waveform(self, cover_id: str, bars: int = 120) -> list[float]:
        d = self._cover_dir(cover_id)
        if d is None:
            raise FileNotFoundError("翻唱记录不存在")
        cache = d / "waveform.json"
        if cache.is_file():
            try:
                cached = json.loads(cache.read_text("utf-8"))
                if isinstance(cached, list) and len(cached) == bars:
                    return cached
            except Exception:
                pass
        wav = d / "cover.wav"
        if not wav.is_file():
            return [0.2] * bars
        import numpy as np
        import soundfile as sf

        data, _sr = sf.read(str(wav), dtype="float32")
        mono = data.mean(axis=1) if data.ndim == 2 else data
        if mono.size == 0:
            return [0.1] * bars
        chunks = np.array_split(np.abs(mono), bars)
        rms = np.array([float(np.sqrt(np.mean(c * c))) if c.size else 0.0 for c in chunks], dtype=np.float32)
        peak = float(rms.max()) if rms.size else 0.0
        norm = [round(max(0.06, float(v / peak)) if peak > 1e-6 else 0.1, 3) for v in rms]
        try:
            _atomic_write_json(cache, norm)
        except Exception:
            pass
        return norm

    def get_cover_lyrics(self, cover_id: str) -> str:
        d = self._cover_dir(cover_id)
        if d is None:
            raise FileNotFoundError("翻唱记录不存在")
        p = d / "lyrics.lrc"
        return p.read_text("utf-8") if p.is_file() else ""

    def save_cover_lyrics(self, cover_id: str, text: str) -> None:
        d = self._cover_dir(cover_id)
        if d is None:
            raise FileNotFoundError("翻唱记录不存在")
        _atomic_write_bytes(d / "lyrics.lrc", str(text or "").encode("utf-8"))

    def _build_align_cmd_and_env(self, cover_dir: Path, device_mode: str) -> tuple[list[str], dict[str, str]]:
        script = TOOLS_DIR / "align_lyrics.py"
        py = self.venv_python()
        if not py.is_file():
            py = Path(sys.executable)
        cmd = [str(py), str(script), str(cover_dir), "--json", "--device", device_mode]
        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        if device_mode == "cpu":
            # Prevent PyTorch from even creating a CUDA context while a GPU job is running.
            env["CUDA_VISIBLE_DEVICES"] = ""
        return cmd, env

    def cancel_align_job(self) -> bool:
        with self._lock:
            if not self._align_job["active"]:
                return False
            self._align_cancelled = True
            proc = self._align_proc
        if proc is not None:
            _kill_process_tree(proc)
        return True

    def start_align_cover_lyrics(self, cover_id: str, raw_lyrics: str) -> dict[str, Any]:
        d = self._cover_dir(cover_id)
        if d is None:
            raise FileNotFoundError("翻唱记录不存在")
        text = str(raw_lyrics or "").strip()
        if not text:
            raise ValueError("请先输入或粘贴歌词文本")

        with self._lock:
            if self._align_job["active"]:
                raise RuntimeError("当前已有正在进行的歌词打轴任务，请等待完成或先取消。")
            device_mode = "cpu" if self._job["active"] else "auto"
            now = int(time.time())
            self._align_cancelled = False
            self._align_job = {
                "active": True,
                "cover_id": cover_id,
                "device_mode": device_mode,
                "stage": "aligning",
                "message": "CPU 错峰对齐中..." if device_mode == "cpu" else "对齐中...",
                "error": "",
                "started_at": now,
                "finished_at": 0,
            }
            snapshot = dict(self._align_job)

        def _runner() -> None:
            cmd, env = self._build_align_cmd_and_env(d, device_mode)
            mode_note = "CPU 错峰" if device_mode == "cpu" else "自动设备"
            self._append_log(f"开始异步 AI 歌词打轴：{cover_id}（{mode_note}）")
            popen_kwargs: dict[str, Any] = {
                "stdin": subprocess.PIPE,
                "stdout": subprocess.PIPE,
                "stderr": subprocess.PIPE,
                "text": True,
                "encoding": "utf-8",
                "errors": "replace",
                "env": env,
            }
            if os.name == "nt":
                popen_kwargs["creationflags"] = 0x08000000
            try:
                proc = subprocess.Popen(cmd, **popen_kwargs)
                with self._lock:
                    self._align_proc = proc
                stdout, stderr = proc.communicate(input=json.dumps({"raw_lyrics": text}, ensure_ascii=False), timeout=300)
                with self._lock:
                    cancelled = self._align_cancelled
                    self._align_proc = None
                if cancelled:
                    self._append_log(f"AI 歌词打轴已取消：{cover_id}")
                    with self._align_cond:
                        self._align_job.update({"active": False, "stage": "cancelled", "message": "已取消", "error": "", "finished_at": int(time.time())})
                        self._align_cond.notify_all()
                    return
                if proc.returncode != 0:
                    err_lines = (stderr or stdout or "").strip().splitlines()
                    msg = err_lines[-1] if err_lines else f"打轴失败（退出码 {proc.returncode}）"
                    self._append_log(f"AI 歌词打轴失败：{msg}")
                    with self._align_cond:
                        self._align_job.update({"active": False, "stage": "error", "message": msg, "error": msg, "finished_at": int(time.time())})
                        self._align_cond.notify_all()
                    return
                payload = json.loads((stdout or "").strip().splitlines()[-1])
                lrc = str(payload.get("lrc") or "")
                if not lrc.strip():
                    raise RuntimeError("打轴返回空结果")
                self.save_cover_lyrics(cover_id, lrc)
                self._append_log(f"AI 歌词打轴完成：{cover_id}（{len(lrc.splitlines())} 行）")
                with self._align_cond:
                    self._align_job.update({"active": False, "stage": "done", "message": "完成", "error": "", "finished_at": int(time.time())})
                    self._align_cond.notify_all()
            except Exception as exc:
                with self._lock:
                    cancelled = self._align_cancelled
                    proc_ref = self._align_proc
                    self._align_proc = None
                if proc_ref is not None:
                    _kill_process_tree(proc_ref)
                stage = "cancelled" if cancelled else "error"
                msg = "已取消" if cancelled else str(exc)
                self._append_log(f"AI 歌词打轴{msg}")
                with self._align_cond:
                    self._align_job.update({"active": False, "stage": stage, "message": msg, "error": "" if cancelled else msg, "finished_at": int(time.time())})
                    self._align_cond.notify_all()

        threading.Thread(target=_runner, daemon=True).start()
        return snapshot

    def rename_cover(self, cover_id: str, title: str) -> dict[str, Any]:
        d = self._cover_dir(cover_id)
        if d is None:
            raise FileNotFoundError("翻唱记录不存在")
        clean = str(title or "").strip()[:120]
        if not clean:
            raise ValueError("名称不能为空")
        meta_path = d / "meta.json"
        meta: dict[str, Any] = {}
        if meta_path.is_file():
            try:
                meta = json.loads(meta_path.read_text("utf-8-sig"))
            except Exception:
                meta = {}
        meta["title"] = clean
        _atomic_write_json(meta_path, meta)
        return {"ok": True, "title": clean}

    def set_cover_liked(self, cover_id: str, liked: bool) -> dict[str, Any]:
        d = self._cover_dir(cover_id)
        if d is None:
            raise FileNotFoundError("翻唱记录不存在")
        meta_path = d / "meta.json"
        meta: dict[str, Any] = {}
        if meta_path.is_file():
            try:
                meta = json.loads(meta_path.read_text("utf-8-sig"))
            except Exception:
                meta = {}
        meta["liked"] = bool(liked)
        _atomic_write_json(meta_path, meta)
        return {"ok": True, "liked": bool(liked)}

    def remix_cover(
        self,
        cover_id: str,
        vocal_gain_db: float = 0.0,
        inst_gain_db: float = 0.0,
        reverb: Optional[float] = None,
        presence_db: float = 0.0,
        backing_gain_db: float = 0.0,
        lowcut_hz: float = 0.0,
        comp: float = 0.0,
        delay: float = 0.0,
        deesser: float = 0.0,
        gate: float = 0.0,
        mud_db: float = 0.0,
        ducking: float = 0.0,
    ) -> dict[str, Any]:
        if not SAFE_ID_RE.fullmatch(cover_id):
            raise ValueError("无效的翻唱 ID")
        cover_dir = self.voice_covers_dir / cover_id
        voc_path = cover_dir / "vocals.wav"
        voc_dry_path = cover_dir / "vocals_dry.wav"
        inst_path = cover_dir / "instrumental.wav"
        backing_path = cover_dir / "backing.wav"
        if not (voc_path.is_file() or voc_dry_path.is_file()) or not inst_path.is_file():
            raise FileNotFoundError("该翻唱记录缺少人声或伴奏分轨，无法重新合并")

        import math
        import numpy as np
        import soundfile as sf

        voc_db = max(-18.0, min(12.0, float(vocal_gain_db)))
        inst_db = max(-18.0, min(12.0, float(inst_gain_db)))
        back_db = max(-24.0, min(12.0, float(backing_gain_db)))
        pres_db = max(-4.0, min(4.0, float(presence_db)))
        lc_hz = max(0.0, min(160.0, float(lowcut_hz)))
        comp_amt = max(0.0, min(1.0, float(comp)))
        dly_mix = max(0.0, min(0.4, float(delay)))
        deess_amt = max(0.0, min(1.0, float(deesser)))
        gate_amt = max(0.0, min(1.0, float(gate)))
        mud = max(-4.0, min(4.0, float(mud_db)))
        duck_amt = max(0.0, min(1.0, float(ducking)))

        meta_path = cover_dir / "meta.json"
        meta: dict[str, Any] = {}
        if meta_path.is_file():
            try:
                meta = json.loads(meta_path.read_text("utf-8-sig"))
            except Exception:
                meta = {}

        rev_mix = float(meta.get("reverb") if meta.get("reverb") is not None else 0.15) if reverb is None else max(0.0, min(0.6, float(reverb)))

        if voc_dry_path.is_file():
            dry_arr, sr_v = sf.read(str(voc_dry_path), dtype="float32", always_2d=False)
            dry = np.mean(dry_arr, axis=1).astype(np.float32) if dry_arr.ndim > 1 else np.asarray(dry_arr, dtype=np.float32)
            # Soft downward expander / breath & noise gate (max ~12 dB reduction)
            if gate_amt > 0.01 and dry.size >= 256:
                hop = max(64, int(0.010 * sr_v))
                n_blk = int(math.ceil(dry.size / hop))
                pad_n = n_blk * hop - dry.size
                d_pad = np.pad(dry, (0, pad_n)) if pad_n > 0 else dry
                rms_blk = np.sqrt(np.mean(d_pad.reshape(n_blk, hop) ** 2, axis=1) + 1e-12)
                active_rms = float(np.percentile(rms_blk[rms_blk > 1e-4], 75)) if np.any(rms_blk > 1e-4) else 0.0
                if active_rms > 1e-5:
                    thr = max(1e-4, active_rms * (0.04 + 0.14 * gate_amt))
                    min_gain = 10.0 ** ((-12.0 * gate_amt) / 20.0)
                    ratio = np.minimum(rms_blk / thr, 1.0)
                    g_blk = np.clip(np.power(ratio, 1.2 * gate_amt), min_gain, 1.0).astype(np.float32)
                    hop_ms = (hop / float(sr_v)) * 1000.0
                    atk_c = 1.0 - math.exp(-hop_ms / 5.0)
                    rel_c = 1.0 - math.exp(-hop_ms / 90.0)
                    sm_g = np.empty_like(g_blk)
                    g = float(g_blk[0])
                    for i in range(g_blk.size):
                        tgt = float(g_blk[i])
                        g += (tgt - g) * (atk_c if tgt > g else rel_c)
                        sm_g[i] = g
                    centers = np.arange(n_blk, dtype=np.float32) * hop + hop * 0.5
                    g_env = np.interp(np.arange(dry.size, dtype=np.float32), centers, sm_g).astype(np.float32)
                    dry = (dry * g_env).astype(np.float32)
            # Zero-phase high-pass low-cut (removes low rumble/muddiness)
            if lc_hz > 1.0 and dry.size >= 256:
                spec = np.fft.rfft(dry)
                freqs = np.fft.rfftfreq(dry.size, d=1.0 / sr_v)
                hw = np.clip((freqs - lc_hz * 0.75) / max(lc_hz * 0.5, 20.0), 0.0, 1.0)
                hw = hw * hw * (3.0 - 2.0 * hw)
                dry = np.fft.irfft(spec * hw.astype(np.float32), n=dry.size).astype(np.float32)
            # Zero-phase low-mid mud/body bell EQ centered at 320 Hz
            if abs(mud) > 0.01 and dry.size >= 256:
                spec = np.fft.rfft(dry)
                freqs = np.maximum(np.fft.rfftfreq(dry.size, d=1.0 / sr_v), 1e-3)
                oct_dist = np.log2(freqs / 320.0)
                bell = np.exp(-0.5 * (oct_dist / 0.45) ** 2)
                dry = np.fft.irfft(spec * np.power(10.0, (mud * bell) / 20.0).astype(np.float32), n=dry.size).astype(np.float32)
            # Zero-phase high-shelf presence EQ (1.5-4.5 kHz smooth ramp)
            if abs(pres_db) > 0.01 and dry.size >= 256:
                spec = np.fft.rfft(dry)
                freqs = np.fft.rfftfreq(dry.size, d=1.0 / sr_v)
                w = np.clip((freqs - 1500.0) / 3000.0, 0.0, 1.0)
                w = w * w * (3.0 - 2.0 * w)
                dry = np.fft.irfft(spec * np.power(10.0, (pres_db * w) / 20.0).astype(np.float32), n=dry.size).astype(np.float32)
            # Split-band dynamic de-esser (5.2-10 kHz, up to ~10 dB reduction) after presence EQ and before comp/reverb/delay
            if deess_amt > 0.01 and dry.size >= 256 and sr_v > 21000:
                spec = np.fft.rfft(dry)
                freqs = np.fft.rfftfreq(dry.size, d=1.0 / sr_v)
                lo = np.clip((freqs - 4800.0) / 800.0, 0.0, 1.0)
                hi = np.clip((10600.0 - freqs) / 1200.0, 0.0, 1.0)
                sib_mask = (lo * lo * (3.0 - 2.0 * lo)) * (hi * hi * (3.0 - 2.0 * hi))
                sib = np.fft.irfft(spec * sib_mask.astype(np.float32), n=dry.size).astype(np.float32)
                hop = max(64, int(0.010 * sr_v))
                n_blk = int(math.ceil(dry.size / hop))
                pad_n = n_blk * hop - dry.size
                dry_pad = np.pad(dry, (0, pad_n)) if pad_n > 0 else dry
                sib_pad = np.pad(sib, (0, pad_n)) if pad_n > 0 else sib
                dry_rms_blk = np.sqrt(np.mean(dry_pad.reshape(n_blk, hop) ** 2, axis=1) + 1e-12)
                active_rms = float(np.percentile(dry_rms_blk[dry_rms_blk > 1e-4], 75)) if np.any(dry_rms_blk > 1e-4) else 0.0
                if active_rms > 1e-5:
                    sib_rms = np.sqrt(np.mean(sib_pad.reshape(n_blk, hop) ** 2, axis=1) + 1e-12)
                    thr = max(1e-3, active_rms * (0.34 - 0.16 * deess_amt))
                    over = np.maximum(sib_rms / thr, 1.0)
                    min_gain = 10.0 ** ((-10.0 * deess_amt) / 20.0)
                    slope = 1.0 - 1.0 / (1.0 + 4.0 * deess_amt)
                    sib_g_blk = np.clip(np.power(over, -slope), min_gain, 1.0).astype(np.float32)
                    hop_ms = (hop / float(sr_v)) * 1000.0
                    atk_c = 1.0 - math.exp(-hop_ms / 4.0)
                    rel_c = 1.0 - math.exp(-hop_ms / 45.0)
                    sm_g = np.empty_like(sib_g_blk)
                    g = float(sib_g_blk[0])
                    for i in range(sib_g_blk.size):
                        tgt = float(sib_g_blk[i])
                        g += (tgt - g) * (atk_c if tgt < g else rel_c)
                        sm_g[i] = g
                    centers = np.arange(n_blk, dtype=np.float32) * hop + hop * 0.5
                    sib_g = np.interp(np.arange(dry.size, dtype=np.float32), centers, sm_g).astype(np.float32)
                    dry = (dry - sib * (1.0 - sib_g)).astype(np.float32)
            # Block-RMS gentle downward compressor with capped makeup gain
            if comp_amt > 0.01 and dry.size >= 256:
                blk = max(64, int(0.010 * sr_v))
                n_blk = int(math.ceil(dry.size / blk))
                pad_n = n_blk * blk - dry.size
                d_pad = np.pad(dry, (0, pad_n)) if pad_n > 0 else dry
                rms = np.sqrt(np.mean(d_pad.reshape(n_blk, blk) ** 2, axis=1) + 1e-12)
                rms_db = 20.0 * np.log10(rms)
                thr_db = -6.0 - 18.0 * comp_amt
                slope = 1.0 - 1.0 / (1.0 + 3.0 * comp_amt)
                red_db = np.where(rms_db > thr_db, (thr_db - rms_db) * slope, 0.0).astype(np.float32)
                rel_c = 1.0 - math.exp(-((blk / float(sr_v)) * 1000.0) / 80.0)
                sm_db = np.empty_like(red_db)
                g_db = float(red_db[0])
                for i in range(red_db.size):
                    req = float(red_db[i])
                    g_db = req if req < g_db else g_db + (req - g_db) * rel_c
                    sm_db[i] = g_db
                g_lin = np.power(10.0, np.interp(np.arange(dry.size, dtype=np.float32), np.arange(n_blk, dtype=np.float32) * blk, sm_db) / 20.0).astype(np.float32)
                active = rms_db > thr_db
                makeup_db = float(-np.mean(sm_db[active]) * 0.6) if np.any(active) else 0.0
                dry = (dry * g_lin * (10.0 ** (min(6.0, makeup_db) / 20.0))).astype(np.float32)
            # Pure-NumPy Abbey Road stereo reverb matching rvc_worker
            if rev_mix <= 0.0 or dry.size < 256:
                voc = np.stack([dry, dry], axis=1)
            else:
                spec = np.fft.rfft(dry)
                freqs = np.fft.rfftfreq(dry.size, d=1.0 / sr_v)
                hp = np.clip((freqs - 180.0) / 80.0, 0.0, 1.0)
                lp = np.clip((5800.0 - freqs) / 800.0, 0.0, 1.0)
                send = np.fft.irfft(spec * (hp * lp).astype(np.float32), n=dry.size).astype(np.float32)
                pre = int(sr_v * 0.022)
                if 0 < pre < send.size:
                    send = np.concatenate([np.zeros(pre, dtype=np.float32), send[:-pre]])

                def _comb(x: np.ndarray, d: int, fb: float) -> np.ndarray:
                    out = x.astype(np.float32, copy=True)
                    for pos in range(d, out.size, d):
                        end = min(pos + d, out.size)
                        out[pos:end] += fb * out[pos - d : pos - d + (end - pos)]
                    return out

                def _ap(x: np.ndarray, d: int, g: float = 0.55) -> np.ndarray:
                    ww = x.astype(np.float32, copy=True)
                    for pos in range(d, ww.size, d):
                        end = min(pos + d, ww.size)
                        ww[pos:end] += g * ww[pos - d : pos - d + (end - pos)]
                    yy = -g * ww
                    yy[d:] += ww[:-d]
                    return yy

                fb = 0.62 + 0.16 * min(rev_mix / 0.6, 1.0)
                wl = sum(_comb(send, int(sr_v * m / 1000.0), fb) for m in (29.7, 37.1, 41.1, 43.7)) * 0.25
                wr = sum(_comb(send, int(sr_v * m / 1000.0), fb) for m in (31.3, 38.9, 42.7, 45.1)) * 0.25
                for m in (5.1, 12.3):
                    wl = _ap(wl, int(sr_v * m / 1000.0))
                for m in (5.7, 13.1):
                    wr = _ap(wr, int(sr_v * m / 1000.0))
                s_rms = float(np.sqrt(np.mean(send**2)))
                w_rms = float(np.sqrt(0.5 * (np.mean(wl**2) + np.mean(wr**2))))
                if s_rms > 1e-5 and w_rms > 1e-5:
                    nrm = min(2.0, max(0.25, s_rms / w_rms))
                    wl *= nrm
                    wr *= nrm
                voc = np.stack([dry * (1.0 - rev_mix * 0.25) + wl * (rev_mix * 0.85), dry * (1.0 - rev_mix * 0.25) + wr * (rev_mix * 0.85)], axis=1).astype(np.float32)
            # Soft stereo ping-pong delay (L 240ms / R 360ms, 2 decaying taps)
            if dly_mix > 0.005 and dry.size >= 256:
                spec = np.fft.rfft(dry)
                freqs = np.fft.rfftfreq(dry.size, d=1.0 / sr_v)
                bp = np.clip((freqs - 280.0) / 100.0, 0.0, 1.0) * np.clip((4800.0 - freqs) / 800.0, 0.0, 1.0)
                d_send = np.fft.irfft(spec * bp.astype(np.float32), n=dry.size).astype(np.float32)
                dl = np.zeros_like(d_send)
                dr = np.zeros_like(d_send)
                for tap_ms, gain, ch in ((240, 1.0, dl), (360, 0.72, dr), (480, 0.42, dl), (600, 0.28, dr)):
                    off = int(sr_v * tap_ms / 1000.0)
                    if 0 < off < d_send.size:
                        ch[off:] += d_send[:-off] * gain
                voc[:, 0] += dl * dly_mix
                voc[:, 1] += dr * dly_mix
            # Keep vocals.wav in sync with latest EQ/reverb settings
            tmp_voc = cover_dir / "vocals.wav.part"
            sf.write(str(tmp_voc), np.clip(voc, -0.99, 0.99), sr_v, subtype="PCM_16", format="WAV")
            _safe_replace(tmp_voc, voc_path)
        else:
            voc, sr_v = sf.read(str(voc_path), dtype="float32", always_2d=True)

        inst, sr_i = sf.read(str(inst_path), dtype="float32", always_2d=True)
        if sr_v != sr_i:
            raise ValueError("人声与伴奏采样率不一致，无法合并")
        if voc.shape[1] == 1:
            voc = np.repeat(voc, 2, axis=1)
        if inst.shape[1] == 1:
            inst = np.repeat(inst, 2, axis=1)
        min_len = min(len(voc), len(inst))
        bed = inst[:min_len] * (10.0 ** (inst_db / 20.0))
        if backing_path.is_file() and back_db > -23.5:
            back, sr_b = sf.read(str(backing_path), dtype="float32", always_2d=True)
            if sr_b == sr_i:
                if back.shape[1] == 1:
                    back = np.repeat(back, 2, axis=1)
                blen = min(min_len, len(back))
                bed[:blen] += back[:blen] * (10.0 ** (back_db / 20.0))
        # Sidechain vocal ducking: gently lowers instrumental+backing while vocal is active (up to ~4.5 dB)
        if duck_amt > 0.01 and min_len >= 256:
            v_mono = np.mean(voc[:min_len], axis=1).astype(np.float32)
            hop = max(64, int(0.010 * sr_v))
            n_blk = int(math.ceil(min_len / hop))
            pad_n = n_blk * hop - min_len
            v_pad = np.pad(v_mono, (0, pad_n)) if pad_n > 0 else v_mono
            v_rms = np.sqrt(np.mean(v_pad.reshape(n_blk, hop) ** 2, axis=1) + 1e-12)
            active_rms = float(np.percentile(v_rms[v_rms > 1e-4], 75)) if np.any(v_rms > 1e-4) else 0.0
            if active_rms > 1e-5:
                thr = max(1e-3, active_rms * 0.25)
                over = np.clip((v_rms - thr) / max(active_rms * 0.75, 1e-4), 0.0, 1.0)
                d_db = (-4.5 * duck_amt * over).astype(np.float32)
                hop_ms = (hop / float(sr_v)) * 1000.0
                atk_c = 1.0 - math.exp(-hop_ms / 15.0)
                rel_c = 1.0 - math.exp(-hop_ms / 180.0)
                sm_db = np.empty_like(d_db)
                g_db = float(d_db[0])
                for i in range(d_db.size):
                    tgt = float(d_db[i])
                    g_db += (tgt - g_db) * (atk_c if tgt < g_db else rel_c)
                    sm_db[i] = g_db
                centers = np.arange(n_blk, dtype=np.float32) * hop + hop * 0.5
                duck_g = np.power(10.0, np.interp(np.arange(min_len, dtype=np.float32), centers, sm_db) / 20.0).astype(np.float32)
                bed = bed * duck_g[:, None]
        mixed = bed + voc[:min_len] * (10.0 ** (voc_db / 20.0))
        abs_peak = np.max(np.abs(mixed), axis=1)
        ceiling = 0.89  # ~ -1 dBFS ceiling
        if float(np.max(abs_peak)) > ceiling:
            blk = max(32, int(0.003 * sr_v))
            n_blk = int(math.ceil(abs_peak.size / blk))
            pad_n = n_blk * blk - abs_peak.size
            p_pad = np.pad(abs_peak, (0, pad_n)) if pad_n > 0 else abs_peak
            blk_peak = np.max(p_pad.reshape(n_blk, blk), axis=1)
            blk_g = np.where(blk_peak > ceiling, ceiling / np.maximum(blk_peak, 1e-8), 1.0).astype(np.float32)
            node_g = np.ones(n_blk + 1, dtype=np.float32)
            node_g[0], node_g[-1] = blk_g[0], blk_g[-1]
            if n_blk > 1:
                node_g[1:-1] = np.minimum(blk_g[:-1], blk_g[1:])
            rel_c = 1.0 - math.exp(-((blk / float(sr_v)) * 1000.0) / 50.0)
            smoothed = np.empty_like(node_g)
            g = float(node_g[0])
            for i in range(node_g.size):
                req = float(node_g[i])
                g = req if req < g else min(req, g + (1.0 - g) * rel_c)
                smoothed[i] = g
            gain_env = np.interp(np.arange(abs_peak.size, dtype=np.float32), np.arange(n_blk + 1, dtype=np.float32) * blk, smoothed).astype(np.float32)
            mixed = np.clip(mixed * gain_env[:, None], -ceiling, ceiling).astype(np.float32)

        out_wav = cover_dir / "cover.wav"
        tmp_wav = cover_dir / "cover.wav.part"
        sf.write(str(tmp_wav), mixed, sr_v, subtype="PCM_16", format="WAV")
        _safe_replace(tmp_wav, out_wav)

        meta["vocal_gain_db"] = round(voc_db, 2)
        meta["inst_gain_db"] = round(inst_db, 2)
        meta["backing_gain_db"] = round(back_db, 2)
        meta["reverb"] = round(rev_mix, 3)
        meta["presence_db"] = round(pres_db, 2)
        meta["lowcut_hz"] = round(lc_hz, 1)
        meta["comp"] = round(comp_amt, 3)
        meta["delay"] = round(dly_mix, 3)
        meta["deesser"] = round(deess_amt, 3)
        meta["gate"] = round(gate_amt, 3)
        meta["mud_db"] = round(mud, 2)
        meta["ducking"] = round(duck_amt, 3)
        meta["duration_seconds"] = round(min_len / float(sr_v), 2)
        _atomic_write_json(meta_path, meta)
        return {
            "ok": True,
            "cover_id": cover_id,
            "vocal_gain_db": meta["vocal_gain_db"],
            "inst_gain_db": meta["inst_gain_db"],
            "backing_gain_db": meta["backing_gain_db"],
            "reverb": meta["reverb"],
            "presence_db": meta["presence_db"],
            "lowcut_hz": meta["lowcut_hz"],
            "comp": meta["comp"],
            "delay": meta["delay"],
            "deesser": meta["deesser"],
            "gate": meta["gate"],
            "mud_db": meta["mud_db"],
            "ducking": meta["ducking"],
        }

    def delete_cover(self, cover_id: str) -> bool:
        if not SAFE_ID_RE.fullmatch(cover_id):
            raise ValueError("无效的翻唱 ID")
        target = self.voice_covers_dir / cover_id
        if not target.is_dir():
            return False
        shutil.rmtree(target)
        return True

    def cancel_job(self) -> bool:
        with self._lock:
            if not self._job["active"]:
                return False
            self._cancelled = True
            proc = self._proc
        if proc is not None:
            _kill_process_tree(proc)
        return True

    def _run_worker_job(
        self,
        kind: str,
        cmd: list[str],
        *,
        sleep_engine: bool,
        cleanup_paths: list[Path],
        on_done=None,
    ) -> None:
        try:
            if kind in ("train", "convert", "analyze"):
                deadline = time.monotonic() + 60.0
                with self._align_cond:
                    while self._align_job["active"] and self._align_job.get("device_mode") != "cpu" and not self._cancelled:
                        rem = deadline - time.monotonic()
                        if rem <= 0:
                            break
                        self._job.update({"stage": "waiting_vram", "progress": 0.01, "message": "等待当前歌词打轴释放显存..."})
                        self._align_cond.wait(timeout=min(0.5, rem))
                if self._cancelled:
                    now = time.time()
                    with self._lock:
                        self._job_end_ts = now
                        self._job.update({"active": False, "stage": "cancelled", "message": "任务已取消", "finished_at": int(now), "eta_sec": None})
                    return

            if sleep_engine and self.update_bridge_url and self.engine_state() == "running":
                with self._lock:
                    self._job.update({"stage": "sleep", "progress": 0.02, "message": "正在释放主引擎显存..."})
                self.sleep_engine_for_gpu()

            env = os.environ.copy()
            env["PYTHONIOENCODING"] = "utf-8"
            env["YOYO_MODELS_DIR"] = str(self.models_root)
            env.setdefault("HF_ENDPOINT", "https://huggingface.co")

            popen_kwargs: dict[str, Any] = {
                "stdout": subprocess.PIPE,
                "stderr": subprocess.STDOUT,
                "text": True,
                "encoding": "utf-8",
                "errors": "replace",
                "bufsize": 1,
                "env": env,
            }
            if os.name == "nt":
                popen_kwargs["creationflags"] = 0x08000000

            proc = subprocess.Popen(cmd, **popen_kwargs)
            with self._lock:
                self._proc = proc

            last_error = ""
            done_payload: Optional[dict[str, Any]] = None
            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = raw_line.strip()
                if not line:
                    continue
                if line.startswith("{") and line.endswith("}"):
                    try:
                        ev = json.loads(line)
                    except Exception:
                        continue
                    etype = ev.get("event")
                    with self._lock:
                        if etype == "progress":
                            prev_stage = self._job["stage"]
                            new_stage = str(ev.get("stage") or prev_stage)
                            self._job["stage"] = new_stage
                            if "progress" in ev:
                                self._job["progress"] = float(ev["progress"])
                            if ev.get("message"):
                                self._job["message"] = str(ev["message"])
                            if "eta_sec" in ev and ev["eta_sec"] is not None:
                                self._job["eta_sec"] = round(max(0.0, float(ev["eta_sec"])), 1)
                                self._job["eta_scope"] = str(ev.get("eta_scope") or "total")
                                self._eta_updated_ts = time.time()
                            elif new_stage != prev_stage:
                                self._job["eta_sec"] = None
                                self._job["eta_scope"] = ""
                                self._eta_updated_ts = 0.0
                            elif self._job["kind"] == "install" and 0.08 <= self._job["progress"] < 0.99 and self._job_start_ts > 0:
                                elapsed = max(0.1, time.time() - self._job_start_ts)
                                self._job["eta_sec"] = round(elapsed * (1.0 - self._job["progress"]) / self._job["progress"], 1)
                                self._job["eta_scope"] = "total"
                                self._eta_updated_ts = time.time()
                        elif etype == "warning":
                            self._job["warning"] = str(ev.get("message") or "")
                            self._append_log(f"⚠ {ev.get('message') or ''}")
                        elif etype == "error":
                            last_error = str(ev.get("message") or "")
                            self._append_log(f"✖ {last_error}")
                        elif etype == "done":
                            done_payload = ev
                            self._append_log("✓ 任务完成")
                    if etype == "progress" and ev.get("message"):
                        self._append_log(f"[{ev.get('stage') or ''}] {ev.get('message')}")
                else:
                    self._append_log(line)

            rc = proc.wait()
            with self._lock:
                cancelled = self._cancelled
                self._proc = None

            if cancelled:
                now = time.time()
                with self._lock:
                    self._job_end_ts = now
                    self._job.update({
                        "active": False,
                        "stage": "cancelled",
                        "message": "任务已取消",
                        "finished_at": int(now),
                        "eta_sec": None,
                    })
                return

            if rc != 0:
                now = time.time()
                with self._lock:
                    self._job_end_ts = now
                    self._job.update({
                        "active": False,
                        "stage": "error",
                        "error": last_error or f"RVC 任务执行失败（退出码 {rc}）",
                        "message": last_error or f"执行失败（退出码 {rc}）",
                        "finished_at": int(now),
                        "eta_sec": None,
                    })
                return

            result = on_done(done_payload or {}) if on_done else done_payload
            now = time.time()
            with self._lock:
                self._job_end_ts = now
                self._job.update({
                    "active": False,
                    "stage": "done",
                    "progress": 1.0,
                    "message": "完成",
                    "result": result,
                    "finished_at": int(now),
                    "eta_sec": 0.0,
                })
        except Exception as exc:
            now = time.time()
            with self._lock:
                self._proc = None
                self._job_end_ts = now
                self._job.update({
                    "active": False,
                    "stage": "error",
                    "error": str(exc),
                    "message": str(exc),
                    "finished_at": int(now),
                    "eta_sec": None,
                })
        finally:
            if kind in ("convert", "analyze"):
                self._prune_sep_cache(max_entries=5)
            for p in cleanup_paths:
                try:
                    if p.is_dir():
                        shutil.rmtree(p, ignore_errors=True)
                    elif p.exists():
                        p.unlink(missing_ok=True)
                except Exception:
                    pass

    def _begin_job(self, kind: str, message: str) -> None:
        now = time.time()
        with self._lock:
            if self._job["active"]:
                raise RuntimeError("当前已有正在进行的音色训练或翻唱任务，请等待完成或先取消。")
            self._cancelled = False
            self._job_start_ts = now
            self._job_end_ts = 0.0
            self._eta_updated_ts = 0.0
            self._job = {
                "active": True,
                "kind": kind,
                "stage": "starting",
                "progress": 0.0,
                "message": message,
                "warning": "",
                "error": "",
                "result": None,
                "started_at": int(now),
                "finished_at": 0,
                "elapsed_sec": 0.0,
                "eta_sec": None,
                "eta_scope": "",
            }

    def start_install(
        self,
        *,
        base: str = "klm43_x3",
        sample_rate: str = "all",
        karaoke_model: str = "",
        dereverb_model: str = "",
        skip_pretrained: bool = False,
        only_optional: bool = False,
    ) -> None:
        if not self.is_venv_ready():
            raise RuntimeError("未检测到内置 Python 运行环境（runtime/python），请先使用启动器完成环境初始化。")
        label = "正在按需下载可选模型权重..." if only_optional else "正在下载并校验 RVC v2 与 Roformer 权重..."
        self._begin_job("install", label)
        cmd = [
            str(self.venv_python()),
            str(self.worker_script()),
            "--models-dir",
            str(self.models_root),
            "download-models",
            "--base",
            base if base in ("none", *PRETRAINED_BASE_FILES.keys()) else "klm43_x3",
            "--sample-rate",
            sample_rate if sample_rate in ("40k", "48k", "all") else "all",
        ]
        if skip_pretrained:
            cmd.append("--skip-pretrained")
        if only_optional:
            cmd.append("--only-optional")
        if karaoke_model in SEPARATOR_MODEL_FILES["karaoke"]:
            cmd.extend(["--karaoke-model", karaoke_model])
        if dereverb_model in SEPARATOR_MODEL_FILES["dereverb"]:
            cmd.extend(["--dereverb-model", dereverb_model])
        threading.Thread(
            target=self._run_worker_job,
            args=("install", cmd),
            kwargs={"sleep_engine": False, "cleanup_paths": []},
            daemon=True,
        ).start()

    def start_train(
        self,
        name: str,
        input_paths: list[Path],
        *,
        epochs: int = 0,
        batch_size: int = 8,
        sample_rate: int = 0,
        base_model: str = "auto",
        skip_vocal_sep: bool = False,
        no_karaoke: bool = False,
        no_dereverb: bool = False,
        cleanup_dir: Optional[Path] = None,
    ) -> str:
        if not self.is_venv_ready() or not self.is_weights_ready():
            raise RuntimeError("RVC 扩展环境或权重尚未就绪")
        if not input_paths:
            raise ValueError("请至少上传一段参考音频")
        model_id = f"vm_{uuid.uuid4().hex[:8]}"
        out_dir = self.voice_models_dir / model_id
        display_name = name.strip() or model_id
        self._begin_job("train", f"准备训练音色「{display_name}」...")
        cmd = [
            str(self.venv_python()),
            str(self.worker_script()),
            "--models-dir",
            str(self.models_root),
            "train",
            "--inputs",
            *[str(p) for p in input_paths],
            "--output-dir",
            str(out_dir),
            "--name",
            display_name,
            "--epochs",
            str(max(0, min(500, int(epochs)))),
            "--batch-size",
            str(max(2, min(16, int(batch_size)))),
            "--base",
            (base_model or "auto").strip().lower() if (base_model or "auto").strip().lower() in ("auto", *PRETRAINED_BASE_FILES.keys()) else "auto",
        ]
        if int(sample_rate or 0) in (40000, 48000):
            cmd.extend(["--sample-rate", str(int(sample_rate))])
        if skip_vocal_sep:
            cmd.append("--skip-vocal-sep")
        if no_karaoke:
            cmd.append("--no-karaoke")
        if no_dereverb:
            cmd.append("--no-dereverb")

        def _on_done(payload: dict[str, Any]) -> dict[str, Any]:
            return {"model_id": model_id, "name": display_name, "meta": payload.get("meta") or {}}

        threading.Thread(
            target=self._run_worker_job,
            args=("train", cmd),
            kwargs={
                "sleep_engine": True,
                "cleanup_paths": [cleanup_dir] if cleanup_dir else [],
                "on_done": _on_done,
            },
            daemon=True,
        ).start()
        return model_id

    def start_convert(
        self,
        model_id: str,
        target_path: Path,
        title: str,
        *,
        pitch: str = "auto",
        index_rate: float = 0.65,
        protect: float = 0.33,
        reverb: float = 0.15,
        vocal_gain_db: float = 0.0,
        no_karaoke: bool = False,
        no_dereverb: bool = False,
        karaoke_model: str = "gabox",
        dereverb_model: str = "less_aggressive",
        cross_gender: str = "off",
        smooth_f0: bool = False,
        cleanup_dir: Optional[Path] = None,
    ) -> str:
        if not self.is_venv_ready() or not self.is_weights_ready():
            raise RuntimeError("RVC 扩展环境或权重尚未就绪")
        if not SAFE_ID_RE.fullmatch(model_id):
            raise ValueError("无效的模型 ID")
        model_dir = self.voice_models_dir / model_id
        if not (model_dir / "model.pth").is_file():
            raise FileNotFoundError("所选音色模型不存在")
        model_name = model_id
        meta_path = model_dir / "meta.json"
        if meta_path.is_file():
            try:
                model_name = str(json.loads(meta_path.read_text("utf-8")).get("name") or model_id)
            except Exception:
                pass

        cover_id = f"vc_{uuid.uuid4().hex[:8]}"
        cover_dir = self.voice_covers_dir / cover_id
        cover_dir.mkdir(parents=True, exist_ok=True)
        out_wav = cover_dir / "cover.wav"
        vocals_wav = cover_dir / "vocals.wav"
        vocals_dry_wav = cover_dir / "vocals_dry.wav"
        inst_wav = cover_dir / "instrumental.wav"
        backing_wav = cover_dir / "backing.wav"

        self._begin_job("convert", f"正在用「{model_name}」翻唱《{title}》...")
        cmd = [
            str(self.venv_python()),
            str(self.worker_script()),
            "--models-dir",
            str(self.models_root),
            "convert",
            "--target",
            str(target_path),
            "--model",
            str(model_dir),
            "--output",
            str(out_wav),
            "--save-vocals",
            str(vocals_wav),
            "--save-vocals-dry",
            str(vocals_dry_wav),
            "--save-inst",
            str(inst_wav),
            "--save-backing",
            str(backing_wav),
            "--pitch",
            str(pitch),
            "--index-rate",
            str(max(0.0, min(1.0, float(index_rate)))),
            "--protect",
            str(max(0.0, min(0.5, float(protect)))),
            "--reverb",
            str(max(0.0, min(0.6, float(reverb)))),
            "--vocal-gain-db",
            str(max(-12.0, min(12.0, float(vocal_gain_db)))),
        ]
        if no_karaoke:
            cmd.append("--no-karaoke")
        if no_dereverb:
            cmd.append("--no-dereverb")
        if karaoke_model in ("aufr33_viperx", "gabox"):
            cmd.extend(["--karaoke-model", karaoke_model])
        if dereverb_model in ("anvuew", "less_aggressive"):
            cmd.extend(["--dereverb-model", dereverb_model])
        if cross_gender in ("f2m", "m2f", "f2m_strong", "m2f_strong"):
            cmd.extend(["--cross-gender", cross_gender])
        if smooth_f0:
            cmd.append("--smooth-f0")
        cmd.extend(["--cache-dir", str(self.sep_cache_dir)])

        def _on_done(payload: dict[str, Any]) -> dict[str, Any]:
            meta = {
                "title": f"{title} ({model_name} 翻唱)",
                "model_id": model_id,
                "model_name": model_name,
                "pitch_shift": int(payload.get("pitch_shift") or 0),
                "inst_pitch_shift": int(payload.get("inst_pitch_shift") or 0),
                "song_f0_p05_hz": float(payload.get("song_f0_p05_hz") or 0.0),
                "song_f0_p50_hz": float(payload.get("song_f0_p50_hz") or 0.0),
                "song_f0_p95_hz": float(payload.get("song_f0_p95_hz") or 0.0),
                "vocal_gain_db": round(max(-12.0, min(12.0, float(vocal_gain_db))), 2),
                "inst_gain_db": 0.0,
                "backing_gain_db": float(payload.get("backing_gain_db") or 0.0),
                "cross_gender": str(payload.get("cross_gender") or cross_gender),
                "reverb": round(max(0.0, min(0.6, float(reverb))), 3),
                "presence_db": 0.0,
                "duration_seconds": float(payload.get("duration_seconds") or 0.0),
                "created_at": int(time.time()),
            }
            _atomic_write_json(cover_dir / "meta.json", meta)
            return {
                "cover_id": cover_id,
                "audio_url": f"/api/studio/rvc/covers/{cover_id}/audio",
                "vocals_url": f"/api/studio/rvc/covers/{cover_id}/vocals",
                "inst_url": f"/api/studio/rvc/covers/{cover_id}/instrumental" if inst_wav.is_file() else "",
                "backing_url": f"/api/studio/rvc/covers/{cover_id}/backing" if backing_wav.is_file() else "",
                **meta,
            }

        threading.Thread(
            target=self._run_worker_job,
            args=("convert", cmd),
            kwargs={
                "sleep_engine": True,
                "cleanup_paths": [cleanup_dir] if cleanup_dir else [],
                "on_done": _on_done,
            },
            daemon=True,
        ).start()
        return cover_id

    def start_analyze_song(
        self,
        target_path: Path,
        title: str,
        *,
        no_karaoke: bool = False,
        karaoke_model: str = "gabox",
        cleanup_dir: Optional[Path] = None,
    ) -> None:
        if not self.is_venv_ready() or not self.is_weights_ready():
            raise RuntimeError("RVC 扩展环境或权重尚未就绪")
        self._begin_job("analyze", f"正在检测《{title}》的人声音域...")
        cmd = [
            str(self.venv_python()),
            str(self.worker_script()),
            "--models-dir",
            str(self.models_root),
            "analyze-f0",
            "--input",
            str(target_path),
            "--cache-dir",
            str(self.sep_cache_dir),
        ]
        if no_karaoke:
            cmd.append("--no-karaoke")
        if karaoke_model in ("aufr33_viperx", "gabox"):
            cmd.extend(["--karaoke-model", karaoke_model])

        def _on_done(payload: dict[str, Any]) -> dict[str, Any]:
            return {
                "title": title,
                "f0_p05_hz": float(payload.get("f0_p05_hz") or 0.0),
                "f0_p50_hz": float(payload.get("f0_p50_hz") or 0.0),
                "f0_p95_hz": float(payload.get("f0_p95_hz") or 0.0),
            }

        threading.Thread(
            target=self._run_worker_job,
            args=("analyze", cmd),
            kwargs={
                "sleep_engine": True,
                "cleanup_paths": [cleanup_dir] if cleanup_dir else [],
                "on_done": _on_done,
            },
            daemon=True,
        ).start()
