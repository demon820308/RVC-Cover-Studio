// Shared UI state, constants, formatting helpers, API client, and confirm modal.
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
export const _tr = (k, v) => (window.StudioI18n ? window.StudioI18n.t(k, v) : k);

export const STORE_KEY = "yoyo_rvc_cover_state_v2";
export const MIC_STORE_KEY = "yoyo_preferred_mic_id";
export const REC_SCRIPTS = [1, 2, 3, 4, 5];
export const REC_TARGET_SR = 48000;
export const PREF_IDS = [
  "train-sr", "train-base",
  "conv-model", "conv-pitch", "conv-pitch-custom",
  "conv-reverb", "conv-gain", "conv-index", "conv-protect", "conv-cross-gender", "conv-smooth-f0",
  "conv-no-karaoke", "conv-no-dereverb", "conv-karaoke-model", "conv-dereverb-model",
];
export const NOTE_NAMES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
export const CONV_PRESETS = {
  balanced: { index: 0.65, protect: 0.33, reverb: 0.15, gain: 0, noKaraoke: false, hintKey: "preset.balancedHint" },
  similar:  { index: 0.80, protect: 0.33, reverb: 0.15, gain: 0, noKaraoke: false, hintKey: "preset.similarHint" },
  airy:     { index: 0.55, protect: 0.42, reverb: 0.25, gain: 0.5, noKaraoke: false, hintKey: "preset.airyHint" },
  dry:      { index: 0.65, protect: 0.33, reverb: 0, gain: 0, noKaraoke: false, hintKey: "preset.dryHint" },
};
export const DEFAULT_COVERS = ["/covers/pop.webp","/covers/ballad.webp","/covers/studio.webp","/covers/vinyl.webp","/covers/acoustic.webp","/covers/ambient.webp"];
export const MIX_DEFAULTS = { voc: "0", inst: "0", back: "0", rev: "0.15", pres: "0", lc: "0", comp: "0", dly: "0", deess: "0", gate: "0", mud: "0", duck: "0" };

export const PLAY_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11-6.86a1 1 0 0 0 0-1.7l-11-6.86a1 1 0 0 0-1.52.85Z"/></svg>`;
export const PAUSE_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>`;
export const LIKE_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M2 20h3a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H2v10Zm20-9.5a2 2 0 0 0-2-2h-5.31l.85-4.08.03-.32c0-.41-.17-.79-.44-1.06L14.17 2 7.59 8.59C7.22 8.95 7 9.45 7 10v9a2 2 0 0 0 2 2h8.18a2 2 0 0 0 1.85-1.24l2.8-6.71c.11-.27.17-.56.17-.86v-1.69Z"/></svg>`;
export const DOWNLOAD_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v12"/><path d="m7 11 5 5 5-5"/><path d="M4 20h16"/></svg>`;
export const MORE_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>`;
export const CLOSE_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`;
export const EXPAND_SVG = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>`;

export const mainAudio = new Audio();
mainAudio.preload = "auto";

export const state = {
  models: [],
  covers: [],
  trainFiles: [],
  convFile: null,
  lastActive: false,
  songRange: null,
  suggestedPitch: null,
  savedModelId: "",
  activeTab: "convert",
  activePreset: "balanced",
  viewMode: "list",
  heroMode: "cover",
  selectedCoverId: "",
  activeStem: "mix",
  playing: false,
  searchQ: "",
  detailOpen: false,
  immersiveOpen: false,
  immersiveLoop: "all",
  immersivePlaylistOpen: false,
  immersivePlaylistLiked: false,
  immersiveViz: "classic",
  immersiveBg: "common",
  immersiveStyleOpen: false,
  filterModelId: "",
  sortMode: "newest",
  likedOnly: false,
  lyricsExpanded: false,
  lyricBoxHeight: 0,
  lastVol: 1,
  restoringPrefs: false,
  envReady: false,
  srReady: true,
  busy: false,
  venvReady: false,
  weightsReady: false,
  activeMixer: null,
  wavePeaks: [],
  waveCache: {},
  lyricsCache: {},
  fiaCache: {},
  parsedLyrics: [],
  activeLyricIdx: -1,
  ctxCoverId: "",
  logTimer: null,
  toastTimer: null,
  jobTimer: { active: false, elapsed: 0, eta: null, etaScope: "", syncedAt: 0 },
  alignJob: { active: false, cover_id: "", device_mode: "", stage: "", message: "", error: "" },
  lastAlignActive: false,
  settingsMicTesting: false,
  mergeBusy: false,
  trainFileSeq: 1,
  trainEnhanceBusy: false,
  trainPlayingId: null,
};

export const recState = {
  seg: 0,
  takes: [[], [], [], [], []],
  recording: false,
  testing: false,
  stream: null,
  ctx: null,
  srcNode: null,
  procNode: null,
  gainNode: null,
  analyser: null,
  chunks: [],
  totalSamples: 0,
  srcSampleRate: 48000,
  startedAt: 0,
  timerId: null,
  meterRaf: 0,
  clipUntil: 0,
  previewAudio: new Audio(),
  playingTakeId: null,
  nextTakeSeq: 1,
  enhanceMode: "studio_eq",
  enhanceStatus: null,
  enhancingAll: false,
};

export function showToast(msg, kind = "") {
  const el = $("toast");
  el.textContent = msg;
  el.className = "toast" + (kind ? " " + kind : "");
  el.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => { el.hidden = true; }, 3800);
}

export async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const EXPORT_FORMATS = ["mp3", "flac", "wav", "ogg", "m4a", "opus"];

export async function downloadCoverAudio(cover, kind = "audio", fmt = "wav") {
  if (!cover) return;
  const f = EXPORT_FORMATS.includes(fmt) ? fmt : "wav";
  const base = String(cover.title || cover.id || "cover").replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_").trim() || "cover";
  const safeName = `${kind === "audio" ? base : `${base}-${kind}`}.${f}`;
  const url = `${cover.audio_url}?download=1&format=${encodeURIComponent(f)}`;

  if (typeof window.showSaveFilePicker === "function") {
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: safeName });
      showToast(_tr("toast.dlSaving"), "");
      const writable = await handle.createWritable();
      try {
        const res = await fetch(url);
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || `HTTP ${res.status}`);
        }
        if (res.body && writable.write) {
          await res.body.pipeTo(writable);
        } else {
          await writable.write(await res.blob());
          await writable.close();
        }
      } catch (err) {
        await writable.abort().catch(() => {});
        throw err;
      }
      showToast(_tr("toast.dlSaved", { name: handle.name || safeName }), "ok");
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
      // Tauri WebView2 may block showSaveFilePicker; fall through to backend save.
    }
  }

  showToast(_tr("toast.dlSavingFolder"), "");
  try {
    const data = await api("/api/studio/save-download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cover_id: cover.id, kind, format: f, filename: safeName }),
    });
    showToast(_tr("toast.dlSavedFolder", { name: data.filename || safeName }), "ok");
  } catch (err) {
    showToast(_tr("toast.dlFailed", { msg: err?.message || String(err) }), "err");
  }
}

export async function uploadFile(file) {
  const res = await fetch("/api/studio/rvc/upload", {
    method: "POST",
    headers: { "X-Filename": encodeURIComponent(file.name), "Content-Type": "application/octet-stream" },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || _tr("toast.uploadFailed", { status: res.status }));
  return data.upload_id;
}

export const fmtSec = (sec) => {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(n / 60), s = n % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
};

export const fmtClock = (sec) => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
};

export const fmtMMSS = (sec) => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

export const fmtBytes = (n) => {
  const bytes = Number(n) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

export const fmtDb = (v) => { const n = Number(v) || 0; return `${n > 0 ? "+" : ""}${n.toFixed(1)} dB`; };
export const hzToMidi = (hz) => { const f = Number(hz) || 0; return f < 30 ? 0 : Math.round(69 + 12 * Math.log2(f / 440)); };
export const midiToNote = (m) => (m > 0 ? `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}` : "");
export const midiTier = (m) => (!m ? "" : m <= 50 ? _tr("tier.low") : m <= 58 ? _tr("tier.midLow") : m <= 62 ? _tr("tier.midHigh") : _tr("tier.high"));
export const fmtShortPitch = (p50) => { const m = hzToMidi(p50); return m ? `${midiTier(m)} (${midiToNote(m)})` : ""; };
export const fmtRange = (p05, p50, p95, tierFirst = false) => {
  const m05 = hzToMidi(p05), m50 = hzToMidi(p50), m95 = hzToMidi(p95);
  const n05 = midiToNote(m05), n50 = midiToNote(m50), n95 = midiToNote(m95), tier = midiTier(m50);
  if (n05 && n95 && n50) return tierFirst ? `${tier} ${n05}–${n95}（${n50}）` : `${n05}–${n95}（${tier} ${n50}）`;
  if (n50) return `${tier} ${n50}`;
  return "";
};

export const coverDay = (ts) => {
  const d = new Date((Number(ts) || 0) * 1000);
  const now = new Date();
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return _tr("lib.dayToday");
  const y = new Date(now.getTime() - 86400000);
  if (sameDay(d, y)) return _tr("lib.dayYesterday");
  return _tr("lib.dayFmt", { m: d.getMonth() + 1, d: d.getDate() });
};

export const getCoverUrl = (c) => c?.cover_url ? `${c.cover_url}?v=${c._cv || 0}` : DEFAULT_COVERS[0];
export const loadLyricCal = (id) => { try { return Number(localStorage.getItem(`yoyo_lrc_cal_${id}`) || 0); } catch { return 0; } };
export const saveLyricCal = (id, v) => { try { localStorage.setItem(`yoyo_lrc_cal_${id}`, String(v)); } catch {} };

let confirmResolver = null, confirmRequireText = "";
export function closeConfirm(ok) {
  $("modal-confirm").hidden = true;
  const r = confirmResolver;
  confirmResolver = null;
  confirmRequireText = "";
  if (r) r(Boolean(ok));
}
export function askConfirm({ title = _tr("modal.confirmTitle"), message = "", okText = _tr("btn.confirm"), requireText = "" } = {}) {
  if (confirmResolver) closeConfirm(false);
  confirmRequireText = requireText;
  $("confirm-title").textContent = title;
  $("confirm-msg").textContent = message;
  const okBtn = $("btn-confirm-ok");
  okBtn.textContent = okText;
  const wrap = $("confirm-input-wrap"), inp = $("confirm-input");
  if (requireText) {
    wrap.hidden = false;
    inp.value = "";
    inp.placeholder = _tr("modal.confirmPlaceholder", { text: requireText });
    okBtn.disabled = true;
  } else {
    wrap.hidden = true;
    okBtn.disabled = false;
  }
  $("modal-confirm").hidden = false;
  setTimeout(() => (requireText ? inp : okBtn).focus(), 0);
  return new Promise((resolve) => { confirmResolver = resolve; });
}
export function isConfirmRequireMatched() {
  if (!confirmRequireText) return true;
  return $("confirm-input").value.trim().toLowerCase() === confirmRequireText.toLowerCase();
}
export function hasConfirmRequireText() {
  return Boolean(confirmRequireText);
}
