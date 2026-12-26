#!/usr/bin/env python3
"""Standalone RVC v2 voice model trainer & full-song cover studio."""

from __future__ import annotations

import argparse
import hmac
import json
import mimetypes
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

TOOLS_DIR = Path(__file__).resolve().parent
REPO_ROOT = TOOLS_DIR.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import ai_theme  # noqa: E402
import rvc_manager  # noqa: E402
import voice_enhance  # noqa: E402

OUT_DIR = Path(os.environ.get("YOYO_OUT_DIR", str(REPO_ROOT / "data"))).resolve()
MGR = rvc_manager.RvcManager(out_dir=OUT_DIR)

MODEL_DEL_RE = re.compile(r"/api/studio/rvc/models/([A-Za-z0-9_-]{4,64})")
COVER_AUDIO_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})/(audio|vocals|vocals_dry|instrumental|backing)")
COVER_IMG_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})/cover")
COVER_WAVE_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})/waveform")
COVER_LYRICS_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})/lyrics")
COVER_LYRICS_ALIGN_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})/lyrics/align")
COVER_RENAME_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})/rename")
COVER_LIKE_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})/like")
STATIC_COVER_RE = re.compile(r"/covers/([A-Za-z0-9_-]+\.webp)")
LOCALE_RE = re.compile(r"/locales/([A-Za-z0-9_-]+\.json)")
JS_MOD_RE = re.compile(r"/js/([A-Za-z0-9_-]+\.js)")
COVER_REMIX_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})/remix")
COVER_DEL_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})")
RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")
MAX_UPLOAD_BYTES = 512 * 1024 * 1024  # 512 MB
MAX_COVER_BYTES = 10 * 1024 * 1024  # 10 MB
AUDIO_EXTS = {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".opus", ".aac", ".wma"}
EXPORT_AUDIO_TYPES: dict[str, str] = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
    "m4a": "audio/mp4",
    "opus": "audio/ogg",
}
_FFMPEG_ARGS: dict[str, list[str]] = {
    "mp3": ["-c:a", "libmp3lame", "-b:a", "320k"],
    "flac": ["-c:a", "flac"],
    "ogg": ["-c:a", "libvorbis", "-q:a", "6"],
    "m4a": ["-c:a", "aac", "-b:a", "256k", "-f", "mp4"],
    "opus": ["-c:a", "libopus", "-b:a", "192k"],
}
_EXPORT_LOCKS: dict[tuple[str, str], threading.Lock] = {}
_EXPORT_LOCKS_GUARD = threading.Lock()
SESSION_TOKEN = os.environ.get("YOYO_SESSION_TOKEN", "").strip() or secrets.token_urlsafe(24)
AUTH_ENABLED = True


def _safe_filename(raw: str) -> str:
    name = urllib.parse.unquote(raw or "").strip().replace("\\", "/").split("/")[-1]
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", name).strip(". ")
    return name[:120] if name else "audio.bin"


def _ensure_exported_audio(src: Path, fmt: str) -> Path:
    fmt = fmt.lower().lstrip(".")
    if fmt == "wav":
        return src
    if fmt not in _FFMPEG_ARGS:
        raise ValueError(f"不支持的导出格式：{fmt}")
    out_path = src.with_name(f"export-{src.stem}.{fmt}")
    key = (str(out_path), fmt)
    with _EXPORT_LOCKS_GUARD:
        lock = _EXPORT_LOCKS.setdefault(key, threading.Lock())
    with lock:
        if out_path.is_file() and out_path.stat().st_mtime >= src.stat().st_mtime:
            return out_path
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            raise FileNotFoundError(f"未找到 ffmpeg，无法导出 {fmt.upper()} 格式")
        tmp = out_path.with_name(f".{out_path.name}.{os.getpid()}.part.{fmt}")
        try:
            res = subprocess.run(
                [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src), *_FFMPEG_ARGS[fmt], str(tmp)],
                capture_output=True,
                text=True,
                timeout=180,
            )
            if res.returncode != 0:
                raise RuntimeError(res.stderr.strip() or f"ffmpeg exit {res.returncode}")
            os.replace(tmp, out_path)
            return out_path
        except Exception:
            tmp.unlink(missing_ok=True)
            raise


def _cover_download_name(cover_id: str, kind: str, fmt: str) -> str:
    title = ""
    meta_path = MGR.voice_covers_dir / cover_id / "meta.json"
    if meta_path.is_file():
        try:
            title = str(json.loads(meta_path.read_text(encoding="utf-8")).get("title") or "").strip()
        except Exception:
            pass
    base = title or cover_id
    if kind != "audio":
        base = f"{base}-{kind}"
    return _safe_filename(f"{base}.{fmt}")


_BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
_LYRIC_PROXY_RULES: dict[tuple[str, str], dict[str, Any]] = {
    ("https://u.y.qq.com", "/cgi-bin/musicu.fcg"): {
        "methods": {"POST"},
        "headers": {"Referer": "https://y.qq.com/", "User-Agent": _BROWSER_UA, "Content-Type": "application/json"},
    },
    ("http://complexsearch.kugou.com", "/v2/search/song"): {
        "methods": {"GET"},
        "headers": {"User-Agent": "Android14-1070-11070-201-0-SearchSong-wifi", "x-router": "complexsearch.kugou.com"},
        "pass": {"kg-rec", "kg-rc", "kg-clienttimems", "mid"},
    },
    ("http://mobilecdn.kugou.com", "/api/v3/search/song"): {"methods": {"GET"}, "headers": {"User-Agent": _BROWSER_UA}},
    ("https://krcs.kugou.com", "/search"): {"methods": {"GET"}, "headers": {"User-Agent": _BROWSER_UA}},
    ("https://lyrics.kugou.com", "/download"): {"methods": {"GET"}, "headers": {"User-Agent": _BROWSER_UA}},
    ("https://expendablekmr.kugou.com", "/v1/audio_climax/audio"): {"methods": {"GET"}, "headers": {"User-Agent": _BROWSER_UA}},
    ("https://music.163.com", "/api/cloudsearch/pc"): {"methods": {"GET"}, "headers": {"Referer": "https://music.163.com/", "User-Agent": _BROWSER_UA}},
    ("https://music.163.com", "/api/song/lyric/v1"): {"methods": {"GET"}, "headers": {"Referer": "https://music.163.com/", "User-Agent": _BROWSER_UA}},
    ("https://music.163.com", "/api/song/detail/"): {"methods": {"GET"}, "headers": {"Referer": "https://music.163.com/", "User-Agent": _BROWSER_UA}},
    ("https://music.163.com", "/api/song/chorus"): {"methods": {"GET"}, "headers": {"Referer": "https://music.163.com/", "User-Agent": _BROWSER_UA}},
    ("https://api.amll.dev", "/v1/lyrics/search"): {"methods": {"GET"}, "headers": {"User-Agent": _BROWSER_UA}},
    ("https://api.amll.dev", "/v1/lyrics/get"): {"methods": {"GET"}, "headers": {"User-Agent": _BROWSER_UA}},
}


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _resolve_upload(upload_id: str) -> Path:
    if not rvc_manager.SAFE_ID_RE.fullmatch(upload_id):
        raise ValueError("无效的上传文件 ID")
    udir = MGR.uploads_dir / upload_id
    if not udir.is_dir():
        raise ValueError("上传文件不存在或已过期")
    files = [p for p in udir.iterdir() if p.is_file() and not p.name.endswith(".part")]
    if not files:
        raise ValueError("上传目录为空")
    return files[0]


def _resolve_local_file(raw_path: str, allowed_exts: set[str]) -> Path:
    p = Path(raw_path).expanduser().resolve()
    if not p.is_file():
        raise ValueError(f"本地文件不存在：{p}")
    if allowed_exts and p.suffix.lower() not in allowed_exts:
        raise ValueError(f"不支持的文件格式：{p.suffix}")
    return p


def _open_in_file_manager(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    if sys.platform == "win32":
        os.startfile(str(path))  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(path)])
    else:
        subprocess.Popen(["xdg-open", str(path)])


INDEX_HTML_PATH = TOOLS_DIR / "rvc_studio_ui.html"
STYLE_CSS_PATH = TOOLS_DIR / "style.css"
I18N_JS_PATH = TOOLS_DIR / "i18n.js"
JS_DIR = TOOLS_DIR / "js"
LOCALES_DIR = TOOLS_DIR / "locales"
IMMERSIVE_DIR = TOOLS_DIR / "immersive"



class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        return  # keep console clean

    def _send_json(self, status: int, data: Any) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> Any:
        try:
            length = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            return json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的 JSON 请求"})
            return None

    def _serve_audio(self, path: Path, download_name: str, as_attachment: bool, content_type: str = "audio/wav") -> None:
        size = path.stat().st_size
        disp = "attachment" if as_attachment else "inline"
        ascii_name = re.sub(r'[^\x20-\x7e]|["\\]', "_", download_name) or f"audio{path.suffix}"
        utf8_name = urllib.parse.quote(download_name, safe="")
        range_hdr = self.headers.get("Range")
        start, end = 0, size - 1
        status = HTTPStatus.OK
        if range_hdr and not as_attachment:
            m = RANGE_RE.fullmatch(range_hdr.strip())
            if m:
                if m[1]:
                    start = int(m[1])
                if m[2]:
                    end = min(int(m[2]), size - 1)
                else:
                    # Cap open-ended Range chunks so Windows releases the WAV handle promptly
                    end = min(start + 2 * 1024 * 1024 - 1, size - 1)
                if start >= size or start > end:
                    self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                status = HTTPStatus.PARTIAL_CONTENT
        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Disposition", f'{disp}; filename="{ascii_name}"; filename*=UTF-8\'\'{utf8_name}')
        self.send_header("Content-Length", str(length))
        if status == HTTPStatus.PARTIAL_CONTENT:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with path.open("rb") as fh:
            fh.seek(start)
            remaining = length
            while remaining > 0:
                chunk = fh.read(min(65536, remaining))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    break
                remaining -= len(chunk)

    def _is_authorized(self) -> bool:
        if not AUTH_ENABLED:
            return True
        hdr = (self.headers.get("X-YoYo-Token") or "").strip()
        if hdr and hmac.compare_digest(hdr, SESSION_TOKEN):
            return True
        raw_cookie = self.headers.get("Cookie") or ""
        if raw_cookie:
            c = SimpleCookie()
            try:
                c.load(raw_cookie)
                m = c.get("yoyo_token")
                if m and hmac.compare_digest(m.value, SESSION_TOKEN):
                    return True
            except Exception:
                pass
        return False

    def do_GET(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        p = parsed.path
        if p == "/api/studio/rvc/health":
            return self._send_json(HTTPStatus.OK, {"ok": True})
        if p in ("/", "/index.html"):
            qs = urllib.parse.parse_qs(parsed.query)
            tok = (qs.get("token") or [""])[0]
            body = INDEX_HTML_PATH.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            if tok and hmac.compare_digest(tok, SESSION_TOKEN):
                self.send_header("Set-Cookie", f"yoyo_token={SESSION_TOKEN}; Path=/; HttpOnly; SameSite=Strict")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if p == "/style.css":
            if not STYLE_CSS_PATH.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Stylesheet not found"})
            body = STYLE_CSS_PATH.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/css; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if p == "/i18n.js":
            if not I18N_JS_PATH.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "i18n script not found"})
            body = I18N_JS_PATH.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/javascript; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        mjs = JS_MOD_RE.fullmatch(p)
        if mjs:
            js_path = JS_DIR / mjs[1]
            if not js_path.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "JS module not found"})
            body = js_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/javascript; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        mloc = LOCALE_RE.fullmatch(p)
        if mloc:
            loc_path = LOCALES_DIR / mloc[1]
            if not loc_path.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Locale not found"})
            body = loc_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if p in ("/favicon.ico", "/favicon.png"):
            icon_name, mime = ("icon.ico", "image/x-icon") if p.endswith(".ico") else ("icon.png", "image/png")
            icon_path = REPO_ROOT / "assets" / icon_name
            if not icon_path.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Icon not found"})
            body = icon_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime)
            self.send_header("Cache-Control", "public, max-age=3600")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if p == "/immersive" or p.startswith("/immersive/"):
            rel = p[len("/immersive"):].lstrip("/") or "index.html"
            root_dir = IMMERSIVE_DIR.resolve()
            target = (root_dir / rel).resolve()
            if not target.is_relative_to(root_dir):
                return self._send_json(HTTPStatus.FORBIDDEN, {"error": "Forbidden"})
            if target.is_dir():
                target = target / "index.html"
            if not target.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Immersive asset not found"})
            ext = target.suffix.lower()
            mime = {
                ".html": "text/html; charset=utf-8",
                ".js": "application/javascript; charset=utf-8",
                ".mjs": "application/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8",
                ".json": "application/json; charset=utf-8",
                ".svg": "image/svg+xml",
                ".wasm": "application/wasm",
                ".fpx": "application/octet-stream",
                ".woff2": "font/woff2",
                ".webp": "image/webp",
                ".png": "image/png",
                ".jpg": "image/jpeg",
            }.get(ext) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
            body = target.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime)
            cache = "public, max-age=31536000, immutable" if rel.startswith("assets/") else "no-cache"
            self.send_header("Cache-Control", cache)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if p == "/api/lyric-proxy":
            return self._handle_lyric_proxy("GET", parsed.query)
        if p == "/api/studio/rvc/status":
            return self._send_json(HTTPStatus.OK, MGR.get_status())
        if p == "/api/studio/rvc/models":
            return self._send_json(HTTPStatus.OK, {"models": MGR.list_models()})
        if p == "/api/studio/rvc/covers":
            return self._send_json(HTTPStatus.OK, {"covers": MGR.list_covers()})
        if p == "/api/studio/rvc/logs":
            return self._send_json(HTTPStatus.OK, {"logs": MGR.get_logs()})
        if p == "/api/studio/rvc/settings/storage":
            return self._send_json(HTTPStatus.OK, MGR.get_storage_info())
        if p == "/api/studio/rvc/record/enhance/status":
            return self._send_json(HTTPStatus.OK, voice_enhance.get_enhance_status(MGR.models_root))
        ms = STATIC_COVER_RE.fullmatch(p)
        if ms:
            img_path = REPO_ROOT / "assets" / "covers" / ms[1]
            if not img_path.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Cover not found"})
            body = img_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "image/webp")
            self.send_header("Cache-Control", "public, max-age=86400")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        mc = COVER_IMG_RE.fullmatch(p)
        if mc:
            img_path = MGR.get_cover_image_path(mc[1])
            if img_path is None:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "封面不存在"})
            mime = {".png": "image/png", ".webp": "image/webp"}.get(img_path.suffix.lower(), "image/jpeg")
            body = img_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        mw = COVER_WAVE_RE.fullmatch(p)
        if mw:
            try:
                return self._send_json(HTTPStatus.OK, {"peaks": MGR.get_cover_waveform(mw[1])})
            except FileNotFoundError:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "翻唱记录不存在"})
            except Exception as err:
                return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(err)})
        ml = COVER_LYRICS_RE.fullmatch(p)
        if ml:
            try:
                return self._send_json(HTTPStatus.OK, {
                    "lyrics": MGR.get_cover_lyrics(ml[1]),
                    "fia": MGR.get_cover_fia_lyrics(ml[1]),
                })
            except FileNotFoundError:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "翻唱记录不存在"})
        m = COVER_AUDIO_RE.fullmatch(p)
        if m:
            wav = MGR.get_cover_audio_path(m[1], m[2])
            if wav is None:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "翻唱音频不存在"})
            qs = urllib.parse.parse_qs(parsed.query)
            fmt = (qs.get("format") or ["wav"])[0].strip().lower()
            if fmt not in EXPORT_AUDIO_TYPES:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"不支持的导出格式：{fmt}"})
            try:
                audio_path = _ensure_exported_audio(wav, fmt)
            except FileNotFoundError as err:
                return self._send_json(HTTPStatus.NOT_IMPLEMENTED, {"error": str(err)})
            except Exception as err:
                return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"{fmt.upper()} 转码失败：{err}"})
            dl_name = _cover_download_name(m[1], m[2], fmt)
            return self._serve_audio(audio_path, dl_name, qs.get("download") == ["1"], EXPORT_AUDIO_TYPES[fmt])
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not Found"})

    def do_POST(self) -> None:
        if not self._is_authorized():
            return self._send_json(HTTPStatus.FORBIDDEN, {"error": "会话鉴权失败，请通过启动器或带令牌的本地地址访问。"})
        parsed = urllib.parse.urlsplit(self.path)
        p = parsed.path
        if p == "/api/lyric-proxy":
            return self._handle_lyric_proxy("POST", parsed.query)
        if p == "/api/immersive/ai-theme":
            body = self._read_json()
            if body is None:
                return
            try:
                return self._send_json(HTTPStatus.OK, ai_theme.generate_ai_theme(body))
            except ValueError as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_GATEWAY, {"error": str(err)})
        if p == "/api/immersive/ai-theme/test":
            body = self._read_json()
            if body is None:
                return
            try:
                return self._send_json(HTTPStatus.OK, ai_theme.test_ai_connection(body))
            except ValueError as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(err)})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": str(err)})
        if p == "/api/immersive/ai-theme/models":
            body = self._read_json()
            if body is None:
                return
            try:
                return self._send_json(HTTPStatus.OK, ai_theme.list_ai_models(body))
            except ValueError as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "models": [], "error": str(err)})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "models": [], "error": str(err)})
        if p == "/api/studio/rvc/upload":
            return self._handle_upload()
        if p == "/api/studio/rvc/record/enhance":
            return self._handle_record_enhance(parsed.query)
        if p == "/api/studio/rvc/logs/clear":
            MGR.clear_logs()
            return self._send_json(HTTPStatus.OK, {"ok": True})
        if p == "/api/studio/rvc/settings/open-dir":
            body = self._read_json()
            if body is None:
                return
            target = str(body.get("target") or "").strip()
            dir_map = {"data": MGR.out_dir, "models": MGR.models_root}
            if target not in dir_map:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的目录目标"})
            try:
                _open_in_file_manager(dir_map[target])
                return self._send_json(HTTPStatus.OK, {"ok": True, "path": str(dir_map[target])})
            except Exception as err:
                return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(err)})
        if p == "/api/studio/rvc/settings/clean-cache":
            try:
                return self._send_json(HTTPStatus.OK, MGR.clean_cache())
            except RuntimeError as err:
                return self._send_json(HTTPStatus.CONFLICT, {"error": str(err)})
            except Exception as err:
                return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(err)})
        mc_up = COVER_IMG_RE.fullmatch(p)
        if mc_up:
            qs = urllib.parse.parse_qs(parsed.query)
            if qs.get("reset") == ["1"]:
                try:
                    MGR.reset_cover_image(mc_up[1])
                    return self._send_json(HTTPStatus.OK, {"ok": True})
                except Exception as err:
                    return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
            try:
                length = int(self.headers.get("Content-Length") or "0")
                if length <= 0 or length > MAX_COVER_BYTES:
                    return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "图片为空或超过 10 MB"})
                data = self.rfile.read(length)
                fname = _safe_filename(self.headers.get("X-Filename", "cover.png"))
                ext = Path(fname).suffix.lower() or ".png"
                MGR.save_cover_image(mc_up[1], data, ext)
                return self._send_json(HTTPStatus.OK, {"ok": True})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
        if p == "/api/studio/rvc/install":
            body: dict[str, Any] = {}
            if int(self.headers.get("Content-Length") or "0") > 0:
                parsed_body = self._read_json()
                if parsed_body is None:
                    return
                body = parsed_body
            try:
                MGR.start_install(
                    base=str(body.get("base") or "klm43_x3").strip(),
                    sample_rate=str(body.get("sample_rate") or "all").strip(),
                    karaoke_model=str(body.get("karaoke_model") or "").strip(),
                    dereverb_model=str(body.get("dereverb_model") or "").strip(),
                    skip_pretrained=bool(body.get("skip_pretrained")),
                    only_optional=bool(body.get("only_optional")),
                )
                return self._send_json(HTTPStatus.OK, {"ok": True})
            except Exception as err:
                return self._send_json(HTTPStatus.CONFLICT, {"error": str(err)})
        if p == "/api/studio/rvc/cancel":
            return self._send_json(HTTPStatus.OK, {"ok": MGR.cancel_job()})
        if p == "/api/studio/rvc/lyrics/align/cancel":
            return self._send_json(HTTPStatus.OK, {"ok": MGR.cancel_align_job()})

        body = self._read_json()
        if body is None:
            return
        if p == "/api/studio/rvc/models/import":
            try:
                pth_local = str(body.get("pth_local_path") or "").strip()
                if pth_local:
                    pth_file = _resolve_local_file(pth_local, {".pth"})
                    pth_cleanup = None
                else:
                    pth_file = _resolve_upload(str(body.get("pth_upload_id") or "").strip())
                    pth_cleanup = pth_file.parent
                idx_local = str(body.get("index_local_path") or "").strip()
                idx_id = str(body.get("index_upload_id") or "").strip()
                idx_bytes, idx_dir = None, None
                if idx_local:
                    idx_bytes = _resolve_local_file(idx_local, {".index"}).read_bytes()
                elif idx_id:
                    idx_file = _resolve_upload(idx_id)
                    idx_bytes, idx_dir = idx_file.read_bytes(), idx_file.parent
                item = MGR.import_model(str(body.get("name") or "").strip() or pth_file.stem, pth_file.read_bytes(), idx_bytes)
                if pth_cleanup:
                    shutil.rmtree(pth_cleanup, ignore_errors=True)
                if idx_dir:
                    shutil.rmtree(idx_dir, ignore_errors=True)
                return self._send_json(HTTPStatus.OK, {"ok": True, "model": item})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        if p == "/api/studio/rvc/models/merge":
            try:
                item = MGR.merge_models(
                    str(body.get("name") or "").strip(),
                    body.get("models") if isinstance(body.get("models"), list) else [],
                )
                return self._send_json(HTTPStatus.OK, {"ok": True, "model": item})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        if p == "/api/studio/rvc/models/train":
            try:
                local_paths = body.get("local_paths") or []
                upload_ids = body.get("upload_ids") or []
                inputs: list[Path] = []
                batch_dir: Path | None = None
                if isinstance(local_paths, list) and local_paths:
                    for lp in local_paths:
                        inputs.append(_resolve_local_file(str(lp), AUDIO_EXTS))
                elif isinstance(upload_ids, list) and upload_ids:
                    batch_dir = MGR.uploads_dir / f"batch_{uuid.uuid4().hex[:8]}"
                    batch_dir.mkdir(parents=True, exist_ok=True)
                    for uid in upload_ids:
                        src = _resolve_upload(str(uid))
                        dst = batch_dir / f"{len(inputs)}_{src.name}"
                        shutil.move(str(src), str(dst))
                        shutil.rmtree(src.parent, ignore_errors=True)
                        inputs.append(dst)
                else:
                    return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "请至少上传一段参考音频"})
                model_id = MGR.start_train(
                    str(body.get("name") or "").strip() or "未命名音色",
                    inputs,
                    epochs=int(body.get("epochs") or 0),
                    sample_rate=int(body.get("sample_rate") or 0),
                    base_model=str(body.get("base_model") or "auto").strip(),
                    skip_vocal_sep=bool(body.get("skip_vocal_sep")),
                    no_karaoke=bool(body.get("no_karaoke")),
                    no_dereverb=bool(body.get("no_dereverb")),
                    cleanup_dir=batch_dir,
                )
                return self._send_json(HTTPStatus.OK, {"ok": True, "model_id": model_id})
            except Exception as err:
                return self._send_json(HTTPStatus.CONFLICT, {"error": str(err)})

        if p == "/api/studio/rvc/analyze":
            try:
                local_path = str(body.get("local_path") or "").strip()
                if local_path:
                    target_path = _resolve_local_file(local_path, AUDIO_EXTS)
                    cleanup_dir = None
                else:
                    upload_id = str(body.get("upload_id") or "").strip()
                    if not upload_id:
                        return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "请先上传目标歌曲"})
                    target_path = _resolve_upload(upload_id)
                    cleanup_dir = target_path.parent
                MGR.start_analyze_song(
                    target_path=target_path,
                    title=str(body.get("title") or "").strip() or target_path.stem,
                    no_karaoke=bool(body.get("no_karaoke")),
                    karaoke_model=str(body.get("karaoke_model") or "gabox"),
                    cleanup_dir=cleanup_dir,
                )
                return self._send_json(HTTPStatus.OK, {"ok": True})
            except Exception as err:
                return self._send_json(HTTPStatus.CONFLICT, {"error": str(err)})

        if p == "/api/studio/rvc/convert":
            try:
                local_path = str(body.get("local_path") or "").strip()
                if local_path:
                    target_path = _resolve_local_file(local_path, AUDIO_EXTS)
                    cleanup_dir = None
                else:
                    upload_id = str(body.get("upload_id") or "").strip()
                    if not upload_id:
                        return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "请先上传目标歌曲"})
                    target_path = _resolve_upload(upload_id)
                    cleanup_dir = target_path.parent
                cover_id = MGR.start_convert(
                    model_id=str(body.get("model_id") or "").strip(),
                    target_path=target_path,
                    title=str(body.get("title") or "").strip() or target_path.stem,
                    pitch=str(body.get("pitch") if body.get("pitch") is not None else "auto"),
                    index_rate=float(body.get("index_rate") if body.get("index_rate") is not None else 0.65),
                    protect=float(body.get("protect") if body.get("protect") is not None else 0.33),
                    reverb=float(body.get("reverb") if body.get("reverb") is not None else 0.15),
                    vocal_gain_db=float(body.get("vocal_gain_db") or 0.0),
                    no_karaoke=bool(body.get("no_karaoke")),
                    no_dereverb=bool(body.get("no_dereverb")),
                    karaoke_model=str(body.get("karaoke_model") or "gabox"),
                    dereverb_model=str(body.get("dereverb_model") or "less_aggressive"),
                    cross_gender=str(body.get("cross_gender") or "off"),
                    smooth_f0=bool(body.get("smooth_f0")),
                    cleanup_dir=cleanup_dir,
                )
                return self._send_json(HTTPStatus.OK, {"ok": True, "cover_id": cover_id})
            except Exception as err:
                return self._send_json(HTTPStatus.CONFLICT, {"error": str(err)})

        m_remix = COVER_REMIX_RE.fullmatch(p)
        if m_remix:
            try:
                res = MGR.remix_cover(
                    m_remix[1],
                    vocal_gain_db=float(body.get("vocal_gain_db") or 0.0),
                    inst_gain_db=float(body.get("inst_gain_db") or 0.0),
                    reverb=float(body["reverb"]) if body.get("reverb") is not None else None,
                    presence_db=float(body.get("presence_db") or 0.0),
                    backing_gain_db=float(body.get("backing_gain_db") or 0.0),
                    lowcut_hz=float(body.get("lowcut_hz") or 0.0),
                    comp=float(body.get("comp") or 0.0),
                    delay=float(body.get("delay") or 0.0),
                    deesser=float(body.get("deesser") or 0.0),
                    gate=float(body.get("gate") or 0.0),
                    mud_db=float(body.get("mud_db") or 0.0),
                    ducking=float(body.get("ducking") or 0.0),
                )
                return self._send_json(HTTPStatus.OK, res)
            except FileNotFoundError as err:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": str(err)})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        m_lyr = COVER_LYRICS_RE.fullmatch(p)
        if m_lyr:
            try:
                fia_val = str(body["fia"]) if "fia" in body and body["fia"] is not None else None
                MGR.save_cover_lyrics(m_lyr[1], str(body.get("lyrics") or ""), fia=fia_val)
                return self._send_json(HTTPStatus.OK, {"ok": True})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        m_align = COVER_LYRICS_ALIGN_RE.fullmatch(p)
        if m_align:
            try:
                job = MGR.start_align_cover_lyrics(m_align[1], str(body.get("lyrics") or ""))
                return self._send_json(HTTPStatus.ACCEPTED, {"ok": True, "align_job": job})
            except FileNotFoundError as err:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": str(err)})
            except ValueError as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
            except RuntimeError as err:
                return self._send_json(HTTPStatus.CONFLICT, {"error": str(err)})

        m_ren = COVER_RENAME_RE.fullmatch(p)
        if m_ren:
            try:
                return self._send_json(HTTPStatus.OK, MGR.rename_cover(m_ren[1], str(body.get("title") or "")))
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        m_like = COVER_LIKE_RE.fullmatch(p)
        if m_like:
            try:
                return self._send_json(HTTPStatus.OK, MGR.set_cover_liked(m_like[1], bool(body.get("liked"))))
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        if p == "/api/studio/save-download":
            return self._handle_save_download(body)

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not Found"})

    def _handle_save_download(self, body: dict[str, Any]) -> None:
        cover_id = str(body.get("cover_id") or "").strip()
        kind = str(body.get("kind") or "audio").strip()
        fmt = str(body.get("format") or "wav").strip().lower()
        if fmt not in EXPORT_AUDIO_TYPES:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"不支持的导出格式：{fmt}"})
        if kind not in ("audio", "vocals", "vocals_dry", "instrumental", "backing"):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的音轨类型"})
        wav = MGR.get_cover_audio_path(cover_id, kind)
        if wav is None:
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "翻唱音频不存在"})
        try:
            src = _ensure_exported_audio(wav, fmt)
        except FileNotFoundError as err:
            return self._send_json(HTTPStatus.NOT_IMPLEMENTED, {"error": str(err)})
        except Exception as err:
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"{fmt.upper()} 转码失败：{err}"})
        suggested = _safe_filename(str(body.get("filename") or "")) if body.get("filename") else _cover_download_name(cover_id, kind, fmt)
        stem = Path(suggested).stem or cover_id
        downloads_dir = Path.home() / "Downloads"
        downloads_dir.mkdir(parents=True, exist_ok=True)
        dest = downloads_dir / f"{stem}.{fmt}"
        idx = 1
        while dest.exists():
            dest = downloads_dir / f"{stem} ({idx}).{fmt}"
            idx += 1
        tmp = downloads_dir / f".{dest.name}.{os.getpid()}.part"
        try:
            shutil.copyfile(src, tmp)
            os.replace(tmp, dest)
            return self._send_json(HTTPStatus.OK, {"ok": True, "filename": dest.name, "path": str(dest)})
        except Exception as err:
            tmp.unlink(missing_ok=True)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"保存失败：{err}"})

    def _handle_upload(self) -> None:
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的 Content-Length"})
        if length <= 0 or length > MAX_UPLOAD_BYTES:
            return self._send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "文件为空或超过 512 MB 限制"})
        safe_name = _safe_filename(self.headers.get("X-Filename", ""))
        upload_id = f"up_{uuid.uuid4().hex[:10]}"
        udir = MGR.uploads_dir / upload_id
        udir.mkdir(parents=True, exist_ok=True)
        dest = udir / safe_name
        tmp = dest.with_name(dest.name + ".part")
        try:
            remaining = length
            with tmp.open("wb") as fh:
                while remaining > 0:
                    chunk = self.rfile.read(min(131072, remaining))
                    if not chunk:
                        raise IOError("上传连接中断")
                    fh.write(chunk)
                    remaining -= len(chunk)
            os.replace(tmp, dest)
            return self._send_json(HTTPStatus.OK, {"ok": True, "upload_id": upload_id, "filename": safe_name, "size": length})
        except Exception as err:
            shutil.rmtree(udir, ignore_errors=True)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"上传失败：{err}"})

    def _handle_record_enhance(self, query: str) -> None:
        qs = urllib.parse.parse_qs(query)
        mode = (qs.get("mode") or [""])[0].strip()
        if mode not in voice_enhance.VALID_MODES:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"不支持的润色模式：{mode}"})
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的 Content-Length"})
        if length <= 0 or length > voice_enhance.MAX_ENHANCE_BYTES:
            return self._send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "录音为空或超过 128 MB 限制"})
        raw_fname = urllib.parse.unquote(self.headers.get("X-Filename") or "").strip()
        fname = _safe_filename(raw_fname) if raw_fname else ""
        chunks: list[bytes] = []
        remaining = length
        try:
            while remaining > 0:
                chunk = self.rfile.read(min(131072, remaining))
                if not chunk:
                    raise IOError("上传连接中断")
                chunks.append(chunk)
                remaining -= len(chunk)
            enhanced = voice_enhance.enhance_recording(b"".join(chunks), mode, MGR.models_root, filename=fname)
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(enhanced)))
            self.end_headers()
            self.wfile.write(enhanced)
        except Exception as err:
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"润色失败：{err}"})

    def _handle_lyric_proxy(self, method: str, query: str) -> None:
        qs = urllib.parse.parse_qs(query)
        target_url = (qs.get("url") or [""])[0].strip()
        if not target_url:
            self.send_response(HTTPStatus.FORBIDDEN)
            self.send_header("X-Folia-Relay", "refused")
            self.end_headers()
            self.wfile.write(b"Refused by local lyric proxy")
            return
        u = urllib.parse.urlsplit(target_url)
        origin = f"{u.scheme}://{u.netloc}".lower()
        rule = _LYRIC_PROXY_RULES.get((origin, u.path))
        if not rule or method not in rule["methods"]:
            self.send_response(HTTPStatus.FORBIDDEN)
            self.send_header("X-Folia-Relay", "refused")
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"Refused by local lyric proxy")
            return

        req_body: bytes | None = None
        if method == "POST":
            try:
                length = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                length = 0
            if length > 65536:
                self.send_response(HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
                self.send_header("X-Folia-Relay", "refused")
                self.end_headers()
                self.wfile.write(b"Request too large")
                return
            req_body = self.rfile.read(max(0, length))

        fwd_headers = dict(rule["headers"])
        for h_key in rule.get("pass", ()):
            for raw_k, raw_v in self.headers.items():
                if raw_k.lower() == h_key:
                    fwd_headers[raw_k] = raw_v

        req = urllib.request.Request(target_url, data=req_body, headers=fwd_headers, method=method)
        opener = urllib.request.build_opener(_NoRedirectHandler())
        try:
            with opener.open(req, timeout=6) as resp:
                status = resp.status
                ctype = resp.headers.get("Content-Type") or "text/plain; charset=utf-8"
                data = resp.read(2 * 1024 * 1024)
        except urllib.error.HTTPError as err:
            status = err.code
            ctype = err.headers.get("Content-Type") if err.headers else "text/plain; charset=utf-8"
            data = err.read(2 * 1024 * 1024)
        except Exception as err:
            msg = str(err).encode("utf-8", errors="replace")[:200]
            self.send_response(HTTPStatus.BAD_GATEWAY)
            self.send_header("X-Folia-Relay", "failed")
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return

        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_DELETE(self) -> None:
        if not self._is_authorized():
            return self._send_json(HTTPStatus.FORBIDDEN, {"error": "会话鉴权失败，请通过启动器或带令牌的本地地址访问。"})
        p = urllib.parse.urlsplit(self.path).path
        m = MODEL_DEL_RE.fullmatch(p)
        if m:
            try:
                ok = MGR.delete_model(m[1])
                return self._send_json(HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND, {"ok": ok})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
        m = COVER_DEL_RE.fullmatch(p)
        if m:
            try:
                ok = MGR.delete_cover(m[1])
                return self._send_json(HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND, {"ok": ok})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not Found"})


def _open_window(url: str) -> None:
    if os.name == "nt":
        edge_candidates = [
            Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe",
            Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe",
        ]
        for exe in edge_candidates:
            if exe.is_file():
                try:
                    subprocess.Popen([str(exe), f"--app={url}", "--window-size=1380,860"])
                    return
                except Exception:
                    break
    webbrowser.open(url)


DEFAULT_PORT = 18765


def _create_server(port: int | None) -> ThreadingHTTPServer:
    if port is not None:
        return ThreadingHTTPServer(("127.0.0.1", port), Handler)
    try:
        return ThreadingHTTPServer(("127.0.0.1", DEFAULT_PORT), Handler)
    except OSError:
        return ThreadingHTTPServer(("127.0.0.1", 0), Handler)


def main() -> int:
    global AUTH_ENABLED
    ap = argparse.ArgumentParser(description="YoYo 独立人声训练与翻唱工作台")
    ap.add_argument("--port", type=int, default=None, help=f"监听端口（默认 {DEFAULT_PORT}，被占用时自动分配空闲端口；传 0 强制随机）")
    ap.add_argument("--no-browser", action="store_true", help="仅启动服务，不自动打开窗口")
    ap.add_argument("--no-auth", action="store_true", help="关闭本地会话令牌校验（仅调试用）")
    args = ap.parse_args()
    AUTH_ENABLED = not args.no_auth

    srv = _create_server(args.port)
    port = srv.server_address[1]
    base_url = f"http://127.0.0.1:{port}"
    url = f"{base_url}/?token={SESSION_TOKEN}" if AUTH_ENABLED else base_url
    print(json.dumps({"event": "ready", "port": port, "url": url}, ensure_ascii=False), flush=True)
    print(f"YoYo 人声训练与翻唱工作台已启动：{url}", flush=True)
    print(f"模型目录：{MGR.voice_models_dir}", flush=True)
    print(f"翻唱目录：{MGR.voice_covers_dir}", flush=True)
    print("按 Ctrl+C 或关闭本窗口可退出。", flush=True)

    if not args.no_browser:
        _open_window(url)

    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
