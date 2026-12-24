// Voice recording booth (48kHz PCM WAV), mic monitoring, and vocal enhancement helpers.
import {
  $, esc, _tr, api, fmtMMSS, askConfirm, showToast,
  MIC_STORE_KEY, REC_SCRIPTS, REC_TARGET_SR, recState, state,
} from "./state.js";
import { closeSettingsModal } from "./modals.js";
import { savePrefs } from "./main.js";

const trainPreviewAudio = new Audio();

export function stopTrainPreview() {
  trainPreviewAudio.pause();
  trainPreviewAudio.currentTime = 0;
  state.trainPlayingId = null;
}

export function revokeTrainItem(item) {
  if (item.url) URL.revokeObjectURL(item.url);
  if (item.enhanced) {
    Object.values(item.enhanced).forEach((e) => { if (e && e.url) URL.revokeObjectURL(e.url); });
  }
}

export function makeEnhancedFileName(origName, mode) {
  const stem = String(origName || "audio").replace(/\.[^.]+$/, "");
  const suffix = mode === "resemble" ? "_ai" : "_eq";
  return `${stem}${suffix}.wav`;
}

export function getTrainActiveMedia(item) {
  const ver = item.activeVersion || "raw";
  if (ver !== "raw" && item.enhanced && item.enhanced[ver]) {
    return { ...item.enhanced[ver], version: ver };
  }
  if (!item.url) item.url = URL.createObjectURL(item.raw);
  return { file: item.raw, url: item.url, version: "raw" };
}

export function addTrainFiles(files) {
  for (const f of files) {
    state.trainFiles.push({
      id: state.trainFileSeq++,
      raw: f,
      enhanced: {},
      activeVersion: "raw",
      url: "",
      enhancing: false,
    });
  }
  renderTrainChips();
  refreshEnhanceStatus();
}

export function renderTrainChips() {
  const box = $("train-chips");
  const bar = $("train-enh-bar");
  if (!state.trainFiles.length) {
    box.innerHTML = "";
    if (bar) bar.hidden = true;
    return;
  }
  const anyBusy = state.trainEnhanceBusy || state.trainFiles.some((x) => x.enhancing);
  box.innerHTML = state.trainFiles.map((item) => {
    const playing = state.trainPlayingId === item.id;
    const enh = item.enhanced || {};
    const ver = item.activeVersion || "raw";
    const hasEnh = Boolean(enh.studio_eq || enh.resemble);
    const verPills = hasEnh
      ? `<span class="rec-ver-group">
          <button type="button" class="rec-ver-pill${ver === "raw" ? " active" : ""}" data-tf-ver="raw" data-tf-id="${item.id}">${esc(_tr("rec.verRaw"))}</button>
          ${enh.studio_eq ? `<button type="button" class="rec-ver-pill${ver === "studio_eq" ? " active" : ""}" data-tf-ver="studio_eq" data-tf-id="${item.id}">${esc(_tr("rec.verEq"))}</button>` : ""}
          ${enh.resemble ? `<button type="button" class="rec-ver-pill${ver === "resemble" ? " active" : ""}" data-tf-ver="resemble" data-tf-id="${item.id}">${esc(_tr("rec.verAi"))}</button>` : ""}
        </span>`
      : "";
    return `<div class="train-file-row">
      <div class="train-file-main">
        <span class="train-file-name" title="${esc(item.raw.name)}">${esc(item.raw.name)}</span>
        ${verPills}
      </div>
      <div class="train-file-acts">
        <button type="button" class="tf-ico" data-tf-play="${item.id}" title="${esc(_tr(playing ? "rec.pause" : "rec.play"))}" ${item.enhancing ? "disabled" : ""}>${playing ? "■" : "▶"}</button>
        <button type="button" class="tf-btn" data-tf-enh="${item.id}" ${item.enhancing || state.trainEnhanceBusy ? "disabled" : ""}>${esc(_tr(item.enhancing ? "rec.enhancing" : "rec.enhBtn"))}</button>
        <button type="button" class="tf-rm" data-tf-rm="${item.id}" title="${esc(_tr("btn.delete"))}" ${item.enhancing ? "disabled" : ""}>×</button>
      </div>
    </div>`;
  }).join("");
  if (bar) {
    bar.hidden = false;
    const sel = $("train-enh-mode");
    if (sel) {
      sel.value = recState.enhanceMode;
      sel.disabled = anyBusy;
    }
    const btn = $("btn-train-enh-all");
    if (btn) {
      btn.disabled = anyBusy;
      btn.textContent = _tr(anyBusy ? "rec.enhancing" : "train.enhAllBtn");
    }
  }
}

export async function enhanceTrainItem(item, mode) {
  if (!item || item.enhancing) return false;
  item.enhancing = true;
  renderTrainChips();
  try {
    const blob = await requestVoiceEnhance(item.raw, mode, item.raw.name);
    const file = new File([blob], makeEnhancedFileName(item.raw.name, mode), { type: "audio/wav" });
    if (item.enhanced[mode] && item.enhanced[mode].url) URL.revokeObjectURL(item.enhanced[mode].url);
    const url = URL.createObjectURL(blob);
    item.enhanced[mode] = { file, blob, url };
    item.activeVersion = mode;
    if (state.trainPlayingId === item.id) {
      trainPreviewAudio.src = url;
      trainPreviewAudio.play().catch(() => { state.trainPlayingId = null; renderTrainChips(); });
    }
    return true;
  } catch (err) {
    showToast(_tr("rec.enhFail", { msg: err && err.message ? err.message : String(err) }), "err");
    return false;
  } finally {
    item.enhancing = false;
    renderTrainChips();
  }
}

function getTakeActiveMedia(take) {
  const ver = take.activeVersion || "raw";
  if (ver !== "raw" && take.enhanced && take.enhanced[ver]) {
    return { ...take.enhanced[ver], version: ver };
  }
  return { blob: take.blob, url: take.url, version: "raw" };
}

function revokeTakeUrls(take) {
  if (take.url) URL.revokeObjectURL(take.url);
  if (take.enhanced) {
    Object.values(take.enhanced).forEach((e) => { if (e && e.url) URL.revokeObjectURL(e.url); });
  }
}

export async function refreshEnhanceStatus() {
  try {
    recState.enhanceStatus = await api("/api/studio/rvc/record/enhance/status");
    const st = recState.enhanceStatus && recState.enhanceStatus.resemble;
    if (!st) return;
    ["rec-enh-mode", "train-enh-mode"].forEach((sid) => {
      const opt = $(sid) && $(sid).querySelector('option[value="resemble"]');
      if (!opt) return;
      opt.disabled = !st.available;
      opt.textContent = !st.available
        ? _tr("rec.enhResemble")
        : (st.model_ready ? _tr("rec.enhResemble") : _tr("rec.enhResembleNeedDl"));
    });
  } catch {}
}

export async function requestVoiceEnhance(blob, mode, filename = "recording.wav") {
  if (mode === "resemble" && recState.enhanceStatus && recState.enhanceStatus.resemble && !recState.enhanceStatus.resemble.model_ready) {
    showToast(_tr("rec.enhFirstDlHint"), "ok");
  }
  const res = await fetch(`/api/studio/rvc/record/enhance?mode=${encodeURIComponent(mode)}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Filename": encodeURIComponent(filename || "recording.wav"),
    },
    body: blob,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); if (j && j.error) msg = j.error; } catch {}
    throw new Error(msg);
  }
  const outBlob = await res.blob();
  if (mode === "resemble" && recState.enhanceStatus && recState.enhanceStatus.resemble) {
    recState.enhanceStatus.resemble.model_ready = true;
    refreshEnhanceStatus();
  }
  return outBlob;
}

async function enhanceSingleTake(take, mode) {
  if (!take || take.enhancing) return false;
  take.enhancing = true;
  renderRecModal();
  try {
    const blob = await requestVoiceEnhance(take.blob, mode, take.customName || "recording.wav");
    if (!take.enhanced) take.enhanced = {};
    if (take.enhanced[mode] && take.enhanced[mode].url) URL.revokeObjectURL(take.enhanced[mode].url);
    const url = URL.createObjectURL(blob);
    take.enhanced[mode] = { blob, url };
    take.activeVersion = mode;
    if (recState.playingTakeId === take.id) {
      recState.previewAudio.src = url;
      recState.previewAudio.play().catch(() => {});
    }
    return true;
  } catch (err) {
    showToast(_tr("rec.enhFail", { msg: err && err.message ? err.message : String(err) }), "err");
    return false;
  } finally {
    take.enhancing = false;
    renderRecModal();
  }
}

function resampleLinear(samples, srcRate, dstRate) {
  if (!samples.length || srcRate === dstRate) return samples;
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
  }
  return out;
}

function encodeMonoWav16(samples, sampleRate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const wStr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  wStr(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  wStr(8, "WAVE");
  wStr(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  wStr(36, "data");
  v.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++, off += 2) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(off, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

function stopRecPreview() {
  recState.previewAudio.pause();
  recState.previewAudio.currentTime = 0;
  recState.playingTakeId = null;
}

export const getPreferredMicId = () => { try { return localStorage.getItem(MIC_STORE_KEY) || ""; } catch { return ""; } };
export const setPreferredMicId = (id) => {
  const val = String(id || "");
  try {
    if (val) localStorage.setItem(MIC_STORE_KEY, val);
    else localStorage.removeItem(MIC_STORE_KEY);
  } catch {}
  ["rec-mic-sel", "set-mic-sel"].forEach((sid) => {
    const el = $(sid);
    if (el && el.value !== val && [...el.options].some((o) => o.value === val)) el.value = val;
  });
};

export async function refreshRecDevices() {
  const sels = [$("rec-mic-sel"), $("set-mic-sel")].filter(Boolean);
  if (!sels.length || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  const saved = getPreferredMicId();
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
    const html = `<option value="">${esc(_tr("rec.micDefault"))}</option>` +
      devs.map((d, idx) => `<option value="${esc(d.deviceId)}">${esc(d.label || `${_tr("rec.micLabel")} ${idx + 1}`)}</option>`).join("");
    const hasSaved = saved && devs.some((d) => d.deviceId === saved);
    sels.forEach((sel) => {
      sel.innerHTML = html;
      sel.value = hasSaved ? saved : "";
    });
  } catch {}
}

export function teardownMicPipeline() {
  if (recState.meterRaf) { cancelAnimationFrame(recState.meterRaf); recState.meterRaf = 0; }
  if (recState.timerId) { clearInterval(recState.timerId); recState.timerId = null; }
  try { if (recState.procNode) recState.procNode.disconnect(); } catch {}
  try { if (recState.analyser) recState.analyser.disconnect(); } catch {}
  try { if (recState.srcNode) recState.srcNode.disconnect(); } catch {}
  try { if (recState.gainNode) recState.gainNode.disconnect(); } catch {}
  if (recState.ctx) { try { recState.ctx.close(); } catch {} }
  if (recState.stream) { recState.stream.getTracks().forEach((t) => t.stop()); }
  recState.procNode = recState.analyser = recState.srcNode = recState.gainNode = recState.ctx = recState.stream = null;
  ["rec-meter-fill", "set-meter-fill"].forEach((id) => { const el = $(id); if (el) el.style.width = "0%"; });
  ["rec-clip-badge", "set-clip-badge"].forEach((id) => { const el = $(id); if (el) el.hidden = true; });
  ["rec-hz-badge", "set-hz-badge"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.textContent = "-- Hz";
    el.classList.remove("low");
  });
}

export async function startMicPipeline(capturePcm) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error(_tr("rec.errUnsupported"));
  }
  teardownMicPipeline();
  const deviceId = getPreferredMicId() || ($("rec-mic-sel") && $("rec-mic-sel").value) || "";
  const audioConstraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 1,
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
  };
  const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  let ctx;
  try { ctx = new AudioCtx({ sampleRate: REC_TARGET_SR }); } catch { ctx = new AudioCtx(); }
  if (ctx.state === "suspended") await ctx.resume();

  const srcNode = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  srcNode.connect(analyser);

  recState.stream = stream;
  recState.ctx = ctx;
  recState.srcNode = srcNode;
  recState.analyser = analyser;
  recState.srcSampleRate = ctx.sampleRate || REC_TARGET_SR;
  const track = stream.getAudioTracks()[0];
  const trackSr = track && typeof track.getSettings === "function" ? Number(track.getSettings().sampleRate) || 0 : 0;
  const actualSr = trackSr || recState.srcSampleRate;
  ["rec-hz-badge", "set-hz-badge"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.textContent = `${actualSr} Hz`;
    el.classList.toggle("low", actualSr < 32000);
  });

  if (capturePcm) {
    recState.chunks = [];
    recState.totalSamples = 0;
    const procNode = ctx.createScriptProcessor(4096, 1, 1);
    const gainNode = ctx.createGain();
    gainNode.gain.value = 0;
    procNode.onaudioprocess = (ev) => {
      if (!recState.recording) return;
      const input = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      recState.chunks.push(copy);
      recState.totalSamples += copy.length;
    };
    srcNode.connect(procNode);
    procNode.connect(gainNode);
    gainNode.connect(ctx.destination);
    recState.procNode = procNode;
    recState.gainNode = gainNode;
  }

  refreshRecDevices();

  const timeBuf = new Float32Array(analyser.fftSize);
  const drawMeter = () => {
    if (!recState.analyser) return;
    recState.analyser.getFloatTimeDomainData(timeBuf);
    let peak = 0, sumSq = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      const a = Math.abs(timeBuf[i]);
      if (a > peak) peak = a;
      sumSq += a * a;
    }
    const rms = Math.sqrt(sumSq / timeBuf.length);
    const pct = Math.min(100, Math.round(Math.pow(Math.min(1, rms * 3.2), 0.72) * 100));
    $("rec-meter-fill").style.width = `${pct}%`;
    const setFill = $("set-meter-fill");
    if (setFill) setFill.style.width = `${pct}%`;
    if (peak >= 0.97) recState.clipUntil = Date.now() + 1400;
    const isClip = Date.now() < recState.clipUntil;
    $("rec-clip-badge").hidden = !isClip;
    const setClip = $("set-clip-badge");
    if (setClip) setClip.hidden = !isClip;
    recState.meterRaf = requestAnimationFrame(drawMeter);
  };
  recState.meterRaf = requestAnimationFrame(drawMeter);
}

export async function toggleRecording() {
  if (recState.recording) {
    recState.recording = false;
    const chunks = recState.chunks;
    const totalSamples = recState.totalSamples;
    const srcSr = recState.srcSampleRate;
    teardownMicPipeline();
    $("rec-timer").textContent = "00:00";
    renderRecTransport();

    const duration = totalSamples / Math.max(1, srcSr);
    if (duration < 1.0) {
      showToast(_tr("rec.errTooShort"), "err");
      return;
    }
    const merged = new Float32Array(totalSamples);
    let offset = 0;
    for (const c of chunks) { merged.set(c, offset); offset += c.length; }
    const resampled = resampleLinear(merged, srcSr, REC_TARGET_SR);
    const blob = encodeMonoWav16(resampled, REC_TARGET_SR);
    const url = URL.createObjectURL(blob);
    recState.takes[recState.seg].push({
      id: recState.nextTakeSeq++,
      blob,
      url,
      duration: resampled.length / REC_TARGET_SR,
      enhanced: {},
      activeVersion: "raw",
      enhancing: false,
    });
    renderRecModal();
    return;
  }

  stopRecPreview();
  if (recState.testing) {
    recState.testing = false;
    teardownMicPipeline();
  }
  try {
    recState.recording = true;
    await startMicPipeline(true);
    recState.startedAt = Date.now();
    $("rec-timer").textContent = "00:00";
    recState.timerId = setInterval(() => {
      $("rec-timer").textContent = fmtMMSS((Date.now() - recState.startedAt) / 1000);
    }, 250);
    renderRecTransport();
  } catch (err) {
    recState.recording = false;
    teardownMicPipeline();
    renderRecTransport();
    showToast(_tr("rec.errPermission", { msg: err && err.message ? err.message : String(err) }), "err");
  }
}

async function toggleMicTest() {
  if (recState.recording) return;
  if (recState.testing) {
    recState.testing = false;
    teardownMicPipeline();
    renderRecTransport();
    return;
  }
  try {
    recState.testing = true;
    await startMicPipeline(false);
    renderRecTransport();
  } catch (err) {
    recState.testing = false;
    teardownMicPipeline();
    renderRecTransport();
    showToast(_tr("rec.errPermission", { msg: err && err.message ? err.message : String(err) }), "err");
  }
}

function renderRecTransport() {
  const btn = $("btn-rec-toggle");
  btn.classList.toggle("idle", !recState.recording);
  $("rec-toggle-lbl").textContent = _tr(recState.recording ? "rec.stop" : "rec.start");
  const testBtn = $("btn-rec-test");
  testBtn.disabled = recState.recording;
  testBtn.textContent = _tr(recState.testing ? "rec.stopTest" : "rec.testMic");
  $("rec-mic-sel").disabled = recState.recording;
}

function renderRecTakes() {
  const list = recState.takes[recState.seg];
  const box = $("rec-takes");
  if (!list.length) {
    box.innerHTML = `<div class="muted" style="font-size:11.5px;padding:4px 2px">${esc(_tr("rec.takesEmpty"))}</div>`;
    return;
  }
  box.innerHTML = list.map((t, idx) => {
    const playing = recState.playingTakeId === t.id;
    const enh = t.enhanced || {};
    const activeVer = t.activeVersion || "raw";
    const hasEnh = Boolean(enh.studio_eq || enh.resemble);
    const verPills = hasEnh
      ? `<span class="rec-ver-group">
          <button type="button" class="rec-ver-pill${activeVer === "raw" ? " active" : ""}" data-rec-ver="raw" data-take-id="${t.id}">${esc(_tr("rec.verRaw"))}</button>
          ${enh.studio_eq ? `<button type="button" class="rec-ver-pill${activeVer === "studio_eq" ? " active" : ""}" data-rec-ver="studio_eq" data-take-id="${t.id}">${esc(_tr("rec.verEq"))}</button>` : ""}
          ${enh.resemble ? `<button type="button" class="rec-ver-pill${activeVer === "resemble" ? " active" : ""}" data-rec-ver="resemble" data-take-id="${t.id}">${esc(_tr("rec.verAi"))}</button>` : ""}
        </span>`
      : "";
    const title = t.customName || _tr("rec.takeLabel", { n: idx + 1 });
    return `<div class="rec-take-row">
      <div class="rec-take-info">
        <strong title="${esc(title)}">${esc(title)}</strong>
        <span class="rec-take-dur">${fmtMMSS(t.duration)}</span>
        ${verPills}
      </div>
      <div class="rec-take-acts">
        <button type="button" class="btn sm" data-rec-play="${t.id}" ${t.enhancing ? "disabled" : ""}>${esc(_tr(playing ? "rec.pause" : "rec.play"))}</button>
        <button type="button" class="btn sm" data-rec-enh="${t.id}" ${t.enhancing || recState.recording ? "disabled" : ""}>${esc(_tr(t.enhancing ? "rec.enhancing" : "rec.enhBtn"))}</button>
        <button type="button" class="btn sm danger" data-rec-del="${t.id}" ${t.enhancing ? "disabled" : ""}>${esc(_tr("btn.delete"))}</button>
      </div>
    </div>`;
  }).join("");
}

export function renderRecModal() {
  const n = REC_SCRIPTS[recState.seg];
  $("rec-tabs").innerHTML = REC_SCRIPTS.map((sNum, i) => {
    const segTakes = recState.takes[i];
    const segDur = segTakes.reduce((a, t) => a + t.duration, 0);
    const meta = segTakes.length ? `✓ ${segTakes.length > 1 ? `${segTakes.length} · ` : ""}${fmtMMSS(segDur)}` : "00:00";
    return `<button type="button" class="rec-tab${i === recState.seg ? " active" : ""}${segTakes.length ? " done" : ""}" data-rec-seg="${i}" role="tab">
      <span class="rec-tab-name">${esc(_tr(`rec.s${sNum}Title`))}</span>
      <span class="rec-tab-meta">${esc(meta)}</span>
    </button>`;
  }).join("");

  $("rec-focus").textContent = _tr("rec.focusPrefix") + _tr(`rec.s${n}Focus`);
  $("rec-script-text").textContent = _tr(`rec.s${n}Text`);
  renderRecTransport();
  renderRecTakes();

  const allTakes = recState.takes.flat();
  const totalSec = allTakes.reduce((a, t) => a + t.duration, 0);
  $("rec-total-info").textContent = _tr("rec.totalProgress", { dur: fmtMMSS(totalSec), n: allTakes.length });
  $("rec-goal-hint").textContent = _tr(totalSec >= 300 ? "rec.goalGreat" : totalSec >= 180 ? "rec.goalOk" : "rec.goalShort");
  const goalPct = Math.min(100, Math.round((totalSec / 300) * 100));
  const goalFill = $("rec-goal-fill");
  goalFill.style.width = `${goalPct}%`;
  goalFill.classList.toggle("ok", totalSec >= 180);
  const segTakes = recState.takes[recState.seg];
  const anyEnhancing = recState.enhancingAll || allTakes.some((t) => t.enhancing);
  const enhAllBtn = $("btn-rec-enh-all");
  if (enhAllBtn) {
    enhAllBtn.disabled = !segTakes.length || recState.recording || anyEnhancing;
    enhAllBtn.textContent = _tr(anyEnhancing ? "rec.enhancing" : "rec.enhAllBtn");
  }
  const enhSel = $("rec-enh-mode");
  if (enhSel) {
    enhSel.value = recState.enhanceMode;
    enhSel.disabled = anyEnhancing;
  }
  $("btn-rec-clear").disabled = allTakes.length === 0 || recState.recording || anyEnhancing;
  const applyBtn = $("btn-rec-apply");
  applyBtn.disabled = allTakes.length === 0 || recState.recording || anyEnhancing;
  applyBtn.textContent = _tr("rec.applyBtn", { n: allTakes.length });
}

export function openRecModal() {
  if (!$("modal-settings").hidden) closeSettingsModal();
  $("modal-record").hidden = false;
  refreshRecDevices();
  refreshEnhanceStatus();
  renderRecModal();
}

export function closeRecModal() {
  if (recState.recording) recState.recording = false;
  recState.testing = false;
  stopRecPreview();
  teardownMicPipeline();
  $("rec-timer").textContent = "00:00";
  $("modal-record").hidden = true;
}

export function initRecorder() {
  trainPreviewAudio.addEventListener("ended", () => {
    state.trainPlayingId = null;
    renderTrainChips();
  });

  $("train-chips").addEventListener("click", async (e) => {
    const verBtn = e.target.closest("[data-tf-ver]");
    if (verBtn) {
      const id = Number(verBtn.dataset.tfId);
      const item = state.trainFiles.find((x) => x.id === id);
      if (!item) return;
      item.activeVersion = verBtn.dataset.tfVer;
      if (state.trainPlayingId === id) {
        trainPreviewAudio.src = getTrainActiveMedia(item).url;
        trainPreviewAudio.play().catch(() => { state.trainPlayingId = null; renderTrainChips(); });
      }
      renderTrainChips();
      return;
    }
    const playBtn = e.target.closest("[data-tf-play]");
    if (playBtn) {
      const id = Number(playBtn.dataset.tfPlay);
      if (state.trainPlayingId === id) { stopTrainPreview(); renderTrainChips(); return; }
      const item = state.trainFiles.find((x) => x.id === id);
      if (!item) return;
      stopTrainPreview();
      state.trainPlayingId = id;
      trainPreviewAudio.src = getTrainActiveMedia(item).url;
      trainPreviewAudio.play().catch(() => { state.trainPlayingId = null; renderTrainChips(); });
      renderTrainChips();
      return;
    }
    const enhBtn = e.target.closest("[data-tf-enh]");
    if (enhBtn) {
      const id = Number(enhBtn.dataset.tfEnh);
      const item = state.trainFiles.find((x) => x.id === id);
      if (!item || item.enhancing || state.trainEnhanceBusy) return;
      if (await enhanceTrainItem(item, recState.enhanceMode)) showToast(_tr("rec.enhDone", { n: 1 }), "ok");
      return;
    }
    const rmBtn = e.target.closest("[data-tf-rm]");
    if (rmBtn) {
      const id = Number(rmBtn.dataset.tfRm);
      const idx = state.trainFiles.findIndex((x) => x.id === id);
      if (idx >= 0) {
        if (state.trainPlayingId === id) stopTrainPreview();
        revokeTrainItem(state.trainFiles[idx]);
        state.trainFiles.splice(idx, 1);
        renderTrainChips();
      }
    }
  });

  $("train-enh-mode").addEventListener("change", () => {
    recState.enhanceMode = $("train-enh-mode").value || "studio_eq";
    if ($("rec-enh-mode")) $("rec-enh-mode").value = recState.enhanceMode;
  });

  $("btn-train-enh-all").addEventListener("click", async () => {
    if (!state.trainFiles.length || state.trainEnhanceBusy) return;
    state.trainEnhanceBusy = true;
    renderTrainChips();
    const mode = recState.enhanceMode;
    let okCount = 0;
    for (const item of [...state.trainFiles]) {
      if (await enhanceTrainItem(item, mode)) okCount++;
    }
    state.trainEnhanceBusy = false;
    renderTrainChips();
    if (okCount > 0) showToast(_tr("rec.enhDone", { n: okCount }), "ok");
  });

  recState.previewAudio.addEventListener("ended", () => {
    recState.playingTakeId = null;
    renderRecTakes();
  });

  $("btn-open-rec").addEventListener("click", openRecModal);
  $("btn-rec-close").addEventListener("click", closeRecModal);
  $("modal-record").addEventListener("click", (e) => { if (e.target === $("modal-record") && !recState.recording) closeRecModal(); });
  $("btn-rec-toggle").addEventListener("click", toggleRecording);
  $("btn-rec-test").addEventListener("click", toggleMicTest);
  $("rec-mic-sel").addEventListener("change", () => {
    setPreferredMicId($("rec-mic-sel").value);
    if (recState.testing) toggleMicTest().then(toggleMicTest);
  });

  $("rec-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-rec-seg]");
    if (!btn || recState.recording) return;
    stopRecPreview();
    recState.seg = Number(btn.dataset.recSeg);
    renderRecModal();
  });

  $("rec-enh-mode").addEventListener("change", () => {
    recState.enhanceMode = $("rec-enh-mode").value || "studio_eq";
    if ($("train-enh-mode")) $("train-enh-mode").value = recState.enhanceMode;
  });

  $("btn-rec-import").addEventListener("click", () => {
    if (recState.recording || recState.enhancingAll) return;
    $("rec-import-file").click();
  });

  $("rec-import-file").addEventListener("change", () => {
    const files = [...($("rec-import-file").files || [])];
    $("rec-import-file").value = "";
    if (!files.length) return;
    for (const f of files) {
      const url = URL.createObjectURL(f);
      const take = {
        id: recState.nextTakeSeq++,
        blob: f,
        url,
        duration: 0,
        customName: f.name,
        enhanced: {},
        activeVersion: "raw",
        enhancing: false,
      };
      recState.takes[recState.seg].push(take);
      const probe = new Audio();
      probe.preload = "metadata";
      probe.onloadedmetadata = () => {
        if (Number.isFinite(probe.duration) && probe.duration > 0) {
          take.duration = probe.duration;
          renderRecModal();
        }
        probe.src = "";
      };
      probe.src = url;
    }
    renderRecModal();
    showToast(_tr("rec.importedToast", { n: files.length }), "ok");
  });

  $("btn-rec-enh-all").addEventListener("click", async () => {
    const list = recState.takes[recState.seg];
    if (!list.length || recState.recording || recState.enhancingAll) return;
    recState.enhancingAll = true;
    renderRecModal();
    const mode = recState.enhanceMode;
    let okCount = 0;
    for (const t of list) {
      if (await enhanceSingleTake(t, mode)) okCount++;
    }
    recState.enhancingAll = false;
    renderRecModal();
    if (okCount > 0) showToast(_tr("rec.enhDone", { n: okCount }), "ok");
  });

  $("rec-takes").addEventListener("click", async (e) => {
    const verBtn = e.target.closest("[data-rec-ver]");
    if (verBtn) {
      const id = Number(verBtn.dataset.takeId);
      const take = recState.takes[recState.seg].find((t) => t.id === id);
      if (!take) return;
      take.activeVersion = verBtn.dataset.recVer;
      if (recState.playingTakeId === id) {
        recState.previewAudio.src = getTakeActiveMedia(take).url;
        recState.previewAudio.play().catch(() => { recState.playingTakeId = null; renderRecTakes(); });
      }
      renderRecTakes();
      return;
    }
    const enhBtn = e.target.closest("[data-rec-enh]");
    if (enhBtn) {
      const id = Number(enhBtn.dataset.recEnh);
      const take = recState.takes[recState.seg].find((t) => t.id === id);
      if (!take || take.enhancing || recState.recording) return;
      if (await enhanceSingleTake(take, recState.enhanceMode)) showToast(_tr("rec.enhDone", { n: 1 }), "ok");
      return;
    }
    const playBtn = e.target.closest("[data-rec-play]");
    if (playBtn) {
      const id = Number(playBtn.dataset.recPlay);
      if (recState.playingTakeId === id) { stopRecPreview(); renderRecTakes(); return; }
      const take = recState.takes[recState.seg].find((t) => t.id === id);
      if (!take) return;
      stopRecPreview();
      recState.playingTakeId = id;
      recState.previewAudio.src = getTakeActiveMedia(take).url;
      recState.previewAudio.play().catch(() => { recState.playingTakeId = null; renderRecTakes(); });
      renderRecTakes();
      return;
    }
    const delBtn = e.target.closest("[data-rec-del]");
    if (delBtn) {
      const id = Number(delBtn.dataset.recDel);
      const arr = recState.takes[recState.seg];
      const idx = arr.findIndex((t) => t.id === id);
      if (idx >= 0) {
        if (recState.playingTakeId === id) stopRecPreview();
        revokeTakeUrls(arr[idx]);
        arr.splice(idx, 1);
        renderRecModal();
      }
    }
  });

  $("btn-rec-clear").addEventListener("click", async () => {
    const total = recState.takes.flat().length;
    if (!total || recState.recording) return;
    if (!(await askConfirm({ title: _tr("rec.clearAll"), message: _tr("rec.clearConfirm", { n: total }), okText: _tr("rec.clearAll") }))) return;
    stopRecPreview();
    for (const arr of recState.takes) {
      for (const t of arr) revokeTakeUrls(t);
      arr.length = 0;
    }
    renderRecModal();
  });

  $("btn-rec-apply").addEventListener("click", () => {
    if (recState.recording) return;
    const added = [];
    recState.takes.forEach((arr, segIdx) => {
      arr.forEach((t, takeIdx) => {
        const media = getTakeActiveMedia(t);
        let fname;
        if (t.customName) {
          fname = media.version === "raw" ? t.customName : makeEnhancedFileName(t.customName, media.version);
        } else {
          const suffix = media.version === "studio_eq" ? "_eq" : media.version === "resemble" ? "_ai" : "";
          fname = `rec_s${segIdx + 1}_take${takeIdx + 1}${suffix}.wav`;
        }
        const mime = media.version === "raw" && media.blob && media.blob.type ? media.blob.type : "audio/wav";
        added.push(new File([media.blob], fname, { type: mime }));
      });
    });
    if (!added.length) return;
    addTrainFiles(added);
    $("train-skip-vocal-sep").checked = true;
    $("train-no-karaoke").checked = true;
    savePrefs();
    stopRecPreview();
    for (const arr of recState.takes) {
      for (const t of arr) revokeTakeUrls(t);
      arr.length = 0;
    }
    closeRecModal();
    showToast(_tr("rec.appliedToast", { n: added.length }), "ok");
  });
}
