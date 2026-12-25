// Right detail drawer, pitch range map, lyrics view/edit, and 4-track WebAudio mixer.
import {
  $, esc, _tr, api, fmtSec, fmtDb, hzToMidi, midiToNote, getCoverUrl,
  loadLyricCal, saveLyricCal, mainAudio, state, MIX_DEFAULTS,
  CLOSE_SVG, EXPAND_SVG, showToast,
} from "./state.js";
import { loadWaveform, loadLyrics, syncPlayerUI } from "./player-lyrics.js";
import { renderCovers, setDetailOpen } from "./main.js";

export async function selectCover(id, autoplay = false) {
  const c = state.covers.find((x) => x.id === id);
  if (!c) return;
  const changed = state.selectedCoverId !== id;
  state.selectedCoverId = id;
  if (changed) {
    stopActiveMixer();
    state.activeStem = "mix";
    loadWaveform(id);
    await loadLyrics(id);
    state.heroMode = state.parsedLyrics.length ? "lyrics" : "cover";
  } else if (autoplay) {
    state.heroMode = state.parsedLyrics.length ? "lyrics" : "cover";
  }
  if (!state.detailOpen && !state.immersiveOpen) setDetailOpen(true, false);
  renderCovers();
  renderDetailDrawer();
  syncPlayerUI(changed || autoplay, autoplay);
}

export function renderDetailDrawer() {
  const drawer = $("detail-in");
  const c = state.covers.find((x) => x.id === state.selectedCoverId);
  if (!c) {
    drawer.innerHTML = `<button type="button" class="circle-btn detail-close-float" id="detail-close" title="${esc(_tr("detail.close"))}">${CLOSE_SVG}</button>
      <div class="empty" style="margin:auto">${esc(_tr("detail.empty"))}</div>`;
    return;
  }
  const cal = loadLyricCal(c.id);
  const rawLyr = state.lyricsCache[c.id] || "";
  const pitch = c.pitch_shift > 0 ? `+${c.pitch_shift}` : `${c.pitch_shift}`;
  const vDb = Number(c.vocal_gain_db || 0), iDb = Number(c.inst_gain_db || 0), bDb = Number(c.backing_gain_db || 0);
  const mixOn = !!(state.activeMixer && state.activeMixer.id === c.id);
  const mixDur = (mixOn && Number.isFinite(state.activeMixer.vocAudio.duration) && state.activeMixer.vocAudio.duration > 0) ? state.activeMixer.vocAudio.duration : (c.duration_seconds || 0);
  const mixCur = mixOn ? (state.activeMixer.vocAudio.currentTime || 0) : 0;
  const mixMax = Math.max(mixDur, 0.1);
  const rev = Number(c.reverb ?? 0.15), pres = Number(c.presence_db || 0);
  const lc = Number(c.lowcut_hz || 0), comp = Number(c.comp || 0), dly = Number(c.delay || 0);
  const deess = Number(c.deesser || 0);
  const gate = Number(c.gate || 0), mud = Number(c.mud_db || 0), duck = Number(c.ducking || 0);
  const advCount = [deess, gate, mud, lc, comp, dly].filter((v) => Math.abs(v) > 0.001).length;
  const modelObj = state.models.find((m) => m.id === c.model_id);
  const hasMR = !!(modelObj?.f0_p05_hz && modelObj?.f0_p95_hz);
  const hasSR = !!(c.song_f0_p05_hz && c.song_f0_p95_hz);
  const mMinM = hasMR ? hzToMidi(modelObj.f0_p05_hz) : 0, mMaxM = hasMR ? hzToMidi(modelObj.f0_p95_hz) : 0;
  const sMinM = hasSR ? hzToMidi(c.song_f0_p05_hz) : 0, sMaxM = hasSR ? hzToMidi(c.song_f0_p95_hz) : 0;
  const midiPct = (m) => Math.max(0, Math.min(100, ((m - 36) / 48) * 100));
  const barStyle = (lo, hi) => {
    const l = midiPct(lo), r = midiPct(hi);
    return `left:${l.toFixed(1)}%;width:${Math.max(4, r - l).toFixed(1)}%`;
  };
  let pmFitText = _tr("detail.undetected");
  if (hasMR && hasSR && sMaxM > sMinM) {
    const shift = Number(c.pitch_shift || 0);
    const ov = Math.max(0, Math.min(mMaxM, sMaxM + shift) - Math.max(mMinM, sMinM + shift));
    pmFitText = _tr("detail.overlap", { pct: Math.round((ov / (sMaxM - sMinM)) * 100) });
  } else if (hasMR || hasSR) {
    pmFitText = _tr("detail.partialUndetected");
  }
  const boxStyle = state.lyricBoxHeight > 0 && state.heroMode !== "cover" ? `style="height:${state.lyricBoxHeight}px"` : "";

  let heroBody = "";
  const aj = state.alignJob || {};
  const alignThis = Boolean(aj.active && aj.cover_id === c.id);
  const alignOther = Boolean(aj.active && aj.cover_id !== c.id);
  const alignLabel = alignThis ? _tr("detail.aligning") : _tr("detail.alignBtn");
  const alignTitle = alignThis ? _tr("detail.alignCancelTitle") : (alignOther ? _tr("detail.alignBusyOther") : _tr("detail.alignTitle"));
  if (state.heroMode === "lyrics") {
    heroBody = `<div class="detail-lyrics-card">
      <div class="detail-lyrics-bar">
        <span title="${esc(_tr("detail.calTitle"))}">${esc(_tr("detail.calLabel", { val: (cal >= 0 ? "+" : "") + cal.toFixed(1) }))}</span>
        <div class="detail-lyrics-tools">
          <button type="button" class="lyric-tool-btn" id="btn-align-lyrics" title="${esc(alignTitle)}" ${alignOther ? "disabled" : ""}>${esc(alignLabel)}</button>
          <button type="button" class="lyric-tool-btn" data-cal="-0.5">-0.5s</button>
          <button type="button" class="lyric-tool-btn" data-cal="0.5">+0.5s</button>
          <button type="button" class="lyric-tool-btn" data-cal="reset">${esc(_tr("detail.calReset"))}</button>
          <button type="button" class="lyric-tool-btn" id="btn-lyric-expand" title="${esc(_tr("detail.lyricExpand"))}">${EXPAND_SVG}</button>
        </div>
      </div>
      <div class="detail-lyrics-scroll" id="lyrics-scroll">
        ${state.parsedLyrics.length
          ? state.parsedLyrics.map((l, i) => `<div class="lyric-line ${l.isTag ? "tag-line" : ""} ${i === state.activeLyricIdx ? "active" : ""}" data-seek="${l.t}">${esc(l.text)}</div>`).join("")
          : `<div class="empty" style="color:rgba(255,255,255,.72)">${esc(_tr("detail.noLyrics"))}<br><span style="font-size:10.5px">${esc(_tr("detail.noLyricsHint"))}</span></div>`}
      </div>
      <div class="detail-lyrics-resize" id="detail-lyrics-resize" title="${esc(_tr("detail.lyricResize"))}"></div>
    </div>`;
  } else if (state.heroMode === "edit") {
    heroBody = `<div class="lyrics-editor">
      <textarea id="lyrics-ta" placeholder="${esc(_tr("detail.lyricsPlaceholder"))}">${esc(rawLyr)}</textarea>
      <div style="display:flex;gap:6px">
        <button type="button" class="btn sm" id="btn-import-lyrics">${esc(_tr("detail.importLyrics"))}</button>
        <button type="button" class="btn sm primary" style="flex:1" id="btn-save-lyrics">${esc(_tr("detail.saveLyrics"))}</button>
      </div>
    </div>`;
  }

  drawer.innerHTML = `
    <button type="button" class="circle-btn detail-close-float" id="detail-close" title="${esc(_tr("detail.collapse"))}">${CLOSE_SVG}</button>
    <div class="detail-cover-box mode-${state.heroMode} ${state.lyricsExpanded && state.heroMode === "lyrics" ? "expanded" : ""}" id="detail-cover-box" ${boxStyle}>
      <img class="detail-cover-bg" src="${esc(getCoverUrl(c))}" alt="" onerror="this.src='/covers/studio.webp'">
      <div class="detail-hero-scrim"></div>
      <div class="detail-hero-top">
        <div class="hero-pills">
          <button type="button" class="${state.heroMode==="cover"?"active":""}" data-hmode="cover">${esc(_tr("detail.tabCover"))}</button>
          <button type="button" class="${state.heroMode==="lyrics"?"active":""}" data-hmode="lyrics">${esc(_tr("detail.tabLyrics"))}</button>
          <button type="button" class="${state.heroMode==="edit"?"active":""}" data-hmode="edit">${esc(_tr("detail.tabEdit"))}</button>
        </div>
        <button type="button" class="lyric-tool-btn" id="btn-change-cover">${esc(_tr("detail.changeCover"))}</button>
      </div>
      ${heroBody}
    </div>

    <div class="detail-head-info">
      <input type="text" class="detail-title-input" id="detail-title-input" value="${esc(c.title)}" title="${esc(_tr("detail.titleHint"))}">
      <div class="detail-meta">${esc(c.model_name || _tr("lib.unknownModel"))} · ${esc(_tr("lib.pitchMeta", { pitch }))} · ${fmtSec(c.duration_seconds)}</div>
    </div>

    <div class="pitch-map" title="${esc(_tr("detail.pitchMapTitle") + (c.pitch_shift ? _tr("detail.pitchMapShift", { pitch }) : ""))}">
      <div class="pm-head">
        <span>${esc(_tr("detail.pitchMapHead"))}</span>
        <span class="pm-fit">${pmFitText}</span>
      </div>
      <div class="pm-row">
        <span class="pm-lbl is-model">${esc(_tr("detail.pitchMapModel"))}</span>
        <div class="pm-track">${hasMR ? `<div class="pm-bar is-model" style="${barStyle(mMinM, mMaxM)}"></div>` : ""}</div>
        <span class="pm-val">${hasMR ? `${midiToNote(mMinM)}–${midiToNote(mMaxM)}` : esc(_tr("detail.undetected"))}</span>
      </div>
      <div class="pm-row">
        <span class="pm-lbl is-song">${esc(_tr("detail.pitchMapSong"))}</span>
        <div class="pm-track">${hasSR ? `<div class="pm-bar is-song" style="${barStyle(sMinM, sMaxM)}"></div>` : ""}</div>
        <span class="pm-val">${hasSR ? `${midiToNote(sMinM)}–${midiToNote(sMaxM)}` : esc(_tr("detail.undetected"))}</span>
      </div>
      <div class="pm-row pm-scale-row">
        <span></span>
        <div class="pm-scale"><span>C2</span><span>C3</span><span>C4</span><span>C5</span><span>C6</span></div>
        <span></span>
      </div>
    </div>

    ${(c.has_vocals && c.has_inst) ? `
    <div class="mixer-box">
      <div class="mixer-head">
        <span>${esc(_tr("detail.mixerTitle"))}</span>
        <button type="button" class="btn sm" id="btn-mix-play">${esc(_tr(mixOn && !state.activeMixer.vocAudio.paused ? "detail.mixerPause" : "detail.mixerPlay"))}</button>
      </div>
      <div class="slider-row">
        <label><span id="d-mix-cur">${fmtSec(mixCur)}</span><span id="d-mix-dur">${fmtSec(mixDur)}</span></label>
        <input id="d-sl-seek" type="range" min="0" max="${mixMax}" step="0.1" value="${Math.min(mixCur, mixMax)}">
      </div>
      <div class="mixer-grid">
        <div class="slider-row"><label><span>${esc(_tr("detail.mixVoc"))}</span><span id="d-lbl-voc">${fmtDb(vDb)}</span></label><input id="d-sl-voc" type="range" min="-12" max="6" step="0.5" value="${vDb}"></div>
        <div class="slider-row"><label><span>${esc(_tr("detail.mixInst"))}</span><span id="d-lbl-inst">${fmtDb(iDb)}</span></label><input id="d-sl-inst" type="range" min="-12" max="6" step="0.5" value="${iDb}"></div>
        ${c.has_backing ? `<div class="slider-row"><label><span>${esc(_tr("detail.mixBack"))}</span><span id="d-lbl-back">${bDb <= -23.5 ? esc(_tr("detail.mixMute")) : fmtDb(bDb)}</span></label><input id="d-sl-back" type="range" min="-24" max="6" step="0.5" value="${bDb}"></div>` : ""}
        ${c.has_vocals_dry ? `<div class="slider-row"><label><span>${esc(_tr("detail.mixRev"))}</span><span id="d-lbl-rev">${rev.toFixed(2)}</span></label><input id="d-sl-rev" type="range" min="0" max="0.6" step="0.05" value="${rev}"></div>
        <div class="slider-row"><label><span>${esc(_tr("detail.mixPres"))}</span><span id="d-lbl-pres">${fmtDb(pres)}</span></label><input id="d-sl-pres" type="range" min="-4" max="4" step="0.5" value="${pres}"></div>` : ""}
        <div class="slider-row"><label><span>${esc(_tr("detail.mixDuck"))}</span><span id="d-lbl-duck">${Math.round(duck * 100)}%</span></label><input id="d-sl-duck" type="range" min="0" max="1" step="0.05" value="${duck}"></div>
      </div>
      ${c.has_vocals_dry ? `<details class="mixer-adv" id="mixer-adv">
        <summary><span>${esc(_tr("detail.mixAdv"))}</span><span id="mixer-adv-count" class="mixer-adv-badge"${advCount ? "" : ' style="display:none"'}>${advCount}</span></summary>
        <div class="mixer-grid">
          <div class="slider-row"><label><span>${esc(_tr("detail.mixDeess"))}</span><span id="d-lbl-deess">${Math.round(deess * 100)}%</span></label><input id="d-sl-deess" type="range" min="0" max="1" step="0.05" value="${deess}"></div>
          <div class="slider-row"><label><span>${esc(_tr("detail.mixGate"))}</span><span id="d-lbl-gate">${Math.round(gate * 100)}%</span></label><input id="d-sl-gate" type="range" min="0" max="1" step="0.05" value="${gate}"></div>
          <div class="slider-row"><label><span>${esc(_tr("detail.mixMud"))}</span><span id="d-lbl-mud">${fmtDb(mud)}</span></label><input id="d-sl-mud" type="range" min="-4" max="4" step="0.5" value="${mud}"></div>
          <div class="slider-row"><label><span>${esc(_tr("detail.mixLc"))}</span><span id="d-lbl-lc">${lc <= 0 ? esc(_tr("detail.mixOff")) : `${lc} Hz`}</span></label><input id="d-sl-lc" type="range" min="0" max="160" step="10" value="${lc}"></div>
          <div class="slider-row"><label><span>${esc(_tr("detail.mixComp"))}</span><span id="d-lbl-comp">${Math.round(comp * 100)}%</span></label><input id="d-sl-comp" type="range" min="0" max="1" step="0.05" value="${comp}"></div>
          <div class="slider-row"><label><span>${esc(_tr("detail.mixDly"))}</span><span id="d-lbl-dly">${dly.toFixed(2)}</span></label><input id="d-sl-dly" type="range" min="0" max="0.4" step="0.02" value="${dly}"></div>
        </div>
      </details>` : ""}
      <div style="display:flex;gap:6px;margin-top:3px">
        <button type="button" class="btn sm" style="flex:1" id="btn-mix-reset">${esc(_tr("btn.reset"))}</button>
        <button type="button" class="btn sm primary" style="flex:1.5" id="btn-mix-save">${esc(_tr("detail.mixSave"))}</button>
      </div>
    </div>` : `<div class="box-card" style="font-size:11px;color:var(--muted)">${esc(_tr("detail.noStems"))}</div>`}
  `;
}

export function releaseAudioEl(a) {
  if (!a) return;
  try { a.pause(); a.removeAttribute("src"); a.load(); } catch {}
}

export function stopActiveMixer() {
  if (!state.activeMixer) return;
  releaseAudioEl(state.activeMixer.vocAudio);
  releaseAudioEl(state.activeMixer.instAudio);
  releaseAudioEl(state.activeMixer.backAudio);
  try { state.activeMixer.ctx?.close(); } catch {}
  state.activeMixer = null;
  const b = $("btn-mix-play");
  if (b) b.textContent = _tr("detail.mixerPlay");
  const cur = $("d-mix-cur"), seek = $("d-sl-seek");
  if (cur) cur.textContent = fmtSec(0);
  if (seek) seek.value = "0";
}

export function syncMixerSeek() {
  if (!state.activeMixer || state.activeMixer.id !== state.selectedCoverId) return;
  const v = state.activeMixer.vocAudio, seek = $("d-sl-seek");
  const cur = $("d-mix-cur"), durEl = $("d-mix-dur");
  const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
  const t = v.currentTime || 0;
  if (durEl && dur > 0) durEl.textContent = fmtSec(dur);
  if (seek && dur > 0) seek.max = String(dur);
  if (seek && !seek.matches(":active")) {
    seek.value = String(dur > 0 ? Math.min(t, dur) : t);
    if (cur) cur.textContent = fmtSec(t);
  }
}

export function getOrCreateMixer(c) {
  if (state.activeMixer && state.activeMixer.id === c.id) return state.activeMixer;
  stopActiveMixer();
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const vocAudio = new Audio(`${c.vocals_url}${c._av ? "?v=" + c._av : ""}`), instAudio = new Audio(c.inst_url);
  vocAudio.preload = "auto"; instAudio.preload = "auto";
  const vocGain = ctx.createGain(), instGain = ctx.createGain(), masterGain = ctx.createGain();
  const mudFilter = ctx.createBiquadFilter();
  const baseMud = Number(c.mud_db || 0);
  mudFilter.type = "peaking"; mudFilter.frequency.value = 320; mudFilter.Q.value = 1.4;
  mudFilter.gain.value = Number($("d-sl-mud")?.value ?? baseMud) - baseMud;
  const presFilter = ctx.createBiquadFilter();
  const basePres = Number(c.presence_db || 0);
  presFilter.type = "highshelf"; presFilter.frequency.value = 3000;
  presFilter.gain.value = Number($("d-sl-pres")?.value ?? basePres) - basePres;
  const deessFilter = ctx.createBiquadFilter();
  const baseDeess = Number(c.deesser || 0);
  deessFilter.type = "peaking"; deessFilter.frequency.value = 7200; deessFilter.Q.value = 2.2;
  deessFilter.gain.value = -(Number($("d-sl-deess")?.value ?? baseDeess) - baseDeess) * 6.0;
  masterGain.gain.value = mainAudio.volume;
  ctx.createMediaElementSource(vocAudio).connect(mudFilter).connect(presFilter).connect(deessFilter).connect(vocGain).connect(masterGain);
  ctx.createMediaElementSource(instAudio).connect(instGain).connect(masterGain);
  let backAudio = null, backGain = null;
  if (c.has_backing && c.backing_url) {
    backAudio = new Audio(c.backing_url); backAudio.preload = "auto";
    backGain = ctx.createGain();
    const bVal = Number($("d-sl-back")?.value ?? c.backing_gain_db ?? 0);
    backGain.gain.value = bVal <= -23.5 ? 0 : Math.pow(10, bVal / 20);
    ctx.createMediaElementSource(backAudio).connect(backGain).connect(masterGain);
  }
  masterGain.connect(ctx.destination);
  vocGain.gain.value = Math.pow(10, Number($("d-sl-voc")?.value ?? c.vocal_gain_db ?? 0) / 20);
  instGain.gain.value = Math.pow(10, Number($("d-sl-inst")?.value ?? c.inst_gain_db ?? 0) / 20);
  state.activeMixer = { id: c.id, ctx, vocAudio, instAudio, backAudio, vocGain, instGain, backGain, mudFilter, baseMud, presFilter, basePres, deessFilter, baseDeess, masterGain };
  const end = () => { if (state.activeMixer && state.activeMixer.id === c.id) stopActiveMixer(); };
  vocAudio.addEventListener("loadedmetadata", syncMixerSeek);
  vocAudio.addEventListener("timeupdate", syncMixerSeek);
  vocAudio.addEventListener("ended", end); instAudio.addEventListener("ended", end);
  if (backAudio) backAudio.addEventListener("ended", end);
  return state.activeMixer;
}

export function initDetailMixer() {
  $("detail-panel").addEventListener("input", (e) => {
    const id = e.target.id;
    if (!id || !id.startsWith("d-sl-")) return;
    if (id === "d-sl-seek") {
      const t = Number(e.target.value) || 0;
      const cur = $("d-mix-cur"); if (cur) cur.textContent = fmtSec(t);
      if (state.activeMixer && state.activeMixer.id === state.selectedCoverId) {
        state.activeMixer.vocAudio.currentTime = t;
        state.activeMixer.instAudio.currentTime = t;
        if (state.activeMixer.backAudio) state.activeMixer.backAudio.currentTime = t;
      }
      return;
    }
    const k = id.slice(5), val = Number(e.target.value) || 0;
    const lbl = $(`d-lbl-${k}`);
    if (lbl) {
      lbl.textContent = k === "rev" || k === "dly" ? val.toFixed(2)
        : k === "lc" ? (val <= 0 ? _tr("detail.mixOff") : `${val} Hz`)
        : k === "comp" || k === "deess" || k === "gate" || k === "duck" ? `${Math.round(val * 100)}%`
        : (k === "back" && val <= -23.5 ? _tr("detail.mixMute") : fmtDb(val));
    }
    if (state.activeMixer && state.activeMixer.id === state.selectedCoverId) {
      if (k === "voc" || k === "inst") (k === "voc" ? state.activeMixer.vocGain : state.activeMixer.instGain).gain.value = Math.pow(10, val / 20);
      else if (k === "back" && state.activeMixer.backGain) state.activeMixer.backGain.gain.value = val <= -23.5 ? 0 : Math.pow(10, val / 20);
      else if (k === "mud" && state.activeMixer.mudFilter) state.activeMixer.mudFilter.gain.value = val - state.activeMixer.baseMud;
      else if (k === "pres" && state.activeMixer.presFilter) state.activeMixer.presFilter.gain.value = val - state.activeMixer.basePres;
      else if (k === "deess" && state.activeMixer.deessFilter) state.activeMixer.deessFilter.gain.value = -(val - state.activeMixer.baseDeess) * 6.0;
    }
    const badge = $("mixer-adv-count");
    if (badge) {
      const n = ["deess", "gate", "mud", "lc", "comp", "dly"].filter((ak) => {
        const el = $(`d-sl-${ak}`);
        return el && Math.abs(Number(el.value) || 0) > 0.001;
      }).length;
      badge.textContent = String(n);
      badge.style.display = n ? "" : "none";
    }
  });

  $("detail-panel").addEventListener("wheel", (e) => {
    const el = e.target;
    if (!el.id?.startsWith("d-sl-") || el.id === "d-sl-seek") return;
    e.preventDefault();
    const step = Number(el.step) || 0.1, min = Number(el.min), max = Number(el.max);
    const next = Math.max(min, Math.min(max, Number((Number(el.value) + (e.deltaY < 0 ? step : -step)).toFixed(4))));
    if (next !== Number(el.value)) { el.value = String(next); el.dispatchEvent(new Event("input", { bubbles: true })); }
  }, { passive: false });

  $("detail-panel").addEventListener("dblclick", async (e) => {
    const el = e.target;
    if (el.id?.startsWith("d-sl-") && el.id !== "d-sl-seek") {
      const d = MIX_DEFAULTS[el.id.slice(5)];
      if (d !== undefined) { el.value = d; el.dispatchEvent(new Event("input", { bubbles: true })); }
      return;
    }
    const line = el.closest(".lyric-line[data-seek]");
    if (!line || !state.selectedCoverId || !mainAudio.duration) return;
    const lineT = Number(line.dataset.seek);
    const nextCal = Math.round((loadLyricCal(state.selectedCoverId) + (mainAudio.currentTime - lineT)) * 10) / 10;
    saveLyricCal(state.selectedCoverId, nextCal);
    await loadLyrics(state.selectedCoverId);
    renderDetailDrawer();
    showToast(_tr("toast.calSaved", { val: (nextCal >= 0 ? "+" : "") + nextCal.toFixed(1) }), "ok");
  });

  $("detail-panel").addEventListener("change", async (e) => {
    if (e.target.id !== "detail-title-input" || !state.selectedCoverId) return;
    const nt = e.target.value.trim();
    const c = state.covers.find((x) => x.id === state.selectedCoverId);
    if (!nt || !c || nt === c.title) { if (c) e.target.value = c.title; return; }
    try {
      await api(`/api/studio/rvc/covers/${encodeURIComponent(c.id)}/rename`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: nt }) });
      c.title = nt; renderCovers(); syncPlayerUI(); showToast(_tr("toast.titleSaved"), "ok");
    } catch (err) { showToast(err.message, "err"); }
  });

  $("detail-panel").addEventListener("keydown", (e) => {
    if (e.target.id === "detail-title-input" && e.key === "Enter") e.target.blur();
  });

  $("detail-panel").addEventListener("pointerdown", (e) => {
    if (e.target.id !== "detail-lyrics-resize") return;
    const box = $("detail-cover-box");
    if (!box) return;
    e.preventDefault();
    const startY = e.clientY, startH = box.getBoundingClientRect().height;
    const panelH = $("detail-in")?.clientHeight || window.innerHeight;
    const maxH = Math.max(260, Math.round(panelH * 0.85));
    state.lyricsExpanded = false;
    box.classList.remove("expanded");
    box.classList.add("resizing");
    e.target.setPointerCapture?.(e.pointerId);
    const move = (ev) => {
      state.lyricBoxHeight = Math.max(180, Math.min(maxH, Math.round(startH + (ev.clientY - startY))));
      box.style.height = `${state.lyricBoxHeight}px`;
    };
    const up = () => {
      box.classList.remove("resizing");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });

  $("cover-upload-input").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !state.selectedCoverId) return;
    try {
      const res = await fetch(`/api/studio/rvc/covers/${encodeURIComponent(state.selectedCoverId)}/cover`, {
        method: "POST", headers: { "X-Filename": encodeURIComponent(f.name) }, body: f,
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || _tr("toast.uploadErr"));
      const c = state.covers.find((x) => x.id === state.selectedCoverId); if (c) c._cv = Date.now();
      showToast(_tr("toast.coverUpdated"), "ok"); renderCovers(); renderDetailDrawer(); syncPlayerUI();
    } catch (err) { showToast(err.message, "err"); }
  });
}
