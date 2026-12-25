// Persistent bottom player, waveform canvas, ambient glow, and LRC lyrics parsing/sync.
import {
  $, _tr, api, fmtSec, getCoverUrl, loadLyricCal,
  mainAudio, state, PLAY_SVG, PAUSE_SVG, showToast,
} from "./state.js";
import { selectCover, renderDetailDrawer, stopActiveMixer } from "./detail-mixer.js";
import { getFilteredCovers, renderCovers, setDetailOpen } from "./main.js";
import { syncImmersiveUI, syncImmersiveLyrics, handleImmersiveEnded } from "./immersive-player.js";

let waveRafId = 0, waveAudioCtx = null, waveAnalyser = null, waveFreqData = null;
const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
let eqFilters = [], eqEnabled = false, eqGains = new Array(10).fill(0);

export function setAudioEqualizer(enabled, gains) {
  eqEnabled = Boolean(enabled);
  if (Array.isArray(gains) && gains.length === 10) {
    eqGains = gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
  }
  if (eqFilters.length === 10 && waveAudioCtx) {
    const t = waveAudioCtx.currentTime;
    eqFilters.forEach((f, i) => {
      const target = eqEnabled ? eqGains[i] : 0;
      f.gain.setTargetAtTime(target, t, 0.015);
    });
  }
}

export function getAudioEnergy() {
  if (mainAudio.paused || mainAudio.ended || !waveAnalyser || !waveFreqData) {
    return { power: 0, bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0, active: false, spectrum: null };
  }
  waveAnalyser.getByteFrequencyData(waveFreqData);
  const avg = (start, end) => {
    let sum = 0;
    const hi = Math.min(end, waveFreqData.length);
    for (let k = start; k < hi; k++) sum += waveFreqData[k];
    const count = Math.max(1, hi - start);
    return sum / (count * 255);
  };
  const bass = avg(0, 4);
  const lowMid = avg(4, 11);
  const mid = avg(11, 29);
  const vocal = avg(29, 65);
  const treble = avg(65, 128);
  const power = Math.min(1, bass * 0.4 + lowMid * 0.25 + mid * 0.2 + vocal * 0.1 + treble * 0.05);
  return {
    power,
    bass,
    lowMid,
    mid,
    vocal,
    treble,
    active: (bass + mid + vocal) > 0.008,
    spectrum: waveFreqData,
  };
}

export function getPlayRatio() {
  const d = mainAudio.duration || 0;
  return d > 0 ? Math.max(0, Math.min(1, (mainAudio.currentTime || 0) / d)) : 0;
}

export function ensureWaveAnalyser() {
  if (waveAnalyser) {
    if (waveAudioCtx?.state === "suspended") waveAudioCtx.resume().catch(() => {});
    return waveAnalyser;
  }
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    waveAudioCtx = new AudioCtx();
    waveAnalyser = waveAudioCtx.createAnalyser();
    waveAnalyser.fftSize = 256;
    waveAnalyser.minDecibels = -75;
    waveAnalyser.maxDecibels = -12;
    waveAnalyser.smoothingTimeConstant = 0.52;
    const src = waveAudioCtx.createMediaElementSource(mainAudio);
    eqFilters = EQ_FREQS.map((freq, idx) => {
      const f = waveAudioCtx.createBiquadFilter();
      f.type = idx === 0 ? "lowshelf" : idx === 9 ? "highshelf" : "peaking";
      f.frequency.value = freq;
      if (idx > 0 && idx < 9) f.Q.value = 1.4;
      f.gain.value = eqEnabled ? eqGains[idx] : 0;
      return f;
    });
    let node = src;
    eqFilters.forEach((f) => { node.connect(f); node = f; });
    node.connect(waveAnalyser);
    waveAnalyser.connect(waveAudioCtx.destination);
    waveFreqData = new Uint8Array(waveAnalyser.frequencyBinCount);
    if (waveAudioCtx.state === "suspended") waveAudioCtx.resume().catch(() => {});
  } catch {
    waveAudioCtx = null; waveAnalyser = null; waveFreqData = null;
  }
  return waveAnalyser;
}

export function stopWaveAnim() {
  if (waveRafId) { cancelAnimationFrame(waveRafId); waveRafId = 0; }
}

export function startWaveAnim() {
  if (waveRafId) return;
  const tick = (now) => {
    if (mainAudio.paused || mainAudio.ended) {
      waveRafId = 0;
      drawWaveform(getPlayRatio(), now);
      return;
    }
    drawWaveform(getPlayRatio(), now);
    waveRafId = requestAnimationFrame(tick);
  };
  waveRafId = requestAnimationFrame(tick);
}

export function drawWaveform(progress = 0, now = performance.now()) {
  const cv = $("wave-canvas");
  if (!cv) return;
  const ctx = cv.getContext("2d");
  const w = cv.width, h = cv.height;
  ctx.clearRect(0, 0, w, h);
  const bars = state.wavePeaks.length ? state.wavePeaks : Array.from({ length: 100 }, (_, i) => 0.14 + 0.1 * Math.abs(Math.sin(i * 0.35)));
  const count = bars.length;
  const step = w / count;
  const bw = Math.max(1.8, step * 0.62);
  const active = !mainAudio.paused && !mainAudio.ended;
  let hasFreq = false, bassEnergy = 0, midEnergy = 0;
  if (active && waveAnalyser && waveFreqData) {
    waveAnalyser.getByteFrequencyData(waveFreqData);
    for (let k = 0; k < 8; k++) bassEnergy += waveFreqData[k];
    for (let k = 8; k < 36; k++) midEnergy += waveFreqData[k];
    bassEnergy /= 8 * 255;
    midEnergy /= 28 * 255;
    hasFreq = (bassEnergy + midEnergy) > 0.008;
  }
  const t = now * 0.008;
  const headIdx = progress * count;
  for (let i = 0; i < count; i++) {
    let v = bars[i];
    const ratio = i / count;
    const isPlayed = ratio <= progress;
    const dist = Math.abs(i - headIdx);
    let glow = 0;
    if (active) {
      let freq = 0, pulse = 0;
      if (hasFreq) {
        const norm = Math.abs(Math.sin((i / count) * Math.PI * 5));
        const bin = Math.min(52, Math.floor(norm * 40));
        freq = Math.pow(waveFreqData[bin] / 255, 0.85);
        pulse = Math.max(bassEnergy, midEnergy);
      } else {
        freq = 0.5 + 0.45 * Math.sin(t * 2.1 + i * 0.36);
        pulse = 0.5 + 0.35 * Math.sin(t * 1.4);
      }
      if (dist < 8) {
        glow = 1 - dist / 8;
        const drive = freq * 0.65 + pulse * 0.55;
        v = v * (0.42 + drive * 1.05) + glow * (0.08 + drive * 0.28);
      } else if (isPlayed) {
        const wave = 0.5 + 0.5 * Math.sin(t * 1.8 - i * 0.28);
        const mod = 0.48 + freq * 0.72 + pulse * 0.24 * wave;
        v = v * mod;
      } else {
        const wave = Math.sin(t * 1.1 - i * 0.18) * 0.08;
        v = v * (0.86 + pulse * 0.26) + wave * (0.3 + pulse);
      }
      v = Math.max(0.1, Math.min(1, v));
    }
    const bh = Math.max(3, v * (h - 2));
    const x = i * step + (step - bw) / 2;
    const y = (h - bh) / 2;
    if (active && dist < 2.2) ctx.fillStyle = "#dce3ff";
    else if (active && glow > 0.35 && isPlayed) ctx.fillStyle = "#b3c2ff";
    else ctx.fillStyle = isPlayed ? "#94a8ff" : "rgba(255,255,255,0.22)";
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(x, y, bw, bh, 2) : ctx.rect(x, y, bw, bh);
    ctx.fill();
  }
}

export async function loadWaveform(id) {
  if (state.waveCache[id]) { state.wavePeaks = state.waveCache[id]; return drawWaveform(getPlayRatio()); }
  try {
    const res = await api(`/api/studio/rvc/covers/${encodeURIComponent(id)}/waveform`);
    state.waveCache[id] = res.peaks || [];
    if (state.selectedCoverId === id) { state.wavePeaks = state.waveCache[id]; drawWaveform(getPlayRatio()); }
  } catch { state.wavePeaks = []; drawWaveform(getPlayRatio()); }
}

export function updatePlayerGlow(img) {
  if (!img || !img.naturalWidth) return;
  try {
    const cv = document.createElement("canvas"); cv.width = 16; cv.height = 16;
    const ctx = cv.getContext("2d"); ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let bestR = 41, bestG = 80, bestB = 255, bestScore = -1;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i+1], b = data[i+2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b), lum = (max + min) / 2;
      if (lum < 24 || lum > 235) continue;
      const score = (max - min) * (1 - Math.abs(lum - 128) / 140);
      if (score > bestScore) { bestScore = score; bestR = r; bestG = g; bestB = b; }
    }
    $("player-bar").style.setProperty("--player-glow", `rgba(${bestR}, ${bestG}, ${bestB}, 0.28)`);
  } catch {}
}

export function parseLyricsTimeline(raw, durSec, cal = 0) {
  const lines = String(raw || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return [];
  const re = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
  const out = [];
  let hasTs = false;
  for (const ln of lines) {
    const m = ln.match(re);
    if (m) {
      hasTs = true;
      const ms = m[3] ? Number(m[3].padEnd(3, "0")) / 1000 : 0;
      const t = Math.max(0, Number(m[1]) * 60 + Number(m[2]) + ms + cal);
      const text = m[4].trim();
      if (text) out.push({ t, text, isTag: /^\[.*\]$/.test(text) });
    } else {
      out.push({ t: null, text: ln, isTag: /^\[.*\]$/.test(ln) });
    }
  }
  const d = Math.max(10, Number(durSec) || 180);
  if (!hasTs) {
    return out.map((x, i) => ({ ...x, t: (i / out.length) * d }));
  }
  // Interpolate missing timestamps between anchors so mixed .lrc files don't drop lines.
  for (let i = 0; i < out.length; i++) {
    if (out[i].t !== null) continue;
    let j = i;
    while (j < out.length && out[j].t === null) j++;
    const prevT = i > 0 ? out[i - 1].t : 0;
    const nextT = j < out.length ? out[j].t : d;
    const step = Math.max(0, nextT - prevT) / (j - i + 1);
    for (let k = i; k < j; k++) out[k].t = prevT + step * (k - i + 1);
    i = j - 1;
  }
  return out.sort((a, b) => a.t - b.t);
}

export function syncLyricScroll(curTime) {
  if (state.heroMode !== "lyrics" || !state.parsedLyrics.length) return;
  let idx = -1;
  for (let i = 0; i < state.parsedLyrics.length; i++) {
    if (curTime >= state.parsedLyrics[i].t) idx = i;
    else break;
  }
  if (idx === state.activeLyricIdx) return;
  state.activeLyricIdx = idx;
  const box = $("lyrics-scroll");
  if (!box) return;
  box.querySelectorAll(".lyric-line").forEach((el, i) => el.classList.toggle("active", i === idx));
  const act = box.querySelector(".lyric-line.active");
  if (act) {
    const top = act.offsetTop - box.clientHeight / 2 + act.clientHeight / 2;
    box.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }
}

export async function loadLyrics(id) {
  if (!(id in state.lyricsCache)) {
    try {
      const res = await api(`/api/studio/rvc/covers/${encodeURIComponent(id)}/lyrics`);
      state.lyricsCache[id] = res.lyrics || "";
      state.fiaCache[id] = res.fia || "";
    } catch { state.lyricsCache[id] = ""; state.fiaCache[id] = ""; }
  }
  const c = state.covers.find((x) => x.id === id);
  state.parsedLyrics = parseLyricsTimeline(state.lyricsCache[id], c?.duration_seconds || 0, loadLyricCal(id));
  state.activeLyricIdx = -1;
  syncImmersiveUI(true);
}

export function getStemUrl(c, stem) {
  const q = c._av ? `?v=${c._av}` : "";
  if (stem === "vocals" && c.has_vocals) return `${c.vocals_url}${q}`;
  if (stem === "inst" && c.has_inst) return c.inst_url;
  return `${c.audio_url}${q}`;
}

export function syncPlayerUI(reloadSrc = false, autoplay = false) {
  const c = state.covers.find((x) => x.id === state.selectedCoverId);
  if (!c) {
    $("player-title").textContent = _tr("player.emptyTitle");
    $("player-title").title = "";
    $("player-sub").textContent = _tr("player.emptySub");
    drawWaveform(0);
    return;
  }
  $("player-cover").src = getCoverUrl(c);
  $("player-title").textContent = c.title;
  $("player-title").title = c.title;
  const stemLabel = _tr(state.activeStem === "mix" ? "player.stemMixFull" : state.activeStem === "vocals" ? "player.stemVocalsFull" : "player.stemInstFull");
  $("player-sub").textContent = `${c.model_name || ""} · ${stemLabel}`;
  $("player-dur").textContent = fmtSec(c.duration_seconds);
  document.querySelectorAll("#stem-switch button").forEach((b) => {
    b.classList.toggle("active", b.dataset.stem === state.activeStem);
    b.disabled = (b.dataset.stem === "vocals" && !c.has_vocals) || (b.dataset.stem === "inst" && !c.has_inst);
  });
  if (reloadSrc) {
    const prevT = mainAudio.currentTime || 0;
    const sameTrack = mainAudio.dataset.cid === c.id;
    mainAudio.src = getStemUrl(c, state.activeStem);
    mainAudio.dataset.cid = c.id;
    if (sameTrack && prevT > 0) {
      mainAudio.addEventListener("loadedmetadata", () => { mainAudio.currentTime = Math.min(prevT, mainAudio.duration || prevT); }, { once: true });
    }
    if (autoplay) {
      stopActiveMixer();
      mainAudio.play().then(() => {
        state.playing = true;
        $("btn-play").innerHTML = PAUSE_SVG;
        if (state.parsedLyrics.length && state.heroMode !== "lyrics") { state.heroMode = "lyrics"; renderDetailDrawer(); }
        renderCovers();
      }).catch(() => {});
    }
  }
  $("btn-play").innerHTML = state.playing ? PAUSE_SVG : PLAY_SVG;
  $("bar-detail").classList.toggle("active", state.detailOpen);
  syncImmersiveUI();
}

export function stepCover(dir) {
  const list = getFilteredCovers();
  if (!list.length) return;
  const i = list.findIndex((x) => x.id === state.selectedCoverId);
  const next = list[(i + dir + list.length) % list.length];
  if (next) selectCover(next.id, state.playing);
}

function savePlayerVol(v) {
  if (state.activeMixer?.masterGain) state.activeMixer.masterGain.gain.value = v;
  try { localStorage.setItem("yoyo_player_vol", String(v)); } catch {}
}

export function initPlayerLyrics() {
  $("wave-canvas").addEventListener("click", (e) => {
    const d = mainAudio.duration || 0;
    if (!d) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    mainAudio.currentTime = ratio * d;
    drawWaveform(ratio);
  });

  $("player-cover").onload = () => updatePlayerGlow($("player-cover"));

  $("btn-play").addEventListener("click", () => {
    if (!state.selectedCoverId) return state.covers[0] ? selectCover(state.covers[0].id, true) : null;
    stopActiveMixer();
    if (mainAudio.paused) {
      if (mainAudio.dataset.cid !== state.selectedCoverId) syncPlayerUI(true, true);
      else mainAudio.play().then(() => {
        state.playing = true;
        $("btn-play").innerHTML = PAUSE_SVG;
        if (state.parsedLyrics.length && state.heroMode !== "lyrics") { state.heroMode = "lyrics"; renderDetailDrawer(); }
        renderCovers();
      }).catch(() => {});
    } else { mainAudio.pause(); state.playing = false; $("btn-play").innerHTML = PLAY_SVG; renderCovers(); }
  });

  $("btn-prev").addEventListener("click", () => stepCover(-1));
  $("btn-next").addEventListener("click", () => stepCover(1));
  $("stem-switch").addEventListener("click", (e) => {
    const b = e.target.closest("[data-stem]");
    if (!b || b.disabled || !state.selectedCoverId) return;
    state.activeStem = b.dataset.stem;
    syncPlayerUI(true, state.playing);
  });

  try {
    const savedVol = Number(localStorage.getItem("yoyo_player_vol"));
    if (localStorage.getItem("yoyo_player_vol") !== null && Number.isFinite(savedVol)) {
      const v = Math.min(1, Math.max(0, savedVol));
      mainAudio.volume = v; $("player-vol").value = String(v);
      if (v > 0) state.lastVol = v;
    }
  } catch {}

  $("player-vol").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    mainAudio.volume = v;
    if (v > 0) state.lastVol = v;
    savePlayerVol(v);
  });
  $("btn-mute").addEventListener("click", () => {
    if (mainAudio.volume > 0) { state.lastVol = mainAudio.volume; mainAudio.volume = 0; $("player-vol").value = "0"; }
    else { mainAudio.volume = state.lastVol || 1; $("player-vol").value = String(mainAudio.volume); }
    savePlayerVol(mainAudio.volume);
  });
  $("bar-detail").addEventListener("click", () => setDetailOpen(!state.detailOpen));

  mainAudio.addEventListener("play", () => { ensureWaveAnalyser(); startWaveAnim(); });
  mainAudio.addEventListener("pause", () => { stopWaveAnim(); drawWaveform(getPlayRatio()); });
  mainAudio.addEventListener("seeked", () => { drawWaveform(getPlayRatio()); });
  mainAudio.addEventListener("timeupdate", () => {
    $("player-cur").textContent = fmtSec(mainAudio.currentTime);
    if (mainAudio.duration) $("player-dur").textContent = fmtSec(mainAudio.duration);
    if (mainAudio.paused) drawWaveform(getPlayRatio());
    syncLyricScroll(mainAudio.currentTime || 0);
    syncImmersiveLyrics(mainAudio.currentTime || 0);
  });
  mainAudio.addEventListener("ended", () => {
    if (state.immersiveOpen && handleImmersiveEnded()) return;
    state.playing = false;
    stopWaveAnim();
    drawWaveform(getPlayRatio());
    $("btn-play").innerHTML = PLAY_SVG;
    renderCovers();
  });

  $("lyrics-import-input").addEventListener("change", async (e) => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f || !state.selectedCoverId) return;
    const text = await f.text();
    const ta = $("lyrics-ta");
    if (ta) ta.value = text;
    showToast(_tr("toast.lyricsLoaded", { name: f.name }), "ok");
  });
}
