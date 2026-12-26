// Main entry point: prefs, navigation, library/model rendering, job polling, and global events.
import {
  $, esc, _tr, api, uploadFile, downloadCoverAudio, fmtSec, fmtClock, fmtShortPitch, fmtRange, coverDay,
  getCoverUrl, loadLyricCal, saveLyricCal, askConfirm, closeConfirm, showToast,
  STORE_KEY, PREF_IDS, CONV_PRESETS, MIX_DEFAULTS,
  PLAY_SVG, PAUSE_SVG, LIKE_SVG, DOWNLOAD_SVG, MORE_SVG,
  mainAudio, recState, state,
} from "./state.js";
import { drawWaveform, loadWaveform, loadLyrics, syncPlayerUI, stepCover, initPlayerLyrics } from "./player-lyrics.js";
import {
  selectCover, renderDetailDrawer, releaseAudioEl, stopActiveMixer,
  getOrCreateMixer, initDetailMixer,
} from "./detail-mixer.js";
import {
  addTrainFiles, clearRecTakes, getTrainActiveMedia, refreshRecDevices,
  renderTrainChips, revokeTrainItem, stopTrainPreview, toggleRecording,
  closeRecModal, renderRecModal, initRecorder,
} from "./recorder.js";
import {
  openCtxMenu, openDlMenu, closeDlMenu, closeSettingsModal, closeMergeModal, renderMergeModal,
  syncSettingsMicTestBtn, initModals,
} from "./modals.js";
import {
  initImmersivePlayer, openImmersive, closeImmersive, syncImmersiveUI,
} from "./immersive-player.js";

export function savePrefs() {
  if (state.restoringPrefs) return;
  try {
    const data = {
      tab: state.activeTab, preset: state.activePreset, view: state.viewMode,
      railCollapsed: $("left-rail").classList.contains("collapsed"),
      sortMode: state.sortMode,
    };
    for (const id of PREF_IDS) {
      const el = $(id);
      if (el) data[id] = el.type === "checkbox" ? el.checked : el.value;
    }
    if (data["conv-model"]) state.savedModelId = data["conv-model"];
    else if (state.savedModelId) data["conv-model"] = state.savedModelId;
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
  } catch {}
}

function loadPrefs() {
  try {
    const data = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (!data) return;
    state.restoringPrefs = true;
    for (const id of PREF_IDS) {
      const el = $(id);
      if (!el || !(id in data)) continue;
      if (el.type === "checkbox") el.checked = Boolean(data[id]);
      else el.value = String(data[id] ?? "");
    }
    if (data["conv-model"]) state.savedModelId = String(data["conv-model"]);
    if (data.view === "grid" || data.view === "list") setViewMode(data.view);
    if (data.railCollapsed) $("left-rail").classList.add("collapsed");
    if (data.sortMode === "oldest" || data.sortMode === "title" || data.sortMode === "newest") {
      state.sortMode = data.sortMode;
      $("lib-sort").value = state.sortMode;
    }
    if (data.preset && CONV_PRESETS[data.preset]) setPresetUI(data.preset);
    else if (data.preset === "custom") setPresetUI("custom");
    [["conv-reverb","val-reverb"],["conv-gain","val-gain"],["conv-index","val-index"],["conv-protect","val-protect"]]
      .forEach(([id, out]) => { $(out).textContent = $(id).value; });
    syncPitchOptions();
    if (data.tab === "train" || data.tab === "convert") switchTab(data.tab);
  } catch {} finally { state.restoringPrefs = false; }
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".seg-tab[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".rail-btn[data-nav]").forEach((b) => b.classList.toggle("active", b.dataset.nav === tab));
  $("pane-convert").hidden = tab !== "convert";
  $("pane-train").hidden = tab !== "train";
  $("covers-list").hidden = tab !== "convert";
  $("models-list").hidden = tab !== "train";
  $("lib-heading").textContent = _tr(tab === "train" ? "lib.modelsHeading" : "lib.coversHeading");
  $("btn-primary-act").textContent = _tr(tab === "train" ? "btn.startTrain" : "btn.startConvert");
  syncPrimaryBtnState();
  updateLibCount();
  savePrefs();
}

function resetTrainPanel() {
  $("train-name").value = "";
  $("train-epochs").value = "0";
  $("train-skip-vocal-sep").checked = false;
  $("train-no-karaoke").checked = false;
  $("train-no-dereverb").checked = false;
  $("train-files").value = "";
  stopTrainPreview();
  for (const item of state.trainFiles) revokeTrainItem(item);
  state.trainFiles = [];
  renderTrainChips();
  if (!recState.recording) {
    clearRecTakes();
    recState.seg = 0;
    renderRecModal();
  }
  savePrefs();
}

export function setDetailOpen(open, persist = true) {
  state.detailOpen = Boolean(open);
  $("detail-panel").classList.toggle("open", state.detailOpen);
  $("bar-detail").classList.toggle("active", state.detailOpen);
  if (persist) savePrefs();
}

function setViewMode(mode) {
  state.viewMode = mode;
  $("covers-list").classList.toggle("grid-view", mode === "grid");
  $("btn-view-list").classList.toggle("active", mode === "list");
  $("btn-view-grid").classList.toggle("active", mode === "grid");
  savePrefs();
}

function updateLibCount() {
  $("lib-count").textContent = state.activeTab === "train"
    ? _tr("lib.countModels", { n: state.models.length })
    : _tr("lib.countCovers", { n: state.covers.length });
}

function syncPrimaryBtnState() {
  const btn = $("btn-primary-act");
  const hint = $("primary-act-hint");
  const idleLabel = state.activeTab === "train" ? _tr("btn.startTrain") : _tr("btn.startConvert");
  let reason = "";
  if (!state.venvReady) reason = _tr("hint.missingVenv");
  else if (!state.weightsReady) reason = _tr("hint.missingWeights");
  else if (state.activeTab === "train" && !state.srReady) reason = _tr("hint.noTrainBase");
  btn.disabled = state.busy || Boolean(reason);
  btn.classList.toggle("is-busy", state.busy);
  btn.innerHTML = state.busy ? `<span class="btn-spinner" aria-hidden="true"></span><span>${esc(_tr("btn.busy"))}</span>` : esc(idleLabel);
  if (hint) {
    hint.hidden = state.busy || !reason;
    hint.textContent = reason;
  }
}

function bindDrop(dropEl, inputEl, onFiles) {
  dropEl.addEventListener("click", () => inputEl.click());
  inputEl.addEventListener("change", () => { if (inputEl.files.length) onFiles([...inputEl.files]); inputEl.value = ""; });
  ["dragenter","dragover"].forEach((ev) => dropEl.addEventListener(ev, (e) => { e.preventDefault(); dropEl.classList.add("over"); }));
  ["dragleave","drop"].forEach((ev) => dropEl.addEventListener(ev, (e) => { e.preventDefault(); dropEl.classList.remove("over"); }));
  dropEl.addEventListener("drop", (e) => { const f = [...(e.dataTransfer?.files || [])]; if (f.length) onFiles(f); });
}

function updateRailModelLabel() {
  const m = state.models.find((x) => x.id === $("conv-model").value);
  $("rail-model-name").textContent = m ? m.name : _tr("nav.noModel");
  $("rail-model-sub").textContent = m ? `${Math.round((m.sr || 40000) / 1000)}k · ${fmtShortPitch(m.median_f0_hz) || (m.base_model || _tr("nav.modelReady"))}` : _tr("nav.noModelSub");
}

function updateRangeHint() {
  const hint = $("range-hint"), applyBtn = $("btn-apply-pitch");
  state.suggestedPitch = null;
  applyBtn.hidden = true;
  const m = state.models.find((x) => x.id === $("conv-model").value);
  if (!m) { hint.textContent = _tr("convert.rangeSelectModel"); return; }
  const mLead = fmtRange(m.f0_p05_hz, m.median_f0_hz, m.f0_p95_hz, true);
  if (!state.songRange || !(state.songRange.f0_p50_hz > 40)) {
    hint.textContent = `${mLead ? _tr("convert.rangeModelLabel", { range: mLead }) : _tr("convert.rangeModelUnlabeled")} · ${_tr("convert.rangeClickAnalyze")}`;
    return;
  }
  const sText = fmtRange(state.songRange.f0_p05_hz, state.songRange.f0_p50_hz, state.songRange.f0_p95_hz);
  if (!(m.median_f0_hz > 40)) { hint.textContent = _tr("convert.rangeSongUnlabeled", { range: sText }); return; }
  const shift = Math.max(-12, Math.min(12, Math.round(12 * Math.log2(m.median_f0_hz / state.songRange.f0_p50_hz))));
  state.suggestedPitch = Math.abs(shift) <= 1 ? 0 : shift;
  hint.textContent = _tr("convert.rangeSuggest", { range: sText, shift: state.suggestedPitch === 0 ? _tr("convert.pitchOriginal") : _tr("convert.semitones", { val: (state.suggestedPitch > 0 ? "+" : "") + state.suggestedPitch }) });
  applyBtn.hidden = false;
}

export function renderModels() {
  const sel = $("conv-model"), prev = sel.value;
  if (!state.models.length) {
    sel.innerHTML = `<option value="">${esc(_tr("convert.noModelOpt"))}</option>`;
  } else {
    sel.innerHTML = state.models.map((m) => `<option value="${esc(m.id)}">${esc(m.name)} · ${Math.round((m.sr || 40000) / 1000)}K${fmtShortPitch(m.median_f0_hz) ? " · " + fmtShortPitch(m.median_f0_hz) : ""}</option>`).join("");
    const preferred = prev || state.savedModelId;
    sel.value = preferred && state.models.some((m) => m.id === preferred) ? preferred : state.models[0].id;
    state.savedModelId = sel.value;
  }
  updateRailModelLabel();
  updateRangeHint();

  const q = state.searchQ.toLowerCase();
  const filtered = state.models.filter((m) => !q || m.name.toLowerCase().includes(q));
  $("models-list").innerHTML = filtered.length ? filtered.map((m) => {
    const mergeRecipe = m.source === "merged" && Array.isArray(m.merged_from) && m.merged_from.length
      ? m.merged_from.map((r) => `${r.name} ${Math.round(Number(r.ratio || 0))}%`).join(" + ")
      : "";
    const parts = [
      m.source === "merged"
        ? (mergeRecipe ? _tr("lib.modelMergedWith", { recipe: mergeRecipe }) : _tr("lib.modelMerged"))
        : (m.source === "imported" ? _tr("lib.modelImported") : _tr("lib.modelEpochs", { n: m.epochs || "--" })),
      `${Math.round((m.sr || 40000) / 1000)}k`,
      m.base_model ? _tr("lib.modelBase", { name: m.base_model }) : "",
      m.clean_vocal_seconds > 0 ? _tr("lib.modelDry", { sec: fmtSec(m.clean_vocal_seconds) }) : "",
      fmtRange(m.f0_p05_hz, m.median_f0_hz, m.f0_p95_hz, true),
      m.has_index ? _tr("lib.modelHasIndex") : "",
    ].filter(Boolean).join(" · ");
    return `<div class="model-item">
      <div class="model-item-main">
        <div class="song-title">${esc(m.name)}</div>
        <div class="song-meta">${esc(parts)}</div>
      </div>
      <div class="song-acts">
        <button class="btn sm primary" data-use="${esc(m.id)}">${esc(_tr("btn.useModel"))}</button>
        <button class="btn sm danger" data-del-model="${esc(m.id)}">${esc(_tr("btn.delete"))}</button>
      </div>
    </div>`;
  }).join("") : `<div class="empty">${esc(_tr("lib.emptyModels"))}</div>`;
}

export function getFilteredCovers() {
  const q = state.searchQ.toLowerCase();
  const list = state.covers.filter((c) => {
    if (state.likedOnly && !c.liked) return false;
    if (state.filterModelId && c.model_id !== state.filterModelId) return false;
    return !q || `${c.title} ${c.model_name}`.toLowerCase().includes(q);
  });
  if (state.sortMode === "oldest") return [...list].sort((a, b) => Number(a.created_at || 0) - Number(b.created_at || 0));
  if (state.sortMode === "title") return [...list].sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "zh-CN"));
  return [...list].sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
}

function syncLikedFilterUI() {
  $("quick-liked").classList.toggle("active", state.likedOnly);
  $("flt-liked-only").checked = state.likedOnly;
}

export function renderCovers() {
  const filtered = getFilteredCovers();
  syncLikedFilterUI();
  $("filter-dot").hidden = !(state.filterModelId || state.sortMode !== "newest" || state.likedOnly);
  if (!filtered.length) {
    if (!state.covers.length && !state.models.length && !state.likedOnly && !state.searchQ && !state.filterModelId) {
      $("covers-list").innerHTML = `<div class="onboard-card">
        <h3>${esc(_tr("onboard.title"))}</h3>
        <p>${esc(_tr("onboard.desc"))}</p>
        <div class="onboard-acts">
          <button type="button" class="btn primary" id="btn-onboard-import">${esc(_tr("onboard.step1Import"))}</button>
          <button type="button" class="btn" id="btn-onboard-train">${esc(_tr("onboard.step1Train"))}</button>
        </div>
        <div class="onboard-note">${esc(_tr("onboard.disclaimer"))}</div>
      </div>`;
      $("btn-onboard-import")?.addEventListener("click", () => {
        switchTab("train");
        const det = document.querySelector("#pane-train details");
        if (det) { det.open = true; det.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
      });
      $("btn-onboard-train")?.addEventListener("click", () => {
        switchTab("train");
        $("train-name")?.focus();
      });
      return;
    }
    $("covers-list").innerHTML = `<div class="empty">${esc(_tr(state.likedOnly ? "lib.emptyLiked" : "lib.emptyCovers"))}</div>`;
    return;
  }
  let html = "", lastDay = "";
  for (const c of filtered) {
    const day = coverDay(c.created_at);
    if (state.viewMode === "list" && state.sortMode !== "title" && day !== lastDay) {
      html += `<div class="day-pill">${esc(day)}</div>`;
      lastDay = day;
    }
    const sel = c.id === state.selectedCoverId ? "selected" : "";
    const isPlaying = state.playing && state.selectedCoverId === c.id;
    const pitch = c.pitch_shift > 0 ? `+${c.pitch_shift}` : `${c.pitch_shift}`;
    const rng = fmtRange(c.song_f0_p05_hz, c.song_f0_p50_hz, c.song_f0_p95_hz);
    html += `<div class="song-item ${sel} ${isPlaying ? "playing" : ""}" data-cid="${esc(c.id)}">
      <div class="cover-wrap">
        <img src="${esc(getCoverUrl(c))}" alt="" loading="lazy" onerror="this.src='/covers/studio.webp'">
        <span class="dur-badge">${fmtSec(c.duration_seconds)}</span>
        <div class="play-overlay" data-play-cid="${esc(c.id)}" title="${esc(_tr(isPlaying ? "player.pause" : "player.play"))}">${isPlaying ? PAUSE_SVG : PLAY_SVG}</div>
      </div>
      <div class="song-info">
        <div class="song-title">${esc(c.title)}</div>
        <div class="song-meta">${esc(c.model_name || _tr("lib.unknownModel"))} · ${esc(_tr("lib.pitchMeta", { pitch }))}</div>
        <div class="song-tags">
          ${rng ? `<span class="tag accent">${esc(rng)}</span>` : ""}
          ${c.has_lyrics ? `<span class="tag ok">${esc(_tr("lib.hasLyrics"))}</span>` : ""}
        </div>
      </div>
      <div class="song-actions-col">
        <button type="button" class="icon-only hover-only-act" data-menu-cid="${esc(c.id)}" title="${esc(_tr("lib.moreActs"))}">${MORE_SVG}</button>
        <div class="song-actions-row">
          <button type="button" class="icon-only hover-only-act" data-dl-cid="${esc(c.id)}" title="${esc(_tr("ctx.download"))}">${DOWNLOAD_SVG}</button>
          <button type="button" class="icon-only hover-only-act like-btn ${c.liked ? "active" : ""}" data-like-cid="${esc(c.id)}" title="${esc(_tr(c.liked ? "lib.unlike" : "lib.like"))}">${LIKE_SVG}</button>
        </div>
      </div>
    </div>`;
  }
  $("covers-list").innerHTML = html;
  syncImmersiveUI();
}

export async function toggleLike(id) {
  const c = state.covers.find((x) => x.id === id);
  if (!c) return;
  const next = !c.liked;
  c.liked = next;
  renderCovers();
  try {
    await api(`/api/studio/rvc/covers/${encodeURIComponent(id)}/like`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ liked: next }) });
  } catch (err) {
    c.liked = !next;
    renderCovers();
    showToast(err.message, "err");
  }
}

function setPresetUI(key) {
  state.activePreset = key;
  document.querySelectorAll("#conv-presets .preset").forEach((b) => b.classList.toggle("active", b.dataset.preset === key));
  $("conv-preset-hint").textContent = CONV_PRESETS[key] ? _tr(CONV_PRESETS[key].hintKey) : _tr("preset.customHint");
}

function applyConvPreset(key) {
  const p = CONV_PRESETS[key]; if (!p) return;
  $("conv-index").value = String(p.index); $("val-index").textContent = String(p.index);
  $("conv-protect").value = String(p.protect); $("val-protect").textContent = String(p.protect);
  $("conv-reverb").value = String(p.reverb); $("val-reverb").textContent = String(p.reverb);
  $("conv-gain").value = String(p.gain); $("val-gain").textContent = String(p.gain);
  $("conv-no-karaoke").checked = p.noKaraoke;
  setPresetUI(key); savePrefs();
}

function syncPresetFromInputs() {
  const hit = Object.keys(CONV_PRESETS).find((k) => {
    const p = CONV_PRESETS[k];
    return p.index === Number($("conv-index").value) && p.protect === Number($("conv-protect").value)
      && p.reverb === Number($("conv-reverb").value) && p.gain === Number($("conv-gain").value)
      && p.noKaraoke === $("conv-no-karaoke").checked;
  });
  setPresetUI(hit || "custom");
}

function syncPitchOptions(autoCross = false) {
  const sel = $("conv-pitch"), autoOpt = sel.querySelector('option[value="auto"]');
  const isCross = $("conv-cross-gender").value !== "off";
  autoOpt.hidden = !isCross; autoOpt.disabled = !isCross;
  if (!isCross && sel.value === "auto") sel.value = "0";
  else if (isCross && autoCross && sel.value === "0") sel.value = "auto";
  $("conv-pitch-custom-wrap").hidden = sel.value !== "custom";
}

function hasAvailableBaseForSr() {
  const bases = window._pretrainedBases; if (!bases) return true;
  const srTag = Number($("train-sr").value) === 48000 ? "48k" : "40k";
  return Object.values(bases).some((m) => Boolean(m && m[srTag]));
}

function syncOptionalModelBadges() {
  const sep = window._sepModels || {};
  const bases = window._pretrainedBases || {};
  const tagTxt = ` (${_tr("opt.notDownloaded")})`;
  const markOpt = (selId, checkFn) => {
    const sel = $(selId); if (!sel) return false;
    let selectedMissing = false;
    for (const opt of sel.options) {
      const baseTxt = opt.dataset.i18n ? _tr(opt.dataset.i18n) : (opt.dataset.baseLabel || opt.textContent);
      opt.dataset.baseLabel = baseTxt;
      const missing = !checkFn(opt.value);
      opt.textContent = missing ? baseTxt + tagTxt : baseTxt;
      if (opt.selected && missing) selectedMissing = true;
    }
    return selectedMissing;
  };
  const kmMissing = markOpt("conv-karaoke-model", (v) => !sep.karaoke || Boolean(sep.karaoke[v]));
  const dmMissing = markOpt("conv-dereverb-model", (v) => !sep.dereverb || Boolean(sep.dereverb[v]));
  if ($("btn-dl-sep-opt")) $("btn-dl-sep-opt").hidden = !(kmMissing || dmMissing) || !state.venvReady || state.busy;

  const srTag = Number($("train-sr").value) === 48000 ? "48k" : "40k";
  const baseMissing = markOpt("train-base", (v) => {
    if (v === "auto") return Object.values(bases).some((m) => Boolean(m && m[srTag]));
    return !bases[v] || Boolean(bases[v][srTag]);
  });
  if ($("btn-dl-base-opt")) $("btn-dl-base-opt").hidden = !baseMissing || !state.venvReady || state.busy;
}

export async function refreshLists() {
  const [mRes, cRes] = await Promise.all([api("/api/studio/rvc/models"), api("/api/studio/rvc/covers")]);
  state.models = mRes.models || [];
  state.covers = cRes.covers || [];
  const fm = $("lib-filter-model");
  if (fm) {
    const prev = state.filterModelId;
    fm.innerHTML = `<option value="">${esc(_tr("lib.allModels"))}</option>` + state.models.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("");
    fm.value = state.models.some((m) => m.id === prev) ? prev : "";
    state.filterModelId = fm.value;
  }
  updateLibCount();
  renderModels();
  renderCovers();
  if (state.selectedCoverId && state.covers.some((c) => c.id === state.selectedCoverId)) {
    loadWaveform(state.selectedCoverId);
    await loadLyrics(state.selectedCoverId);
  }
  renderDetailDrawer();
  syncPlayerUI(false, false);
}

function sysColor(pct) { return pct >= 90 ? "var(--danger)" : pct >= 70 ? "var(--warn)" : "var(--ok)"; }

function renderSystemStats(sys) {
  if (!sys) return;
  const setM = (id, pct, txt) => {
    $(`sys-${id}-val`).textContent = txt;
    const bar = $(`sys-${id}-bar`);
    bar.style.width = typeof pct === "number" ? `${Math.max(0, Math.min(100, pct)).toFixed(1)}%` : "0%";
    if (typeof pct === "number") bar.style.backgroundColor = sysColor(pct);
  };
  setM("cpu", sys.cpu_pct, typeof sys.cpu_pct === "number" ? `${sys.cpu_pct.toFixed(1)}%` : _tr("status.sampling"));
  setM("ram", sys.ram_pct, typeof sys.ram_used_gb === "number" ? `${sys.ram_used_gb.toFixed(1)}/${sys.ram_total_gb.toFixed(1)}G` : "--");
  const g = sys.gpu;
  if (g && typeof g.vram_pct === "number") {
    setM("vram", g.vram_pct, `${g.vram_used_gb.toFixed(1)}/${g.vram_total_gb.toFixed(1)}G (${Math.round(g.vram_pct)}%)`);
    $("env-lbl").textContent = state.envReady ? `${_tr("status.ready")} · VRAM ${Math.round(g.vram_pct)}%` : _tr("nav.statusMissing");
  } else {
    setM("vram", null, _tr("status.unavailable"));
    $("env-lbl").textContent = state.envReady ? _tr("nav.statusReady") : _tr("nav.statusMissing");
  }
}

function renderJobTimer() {
  const el = $("job-time"); if (!el || $("job-box").hidden) return;
  if (state.jobTimer.active) {
    const dt = state.jobTimer.syncedAt ? Math.max(0, (Date.now() - state.jobTimer.syncedAt) / 1000) : 0;
    el.textContent = _tr("job.elapsed", { time: fmtClock(state.jobTimer.elapsed + dt) }) + (state.jobTimer.eta !== null ? _tr("job.eta", { time: fmtClock(Math.max(1, state.jobTimer.eta - dt)) }) : "");
  } else el.textContent = state.jobTimer.elapsed > 0 ? _tr("job.total", { time: fmtClock(state.jobTimer.elapsed) }) : "";
}

export async function pollStatus() {
  try {
    const st = await api("/api/studio/rvc/status");
    state.venvReady = Boolean(st.venv_ready);
    state.weightsReady = Boolean(st.weights_ready);
    state.envReady = Boolean(st.ready);
    $("env-dot").className = "dot " + (state.envReady ? "ok" : "warn");
    $("btn-install").hidden = state.weightsReady || !state.venvReady;
    $("pop-env-tag").textContent = state.envReady ? _tr("status.ready") : _tr("status.missing");
    $("pop-env-tag").className = "tag " + (state.envReady ? "ok" : "warn");
    if ($("sys-rt-val")) $("sys-rt-val").textContent = state.venvReady ? _tr("status.ok") : _tr("status.notInstalled");
    if ($("sys-cw-val")) $("sys-cw-val").textContent = state.weightsReady ? _tr("status.ok") : _tr("status.missingCount", { n: (st.missing_weights || []).length });
    if ($("sys-tb-val")) $("sys-tb-val").textContent = st.train_ready ? _tr("status.ok") : _tr("status.notInstalled");
    if ($("sys-missing-list")) {
      const miss = st.missing_weights || [];
      $("sys-missing-list").hidden = !miss.length;
      $("sys-missing-list").textContent = miss.length ? _tr("status.missingList", { list: miss.join(", ") }) : "";
    }
    renderSystemStats(st.system);
    if (st.separator_models) window._sepModels = st.separator_models;
    if (st.pretrained_bases) { window._pretrainedBases = st.pretrained_bases; state.srReady = hasAvailableBaseForSr(); }
    const job = st.job || {};
    state.busy = Boolean(job.active);
    syncPrimaryBtnState();
    syncOptionalModelBadges();
    const showBox = state.busy || Boolean(job.error) || Boolean(job.warning) || (job.finished_at && job.progress >= 1);
    $("job-box").hidden = !showBox;
    if (showBox) {
      const kMap = { train: _tr("job.train"), convert: _tr("job.convert"), install: _tr("job.install"), analyze: _tr("job.analyze") };
      const pct = Math.round(Math.max(0, Math.min(1, Number(job.progress) || 0)) * 100);
      $("job-title").textContent = (kMap[job.kind] || _tr("job.generic")) + _tr(state.busy ? "job.running" : job.error ? "job.failed" : "job.done");
      $("job-msg").textContent = job.message || "";
      $("job-bar").style.width = `${pct}%`;
      $("job-pct").textContent = `${pct}%`;
      $("btn-cancel").hidden = !state.busy;
      $("job-warn").hidden = !job.warning; $("job-warn").textContent = job.warning || "";
      $("job-err").hidden = !job.error; $("job-err").textContent = job.error || "";
      state.jobTimer = { active: state.busy, elapsed: Number(job.elapsed_sec) || 0, eta: typeof job.eta_sec === "number" ? job.eta_sec : null, syncedAt: Date.now() };
      renderJobTimer();
    } else state.jobTimer.active = false;
    if (state.lastActive && !state.busy) {
      if (job.kind === "analyze" && !job.error && job.result) state.songRange = job.result;
      if (job.kind === "train" && !job.error) resetTrainPanel();
      await refreshLists();
      if (!job.error) showToast(_tr(job.kind === "convert" ? "toast.convertDone" : "toast.taskDone"), "ok");
    }
    state.lastActive = state.busy;

    const aj = st.align_job || {};
    const alignActive = Boolean(aj.active);
    const prevAlignId = state.alignJob?.cover_id || "";
    const alignChanged = alignActive !== state.lastAlignActive || aj.cover_id !== prevAlignId;
    state.alignJob = aj;
    if (state.lastAlignActive && !alignActive) {
      const doneId = aj.cover_id || prevAlignId;
      if (aj.stage === "done" && doneId) {
        delete state.lyricsCache[doneId];
        delete state.fiaCache[doneId];
        const c = state.covers.find((x) => x.id === doneId);
        if (c) c.has_lyrics = true;
        if (state.selectedCoverId === doneId) {
          await loadLyrics(doneId);
          if (state.heroMode === "edit") {
            const ta = $("lyrics-ta"); if (ta) ta.value = state.lyricsCache[doneId] || "";
          } else {
            state.heroMode = "lyrics";
          }
        }
        renderCovers();
        renderDetailDrawer();
        syncImmersiveUI();
        showToast(_tr("toast.alignDone"), "ok");
      } else if (aj.stage === "cancelled") {
        renderDetailDrawer();
        syncImmersiveUI();
        showToast(_tr("toast.alignCancelled"));
      } else if (aj.error) {
        renderDetailDrawer();
        syncImmersiveUI();
        showToast(_tr("toast.alignFail", { msg: aj.error }), "err");
      } else {
        renderDetailDrawer();
        syncImmersiveUI();
      }
    } else if (alignChanged) {
      renderDetailDrawer();
      syncImmersiveUI();
    }
    state.lastAlignActive = alignActive;
  } catch {}
}

// Global click delegation
document.addEventListener("click", async (e) => {
  if (!e.target.closest("#ctx-menu") && !e.target.closest("#dl-menu") && !e.target.closest("[data-menu-cid]") && !e.target.closest("[data-dl-cid]")) { $("ctx-menu").hidden = true; closeDlMenu(); }
  if (!e.target.closest("#status-pop") && !e.target.closest("#btn-status-pill")) $("status-pop").hidden = true;
  if (!e.target.closest(".filter-anchor")) $("filter-popover").classList.remove("open");

  if (e.target.closest("#detail-close")) return setDetailOpen(false);
  if (e.target.closest("#btn-lyric-expand")) {
    state.lyricsExpanded = !state.lyricsExpanded;
    state.lyricBoxHeight = 0;
    return renderDetailDrawer();
  }
  if (e.target.closest("#btn-import-lyrics")) return $("lyrics-import-input").click();

  const nav = e.target.closest(".rail-btn[data-nav]");
  if (nav) return switchTab(nav.dataset.nav);
  const tab = e.target.closest(".seg-tab[data-tab]");
  if (tab) return switchTab(tab.dataset.tab);

  const dlBtn = e.target.closest("[data-dl-cid]");
  if (dlBtn) return openDlMenu(dlBtn.dataset.dlCid, dlBtn);
  const likeBtn = e.target.closest("[data-like-cid]");
  if (likeBtn) return toggleLike(likeBtn.dataset.likeCid);
  const menuBtn = e.target.closest("[data-menu-cid]");
  if (menuBtn) {
    const r = menuBtn.getBoundingClientRect();
    return openCtxMenu(menuBtn.dataset.menuCid, r.left - 120, r.bottom + 4);
  }
  const playBtn = e.target.closest("[data-play-cid]");
  if (playBtn) {
    const id = playBtn.dataset.playCid;
    if (state.selectedCoverId === id && state.playing) { mainAudio.pause(); state.playing = false; renderCovers(); return syncPlayerUI(); }
    return selectCover(id, true);
  }
  const card = e.target.closest(".song-item[data-cid]");
  if (card) return selectCover(card.dataset.cid, card.dataset.cid !== state.selectedCoverId && state.playing);

  const useBtn = e.target.closest("[data-use]");
  if (useBtn) { $("conv-model").value = useBtn.dataset.use; updateRailModelLabel(); updateRangeHint(); savePrefs(); return switchTab("convert"); }
  const delM = e.target.closest("[data-del-model]");
  if (delM) {
    const id = delM.dataset.delModel;
    const m = state.models.find((x) => x.id === id);
    const ok = await askConfirm({
      title: _tr("modal.delModelTitle"),
      message: _tr("modal.delModelMsg", { name: m ? m.name : _tr("modal.delModelFallback") }),
      okText: _tr("modal.delModelOk"),
      requireText: "yes",
    });
    if (!ok) return;
    try { await api(`/api/studio/rvc/models/${encodeURIComponent(id)}`, { method: "DELETE" }); showToast(_tr("toast.modelDeleted"), "ok"); await refreshLists(); }
    catch (err) { showToast(err.message, "err"); }
    return;
  }

  const dlFmt = e.target.closest("[data-dl-fmt]");
  if (dlFmt) {
    const id = state.ctxCoverId;
    const fmt = dlFmt.dataset.dlFmt;
    closeDlMenu();
    $("ctx-menu").hidden = true;
    const c = state.covers.find((x) => x.id === id);
    if (c) downloadCoverAudio(c, "audio", fmt);
    return;
  }

  const ctx = e.target.closest("[data-ctx]");
  if (ctx) {
    const act = ctx.dataset.ctx, id = state.ctxCoverId;
    closeDlMenu();
    $("ctx-menu").hidden = true;
    const c = state.covers.find((x) => x.id === id);
    if (!c) return;
    if (act === "play") { state.activeStem = "mix"; selectCover(id, true); }
    else if (act === "vocals" || act === "inst") { state.activeStem = act; await selectCover(id, false); syncPlayerUI(true, true); }
    else if (act === "like") { toggleLike(id); }
    else if (act === "rename") {
      const nt = prompt(_tr("modal.renamePrompt"), c.title);
      if (nt && nt.trim()) {
        await api(`/api/studio/rvc/covers/${encodeURIComponent(id)}/rename`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: nt.trim() }) });
        showToast(_tr("toast.renamed"), "ok"); refreshLists();
      }
    } else if (act === "cover") { state.selectedCoverId = id; $("cover-upload-input").click(); }
    else if (act === "reset-cover") {
      await api(`/api/studio/rvc/covers/${encodeURIComponent(id)}/cover?reset=1`, { method: "POST" });
      c._cv = Date.now(); showToast(_tr("toast.coverReset"), "ok"); renderCovers(); renderDetailDrawer(); syncPlayerUI();
    } else if (act === "delete") {
      if (!(await askConfirm({ title: _tr("modal.delCoverTitle"), message: _tr("modal.delCoverMsg", { name: c.title }), okText: _tr("modal.delModelOk") }))) return;
      stopActiveMixer();
      await api(`/api/studio/rvc/covers/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (state.selectedCoverId === id) state.selectedCoverId = "";
      showToast(_tr("toast.deleted"), "ok"); await refreshLists();
    }
    return;
  }

  const hm = e.target.closest("[data-hmode]");
  if (hm) { state.heroMode = hm.dataset.hmode; renderDetailDrawer(); return; }
  const seekL = e.target.closest("[data-seek]");
  if (seekL) {
    const t = Number(seekL.dataset.seek);
    if (Number.isFinite(t)) {
      if (mainAudio.dataset.cid !== state.selectedCoverId) syncPlayerUI(true, false);
      mainAudio.currentTime = t;
      mainAudio.play().then(() => { state.playing = true; syncPlayerUI(); }).catch(() => {});
    }
    return;
  }
  const calBtn = e.target.closest("[data-cal]");
  if (calBtn && state.selectedCoverId) {
    const next = calBtn.dataset.cal === "reset" ? 0 : loadLyricCal(state.selectedCoverId) + Number(calBtn.dataset.cal);
    saveLyricCal(state.selectedCoverId, Math.round(next * 10) / 10);
    await loadLyrics(state.selectedCoverId);
    renderDetailDrawer();
    return;
  }
  if (e.target.id === "btn-change-cover") return $("cover-upload-input").click();
  if (e.target.id === "btn-save-lyrics" && state.selectedCoverId) {
    const text = $("lyrics-ta").value;
    await api(`/api/studio/rvc/covers/${encodeURIComponent(state.selectedCoverId)}/lyrics`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lyrics: text }) });
    state.lyricsCache[state.selectedCoverId] = text;
    const c = state.covers.find((x) => x.id === state.selectedCoverId); if (c) c.has_lyrics = Boolean(text.trim());
    await loadLyrics(state.selectedCoverId); state.heroMode = "lyrics"; renderCovers(); renderDetailDrawer();
    return showToast(_tr("toast.lyricsSaved"), "ok");
  }
  if (e.target.id === "btn-align-lyrics" && state.selectedCoverId) {
    if (state.alignJob?.active && state.alignJob.cover_id === state.selectedCoverId) {
      try { await api("/api/studio/rvc/lyrics/align/cancel", { method: "POST" }); showToast(_tr("toast.cancelSent")); pollStatus(); }
      catch (err) { showToast(err.message, "err"); }
      return;
    }
    const id = state.selectedCoverId;
    const text = ($("lyrics-ta")?.value ?? state.lyricsCache[id] ?? "").trim();
    if (!text) return showToast(_tr("toast.lyricsNeedText"), "err");
    e.target.disabled = true; e.target.textContent = _tr("detail.aligning");
    try {
      const res = await api(`/api/studio/rvc/covers/${encodeURIComponent(id)}/lyrics/align`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lyrics: text }),
      });
      state.alignJob = res.align_job || { active: true, cover_id: id, device_mode: "auto", stage: "aligning" };
      state.lastAlignActive = true;
      showToast(_tr(state.alignJob.device_mode === "cpu" ? "toast.aligningCpu" : "toast.aligning"));
      renderDetailDrawer();
      pollStatus();
    } catch (err) {
      showToast(_tr("toast.alignFail", { msg: err.message }), "err");
      e.target.disabled = false; e.target.textContent = _tr("detail.alignBtn");
    }
    return;
  }
  if (e.target.id === "btn-mix-play" && state.selectedCoverId) {
    const c = state.covers.find((x) => x.id === state.selectedCoverId); if (!c) return;
    mainAudio.pause(); state.playing = false; $("btn-play").innerHTML = PLAY_SVG;
    if (state.activeMixer && state.activeMixer.id === c.id && !state.activeMixer.vocAudio.paused) {
      state.activeMixer.vocAudio.pause(); state.activeMixer.instAudio.pause(); state.activeMixer.backAudio?.pause(); e.target.textContent = _tr("detail.mixerPlay"); return;
    }
    const m = getOrCreateMixer(c);
    if (m.ctx.state === "suspended") await m.ctx.resume();
    const seekVal = Number($("d-sl-seek")?.value || 0);
    if (m.vocAudio.paused && seekVal > 0 && Math.abs(m.vocAudio.currentTime - seekVal) > 0.25) {
      m.vocAudio.currentTime = seekVal;
    }
    m.instAudio.currentTime = m.vocAudio.currentTime;
    const plays = [m.vocAudio.play(), m.instAudio.play()];
    if (m.backAudio) { m.backAudio.currentTime = m.vocAudio.currentTime; plays.push(m.backAudio.play()); }
    await Promise.all(plays);
    e.target.textContent = _tr("detail.mixerPause"); return;
  }
  if (e.target.id === "btn-mix-reset") {
    Object.entries(MIX_DEFAULTS).forEach(([k, d]) => {
      const el = $(`d-sl-${k}`); if (el) { el.value = d; el.dispatchEvent(new Event("input", { bubbles: true })); }
    });
    return;
  }
  if (e.target.id === "btn-mix-save" && state.selectedCoverId) {
    const payload = { vocal_gain_db: Number($("d-sl-voc")?.value || 0), inst_gain_db: Number($("d-sl-inst")?.value || 0) };
    if ($("d-sl-back")) payload.backing_gain_db = Number($("d-sl-back").value);
    if ($("d-sl-rev")) payload.reverb = Number($("d-sl-rev").value);
    if ($("d-sl-pres")) payload.presence_db = Number($("d-sl-pres").value);
    if ($("d-sl-lc")) payload.lowcut_hz = Number($("d-sl-lc").value);
    if ($("d-sl-comp")) payload.comp = Number($("d-sl-comp").value);
    if ($("d-sl-dly")) payload.delay = Number($("d-sl-dly").value);
    if ($("d-sl-deess")) payload.deesser = Number($("d-sl-deess").value);
    if ($("d-sl-gate")) payload.gate = Number($("d-sl-gate").value);
    if ($("d-sl-mud")) payload.mud_db = Number($("d-sl-mud").value);
    if ($("d-sl-duck")) payload.ducking = Number($("d-sl-duck").value);
    e.target.disabled = true;
    if (state.activeMixer?.id === state.selectedCoverId) stopActiveMixer();
    if (mainAudio.dataset.cid === state.selectedCoverId) {
      releaseAudioEl(mainAudio); mainAudio.dataset.cid = ""; state.playing = false; $("btn-play").innerHTML = PLAY_SVG;
    }
    try {
      const res = await api(`/api/studio/rvc/covers/${encodeURIComponent(state.selectedCoverId)}/remix`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const c = state.covers.find((x) => x.id === state.selectedCoverId);
      if (c) { Object.assign(c, res); c._av = Date.now(); delete state.waveCache[c.id]; loadWaveform(c.id); syncPlayerUI(true, false); }
      showToast(_tr("toast.remixed"), "ok");
    } catch (err) { showToast(err.message, "err"); }
    finally { e.target.disabled = false; }
    return;
  }
});

// Global keyboard shortcuts
document.addEventListener("keydown", (e) => {
  const inAudioModal = !$("modal-record").hidden || !$("modal-settings").hidden;
  if (inAudioModal && (e.key === "F5" || e.code === "F5" || e.key === "BrowserRefresh" || e.key === "BrowserBack" || e.key === "BrowserForward" || e.key === "BrowserSearch" || e.key === "BrowserHome")) {
    e.preventDefault();
    return;
  }
  const tag = (e.target.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select" || e.target.isContentEditable) return;
  if (!$("modal-record").hidden) {
    if (e.code === "Space") { e.preventDefault(); toggleRecording(); return; }
    if (e.code === "Escape") {
      if (!$("modal-confirm").hidden) { closeConfirm(false); return; }
      if (recState.recording || recState.testing) return;
      closeRecModal();
      return;
    }
    return;
  }
  if (e.code === "Space") { e.preventDefault(); $("btn-play").click(); }
  else if (e.code === "ArrowLeft" && mainAudio.duration) { mainAudio.currentTime = Math.max(0, mainAudio.currentTime - 5); }
  else if (e.code === "ArrowRight" && mainAudio.duration) { mainAudio.currentTime = Math.min(mainAudio.duration, mainAudio.currentTime + 5); }
  else if (e.code === "ArrowUp") { e.preventDefault(); stepCover(-1); }
  else if (e.code === "ArrowDown") { e.preventDefault(); stepCover(1); }
  else if (e.code === "Escape") {
    if (!$("modal-confirm").hidden) { closeConfirm(false); return; }
    if (!$("modal-merge").hidden) { if (!state.mergeBusy) closeMergeModal(); return; }
    if (!$("modal-settings").hidden) { if (!state.settingsMicTesting) closeSettingsModal(); return; }
    if (state.immersiveOpen) { closeImmersive(); return; }
    $("modal-logs").hidden = true; $("ctx-menu").hidden = true; closeDlMenu(); $("status-pop").hidden = true; $("filter-popover").classList.remove("open"); clearInterval(state.logTimer);
  }
});

// Wire static bindings
bindDrop($("train-drop"), $("train-files"), (files) => addTrainFiles(files));
bindDrop($("conv-drop"), $("conv-file"), (files) => {
  state.convFile = files[0];
  state.songRange = null;
  $("conv-drop").classList.add("has-file");
  $("conv-file-title").textContent = state.convFile.name;
  $("conv-file-label").textContent = _tr("convert.fileSelected", { size: (state.convFile.size / 1048576).toFixed(1) });
  updateRangeHint();
});

$("btn-filter-pop").addEventListener("click", () => $("filter-popover").classList.toggle("open"));
$("quick-liked").addEventListener("click", () => { state.likedOnly = !state.likedOnly; renderCovers(); });
$("flt-liked-only").addEventListener("change", (e) => { state.likedOnly = e.target.checked; renderCovers(); });
$("lib-filter-model").addEventListener("change", (e) => { state.filterModelId = e.target.value; renderCovers(); });
$("lib-sort").addEventListener("change", (e) => { state.sortMode = e.target.value; savePrefs(); renderCovers(); });
$("btn-filter-reset").addEventListener("click", () => {
  state.filterModelId = ""; state.sortMode = "newest"; state.likedOnly = false;
  $("lib-filter-model").value = ""; $("lib-sort").value = "newest";
  savePrefs(); renderCovers();
});

$("btn-rail-toggle").addEventListener("click", () => { $("left-rail").classList.toggle("collapsed"); savePrefs(); });
$("btn-rail-model").addEventListener("click", () => switchTab("convert"));
$("btn-status-pill").addEventListener("click", () => { $("status-pop").hidden = !$("status-pop").hidden; });
$("btn-view-list").addEventListener("click", () => setViewMode("list"));
$("btn-view-grid").addEventListener("click", () => setViewMode("grid"));
$("btn-refresh").addEventListener("click", refreshLists);
$("lib-search").addEventListener("input", (e) => { state.searchQ = e.target.value.trim(); renderCovers(); renderModels(); });

document.querySelectorAll("#conv-presets .preset").forEach((b) => b.addEventListener("click", () => applyConvPreset(b.dataset.preset)));
[["conv-reverb","val-reverb"],["conv-gain","val-gain"],["conv-index","val-index"],["conv-protect","val-protect"]]
  .forEach(([id, out]) => $(id).addEventListener("input", () => { $(out).textContent = $(id).value; syncPresetFromInputs(); savePrefs(); }));
$("conv-model").addEventListener("change", () => { updateRailModelLabel(); updateRangeHint(); savePrefs(); });
$("conv-pitch").addEventListener("change", () => { $("conv-pitch-custom-wrap").hidden = $("conv-pitch").value !== "custom"; savePrefs(); });
$("conv-cross-gender").addEventListener("change", () => { syncPitchOptions(true); savePrefs(); });
$("train-sr").addEventListener("change", () => { state.srReady = hasAvailableBaseForSr(); syncPrimaryBtnState(); savePrefs(); });
$("btn-apply-pitch").addEventListener("click", () => {
  if (state.suggestedPitch === null) return;
  if (state.suggestedPitch === 0) { $("conv-pitch").value = "0"; $("conv-pitch-custom-wrap").hidden = true; }
  else { $("conv-pitch").value = "custom"; $("conv-pitch-custom").value = String(state.suggestedPitch); $("conv-pitch-custom-wrap").hidden = false; }
  savePrefs();
});

$("btn-analyze-song").addEventListener("click", async () => {
  if (!state.convFile) return showToast(_tr("toast.needSong"), "err");
  try {
    showToast(_tr("toast.uploadingAnalyze"));
    const uploadId = await uploadFile(state.convFile);
    await api("/api/studio/rvc/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ upload_id: uploadId, title: state.convFile.name.replace(/\.[^.]+$/, ""), no_karaoke: $("conv-no-karaoke").checked, karaoke_model: $("conv-karaoke-model").value }) });
    showToast(_tr("toast.analyzeStarted"), "ok"); pollStatus();
  } catch (err) { showToast(err.message, "err"); }
});

$("btn-primary-act").addEventListener("click", async () => {
  if (state.activeTab === "train") {
    const name = $("train-name").value.trim();
    if (!name) return showToast(_tr("toast.needModelName"), "err");
    if (!state.trainFiles.length) return showToast(_tr("toast.needRefSong"), "err");
    $("btn-primary-act").disabled = true;
    try {
      const uploadIds = [];
      for (const item of state.trainFiles) uploadIds.push(await uploadFile(getTrainActiveMedia(item).file));
      await api("/api/studio/rvc/models/train", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, upload_ids: uploadIds, epochs: Number($("train-epochs").value) || 0, sample_rate: Number($("train-sr").value) || 0, base_model: $("train-base").value || "auto", skip_vocal_sep: $("train-skip-vocal-sep").checked, no_karaoke: $("train-no-karaoke").checked, no_dereverb: $("train-no-dereverb").checked }),
      });
      showToast(_tr("toast.trainStarted"), "ok"); pollStatus();
    } catch (err) { showToast(err.message, "err"); syncPrimaryBtnState(); }
  } else {
    const modelId = $("conv-model").value;
    if (!modelId) return showToast(_tr("toast.needModel"), "err");
    if (!state.convFile) return showToast(_tr("toast.needSong"), "err");
    const pitch = $("conv-pitch").value === "custom" ? String($("conv-pitch-custom").value || "0") : $("conv-pitch").value;
    $("btn-primary-act").disabled = true;
    try {
      const uploadId = await uploadFile(state.convFile);
      await api("/api/studio/rvc/convert", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model_id: modelId, upload_id: uploadId, title: state.convFile.name.replace(/\.[^.]+$/, ""), pitch, index_rate: Number($("conv-index").value), protect: Number($("conv-protect").value), reverb: Number($("conv-reverb").value), vocal_gain_db: Number($("conv-gain").value), no_karaoke: $("conv-no-karaoke").checked, no_dereverb: $("conv-no-dereverb").checked, karaoke_model: $("conv-karaoke-model").value, dereverb_model: $("conv-dereverb-model").value, cross_gender: $("conv-cross-gender").value, smooth_f0: $("conv-smooth-f0").checked }),
      });
      showToast(_tr("toast.convertStarted"), "ok"); pollStatus();
    } catch (err) { showToast(err.message, "err"); syncPrimaryBtnState(); }
  }
});

$("btn-import").addEventListener("click", async () => {
  const pth = $("imp-pth").files[0];
  if (!pth) return showToast(_tr("toast.needPth"), "err");
  try {
    const pthId = await uploadFile(pth);
    const idx = $("imp-idx").files[0];
    const idxId = idx ? await uploadFile(idx) : "";
    await api("/api/studio/rvc/models/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: $("imp-name").value.trim(), pth_upload_id: pthId, index_upload_id: idxId }) });
    $("imp-name").value = ""; $("imp-pth").value = ""; $("imp-idx").value = "";
    showToast(_tr("toast.importOk"), "ok"); refreshLists();
  } catch (err) { showToast(err.message, "err"); }
});

$("btn-install").addEventListener("click", async () => {
  try {
    await api("/api/studio/rvc/install", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ skip_pretrained: false }) });
    showToast(_tr("toast.downloadingCore"), "ok"); pollStatus();
  } catch (err) { showToast(err.message, "err"); }
});

$("conv-karaoke-model").addEventListener("change", syncOptionalModelBadges);
$("conv-dereverb-model").addEventListener("change", syncOptionalModelBadges);
$("train-base").addEventListener("change", syncOptionalModelBadges);
$("train-sr").addEventListener("change", syncOptionalModelBadges);

$("btn-dl-sep-opt")?.addEventListener("click", async () => {
  try {
    await api("/api/studio/rvc/install", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ only_optional: true, skip_pretrained: true, karaoke_model: $("conv-karaoke-model").value, dereverb_model: $("conv-dereverb-model").value }),
    });
    showToast(_tr("toast.downloadingOpt"), "ok"); pollStatus();
  } catch (err) { showToast(err.message, "err"); }
});

$("btn-dl-base-opt")?.addEventListener("click", async () => {
  const srTag = Number($("train-sr").value) === 48000 ? "48k" : "40k";
  const base = $("train-base").value === "auto" ? "klm43_x3" : $("train-base").value;
  try {
    await api("/api/studio/rvc/install", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ only_optional: true, base, sample_rate: srTag }),
    });
    showToast(_tr("toast.downloadingOpt"), "ok"); pollStatus();
  } catch (err) { showToast(err.message, "err"); }
});

$("btn-cancel").addEventListener("click", async () => {
  if (!(await askConfirm({ title: _tr("modal.cancelJobTitle"), message: _tr("modal.cancelJobMsg"), okText: _tr("modal.cancelJobOk") }))) return;
  try { await api("/api/studio/rvc/cancel", { method: "POST" }); showToast(_tr("toast.cancelSent")); }
  catch (err) { showToast(err.message, "err"); }
});

// Initialize submodules & boot
initPlayerLyrics();
initDetailMixer();
initRecorder();
initModals();
initImmersivePlayer();

$("btn-immersive-open")?.addEventListener("click", openImmersive);
$("bar-immersive")?.addEventListener("click", openImmersive);

if (window.StudioI18n) {
  window.StudioI18n.init().then((loc) => {
    const sel = $("ui-lang-select");
    if (sel) {
      sel.value = loc;
      const rerenderLocale = () => {
        $("lib-heading").textContent = _tr(state.activeTab === "train" ? "lib.modelsHeading" : "lib.coversHeading");
        syncPrimaryBtnState();
        syncOptionalModelBadges();
        setPresetUI(state.activePreset);
        updateLibCount();
        renderModels();
        renderCovers();
        renderDetailDrawer();
        syncPlayerUI(false, false);
        syncImmersiveUI(true);
        renderJobTimer();
        renderRecModal();
        if (!$("modal-merge").hidden) renderMergeModal();
        syncSettingsMicTestBtn();
        refreshRecDevices();
        pollStatus();
      };
      rerenderLocale();
      sel.addEventListener("change", () => window.StudioI18n.setLocale(sel.value).then(rerenderLocale));
    }
  }).catch(() => {});
}

loadPrefs();
drawWaveform(0);
refreshLists();
pollStatus();
setInterval(pollStatus, 1500);
setInterval(renderJobTimer, 1000);
