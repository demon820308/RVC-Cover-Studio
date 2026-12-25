// Same-origin bridge connecting YoYo RVC Studio's shared mainAudio/library/LRC to Folia's renderer iframe.
import { $, _tr, api, getCoverUrl, mainAudio, state } from "./state.js";
import { ensureWaveAnalyser, getAudioEnergy, loadLyrics, setAudioEqualizer, stepCover } from "./player-lyrics.js";
import { renderDetailDrawer, selectCover } from "./detail-mixer.js";
import { getFilteredCovers, renderCovers, toggleLike } from "./main.js";

const LOOP_KEY = "yoyo_imm_loop";
const LOOP_MODES = ["all", "one", "shuffle"];
const subscribers = new Set();
let hideTimer = 0;
let frameLoaded = false;
let lastMediaMetaKey = "";

function syncMediaSession() {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const ms = navigator.mediaSession;
  const c = state.covers.find((x) => x.id === state.selectedCoverId) || null;
  if (c) {
    const title = c.title || "";
    const artist = c.model_name || "";
    const rawCover = getCoverUrl(c) || "";
    let coverUrl = "";
    if (rawCover) {
      try { coverUrl = new URL(rawCover, window.location.origin).href; } catch { coverUrl = rawCover; }
    }
    const metaKey = `${c.id}|${title}|${artist}|${coverUrl}`;
    if (metaKey !== lastMediaMetaKey && typeof MediaMetadata !== "undefined") {
      lastMediaMetaKey = metaKey;
      try {
        ms.metadata = new MediaMetadata({
          title,
          artist,
          album: "YoYo RVC Cover",
          artwork: coverUrl ? [{ src: coverUrl, sizes: "512x512" }] : [],
        });
      } catch {}
    }
  } else if (lastMediaMetaKey !== "") {
    lastMediaMetaKey = "";
    try { ms.metadata = null; } catch {}
  }
  try {
    ms.playbackState = mainAudio.paused || mainAudio.ended ? "paused" : "playing";
  } catch {}
  if (typeof ms.setPositionState === "function" && Number.isFinite(mainAudio.duration) && mainAudio.duration > 0) {
    try {
      ms.setPositionState({
        duration: mainAudio.duration,
        playbackRate: mainAudio.playbackRate || 1,
        position: Math.min(Math.max(0, mainAudio.currentTime || 0), mainAudio.duration),
      });
    } catch {}
  }
}

function getLang() {
  try {
    return localStorage.getItem("yoyo_locale") || document.documentElement.lang || "zh-CN";
  } catch {
    return "zh-CN";
  }
}

function buildSnapshot() {
  const c = state.covers.find((x) => x.id === state.selectedCoverId) || null;
  const covers = getFilteredCovers();
  const stems = c
    ? [
        { id: "mix", label: _tr("player.stemMix") },
        ...(c.has_vocals ? [{ id: "vocals", label: _tr("player.stemVocals") }] : []),
        ...(c.has_inst ? [{ id: "inst", label: _tr("player.stemInst") }] : []),
      ]
    : [];

  return {
    open: Boolean(state.immersiveOpen),
    lang: getLang(),
    trackId: c ? c.id : "",
    title: c ? c.title : _tr("immersive.emptyTitle"),
    artist: c ? (c.model_name || "") : _tr("immersive.emptySub"),
    coverUrl: c ? getCoverUrl(c) : "/covers/studio.webp",
    liked: Boolean(c?.liked),
    paused: mainAudio.paused || mainAudio.ended,
    duration: Number.isFinite(mainAudio.duration) && mainAudio.duration > 0
      ? mainAudio.duration
      : Number(c?.duration_seconds || 0),
    currentTime: Number(mainAudio.currentTime || 0),
    volume: Number(mainAudio.volume ?? 1),
    muted: mainAudio.volume <= 0 || mainAudio.muted,
    loopMode: LOOP_MODES.includes(state.immersiveLoop) ? state.immersiveLoop : "all",
    stemMode: state.activeStem || "mix",
    stems,
    lyrics: Array.isArray(state.parsedLyrics) ? state.parsedLyrics : [],
    rawLyrics: c ? (state.lyricsCache[c.id] || "") : "",
    fiaLyrics: c ? (state.fiaCache[c.id] || "") : "",
    aligning: Boolean(state.alignJob?.active && c && state.alignJob.cover_id === c.id),
    alignBusyOther: Boolean(state.alignJob?.active && (!c || state.alignJob.cover_id !== c.id)),
    playlist: covers.map((item) => ({
      id: item.id,
      title: item.title,
      artist: item.model_name || "",
      coverUrl: getCoverUrl(item),
      liked: Boolean(item.liked),
    })),
  };
}

function notifySubscribers() {
  syncMediaSession();
  if (!subscribers.size) return;
  const snap = buildSnapshot();
  subscribers.forEach((cb) => {
    try { cb(snap); } catch {}
  });
}

function installBridge() {
  window.__YOYO_IMMERSIVE_BRIDGE__ = {
    getSnapshot: buildSnapshot,
    getFrame() {
      const energy = getAudioEnergy();
      return {
        currentTime: Number(mainAudio.currentTime || 0),
        paused: mainAudio.paused || mainAudio.ended,
        power: energy.power,
        bass: energy.bass,
        lowMid: energy.lowMid,
        mid: energy.mid,
        vocal: energy.vocal,
        treble: energy.treble,
        spectrum: energy.spectrum,
      };
    },
    subscribe(cb) {
      if (typeof cb !== "function") return () => {};
      subscribers.add(cb);
      return () => subscribers.delete(cb);
    },
    close: closeImmersive,
    togglePlay() {
      $("btn-play")?.click();
      notifySubscribers();
    },
    prev() {
      stepCover(-1);
    },
    next() {
      stepCover(1);
    },
    seek(sec) {
      const d = mainAudio.duration || 0;
      const target = Math.max(0, Number(sec) || 0);
      mainAudio.currentTime = d > 0 ? Math.min(d, target) : target;
      notifySubscribers();
    },
    setVolume(v) {
      const vol = Math.max(0, Math.min(1, Number(v) || 0));
      mainAudio.muted = false;
      mainAudio.volume = vol;
      if (vol > 0) state.lastVol = vol;
      const slider = $("player-vol");
      if (slider) slider.value = String(vol);
      try { localStorage.setItem("yoyo_player_vol", String(vol)); } catch {}
      notifySubscribers();
    },
    toggleMute() {
      $("btn-mute")?.click();
      notifySubscribers();
    },
    cycleLoop() {
      const idx = LOOP_MODES.indexOf(state.immersiveLoop);
      state.immersiveLoop = LOOP_MODES[(idx + 1) % LOOP_MODES.length];
      try { localStorage.setItem(LOOP_KEY, state.immersiveLoop); } catch {}
      notifySubscribers();
    },
    setStem(id) {
      const btn = document.querySelector(`#stem-switch [data-stem="${id}"]`);
      if (btn && !btn.disabled) btn.click();
    },
    toggleLike() {
      if (state.selectedCoverId) void toggleLike(state.selectedCoverId);
    },
    selectTrack(id) {
      if (id) selectCover(id, true);
    },
    setEqualizer(enabled, gains) {
      setAudioEqualizer(enabled, gains);
    },
    shuffle() {
      const list = getFilteredCovers();
      if (!list.length) return;
      const others = list.length > 1 ? list.filter((x) => x.id !== state.selectedCoverId) : list;
      const pick = others[Math.floor(Math.random() * others.length)];
      if (pick) selectCover(pick.id, true);
    },
    async saveLyrics(lrcText, fiaText) {
      const trackId = state.selectedCoverId;
      if (!trackId) return false;
      const lrc = String(lrcText || "");
      const fia = String(fiaText || "");
      await api(`/api/studio/rvc/covers/${encodeURIComponent(trackId)}/lyrics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lyrics: lrc, fia }),
      });
      state.lyricsCache[trackId] = lrc;
      state.fiaCache[trackId] = fia;
      const c = state.covers.find((x) => x.id === trackId);
      if (c) c.has_lyrics = Boolean(lrc.trim() || fia.trim());
      await loadLyrics(trackId);
      renderCovers();
      renderDetailDrawer();
      notifySubscribers();
      return true;
    },
    async alignLyrics() {
      const id = state.selectedCoverId;
      if (!id) return { ok: false, error: "no_track" };
      if (state.alignJob?.active && state.alignJob.cover_id === id) {
        await api("/api/studio/rvc/lyrics/align/cancel", { method: "POST" });
        notifySubscribers();
        return { ok: true, status: "cancelled" };
      }
      const text = (state.lyricsCache[id] || "").trim();
      if (!text) return { ok: false, error: "empty" };
      try {
        const res = await api(`/api/studio/rvc/covers/${encodeURIComponent(id)}/lyrics/align`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lyrics: text }),
        });
        state.alignJob = res.align_job || { active: true, cover_id: id, device_mode: "auto", stage: "aligning" };
        state.lastAlignActive = true;
        renderDetailDrawer();
        notifySubscribers();
        return { ok: true, status: "started", device_mode: state.alignJob.device_mode };
      } catch (err) {
        return { ok: false, error: err?.message || "failed" };
      }
    },
  };
}

export function syncImmersiveUI() {
  notifySubscribers();
}

export function syncImmersiveLyrics() {
  // Handled at 60fps inside Folia iframe via bridge.getFrame().
}

export function handleImmersiveEnded() {
  if (!state.immersiveOpen) return false;
  if (state.immersiveLoop === "one") {
    mainAudio.currentTime = 0;
    mainAudio.play().catch(() => {});
    return true;
  }
  const list = getFilteredCovers();
  if (!list.length) return false;
  if (state.immersiveLoop === "shuffle" && list.length > 1) {
    const others = list.filter((x) => x.id !== state.selectedCoverId);
    const pick = others[Math.floor(Math.random() * others.length)];
    if (pick) selectCover(pick.id, true);
    return true;
  }
  stepCover(1);
  return true;
}

export function openImmersive() {
  const view = $("immersive-view");
  if (!view) return;
  clearTimeout(hideTimer);
  ensureWaveAnalyser();
  installBridge();

  const frame = $("imm-frame");
  if (frame && !frameLoaded) {
    frameLoaded = true;
    frame.addEventListener("load", () => {
      if (state.immersiveOpen) frame.contentWindow?.focus();
    }, { once: true });
    frame.src = "/immersive/index.html";
  }

  state.immersiveOpen = true;
  view.hidden = false;
  view.setAttribute("aria-hidden", "false");
  document.body.classList.add("immersive-open");
  $("btn-immersive-open")?.classList.add("active");
  $("bar-immersive")?.classList.add("active");

  requestAnimationFrame(() => {
    view.classList.add("open");
    frame?.contentWindow?.focus();
  });
  if (!state.selectedCoverId) {
    const list = getFilteredCovers();
    if (list.length > 0) {
      void selectCover(list[0].id, false);
    }
  }
  notifySubscribers();
}

export function closeImmersive() {
  const view = $("immersive-view");
  if (!view || !state.immersiveOpen) return;
  state.immersiveOpen = false;
  view.classList.remove("open");
  view.setAttribute("aria-hidden", "true");
  document.body.classList.remove("immersive-open");
  $("btn-immersive-open")?.classList.remove("active");
  $("bar-immersive")?.classList.remove("active");
  notifySubscribers();
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (!state.immersiveOpen) view.hidden = true;
  }, 320);
}

export function toggleImmersive() {
  if (state.immersiveOpen) closeImmersive();
  else openImmersive();
}

export function initImmersivePlayer() {
  try {
    const savedLoop = localStorage.getItem(LOOP_KEY);
    if (savedLoop && LOOP_MODES.includes(savedLoop)) state.immersiveLoop = savedLoop;
  } catch {}
  installBridge();
  ["play", "pause", "volumechange", "durationchange", "seeked"].forEach((ev) => {
    mainAudio.addEventListener(ev, notifySubscribers);
  });
  if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
    const ms = navigator.mediaSession;
    const bind = (action, handler) => {
      try { ms.setActionHandler(action, handler); } catch {}
    };
    bind("play", () => { mainAudio.play().catch(() => {}); });
    bind("pause", () => { mainAudio.pause(); });
    bind("previoustrack", () => { stepCover(-1); });
    bind("nexttrack", () => { stepCover(1); });
    bind("seekbackward", (details) => {
      const offset = details?.seekOffset || 5;
      mainAudio.currentTime = Math.max(0, (mainAudio.currentTime || 0) - offset);
    });
    bind("seekforward", (details) => {
      const offset = details?.seekOffset || 5;
      const dur = Number.isFinite(mainAudio.duration) ? mainAudio.duration : 0;
      const target = (mainAudio.currentTime || 0) + offset;
      mainAudio.currentTime = dur > 0 ? Math.min(dur, target) : target;
    });
    bind("seekto", (details) => {
      if (typeof details?.seekTime === "number") {
        mainAudio.currentTime = details.seekTime;
      }
    });
  }
}
