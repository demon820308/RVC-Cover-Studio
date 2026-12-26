// Context menu, confirm modal, logs modal, settings modal, and model merge modal.
import {
  $, esc, _tr, api, fmtBytes, askConfirm, closeConfirm,
  hasConfirmRequireText, isConfirmRequireMatched, showToast,
  EXPORT_FORMATS, STORE_KEY, MIC_STORE_KEY, state,
} from "./state.js";
import { refreshRecDevices, setPreferredMicId, startMicPipeline, teardownMicPipeline } from "./recorder.js";
import { refreshLists, renderModels, savePrefs } from "./main.js";

let mergeItems = [];

export function closeDlMenu() {
  const d = $("dl-menu");
  if (d) d.hidden = true;
}

export function openDlMenu(cid, anchorEl) {
  const d = $("dl-menu");
  if (!d) return;
  if (!d.hidden && state.ctxCoverId === cid) {
    d.hidden = true;
    return;
  }
  $("ctx-menu").hidden = true;
  state.ctxCoverId = cid;
  d.innerHTML = EXPORT_FORMATS.map((fmt) =>
    `<button type="button" class="ctx-item" data-dl-fmt="${fmt}"><span>${fmt.toUpperCase()}</span></button>`
  ).join("");
  d.hidden = false;
  const ar = anchorEl.getBoundingClientRect();
  const rect = d.getBoundingClientRect();
  const left = Math.min(window.innerWidth - rect.width - 10, Math.max(8, ar.right - rect.width));
  const top = ar.bottom + 6 + rect.height > window.innerHeight ? Math.max(8, ar.top - rect.height - 6) : ar.bottom + 6;
  d.style.left = `${left}px`;
  d.style.top = `${top}px`;
}

export function openCtxMenu(cid, x, y) {
  const c = state.covers.find((k) => k.id === cid);
  if (!c) return;
  closeDlMenu();
  state.ctxCoverId = cid;
  const m = $("ctx-menu");
  m.innerHTML = `
    <button class="ctx-item" data-ctx="play">${esc(_tr("ctx.playMix"))}</button>
    ${c.has_vocals ? `<button class="ctx-item" data-ctx="vocals">${esc(_tr("ctx.playVocals"))}</button>` : ""}
    ${c.has_inst ? `<button class="ctx-item" data-ctx="inst">${esc(_tr("ctx.playInst"))}</button>` : ""}
    <hr class="ctx-sep">
    <button class="ctx-item" data-ctx="like">${esc(_tr(c.liked ? "lib.unlike" : "lib.like"))}</button>
    <button class="ctx-item" data-ctx="rename">${esc(_tr("ctx.rename"))}</button>
    <button class="ctx-item" data-ctx="cover">${esc(_tr("ctx.uploadCover"))}</button>
    <button class="ctx-item" data-ctx="reset-cover">${esc(_tr("ctx.resetCover"))}</button>
    <hr class="ctx-sep">
    <button class="ctx-item danger" data-ctx="delete">${esc(_tr("ctx.deleteCover"))}</button>
  `;
  m.hidden = false;
  const rect = m.getBoundingClientRect();
  m.style.left = `${Math.min(window.innerWidth - rect.width - 10, x)}px`;
  m.style.top = `${Math.min(window.innerHeight - rect.height - 10, y)}px`;
}

export async function refreshLogs() {
  try {
    const res = await api("/api/studio/rvc/logs");
    const pre = $("logs-content");
    pre.textContent = (res.logs || []).join("\n") || _tr("modal.logsEmpty");
    pre.scrollTop = pre.scrollHeight;
  } catch (err) { $("logs-content").textContent = err.message; }
}

export async function refreshStorageInfo() {
  try {
    const info = await api("/api/studio/rvc/settings/storage");
    $("set-data-dir").textContent = info.data_dir || "--";
    $("set-data-dir").title = info.data_dir || "";
    $("set-models-dir").textContent = info.models_dir || "--";
    $("set-models-dir").title = info.models_dir || "";
    $("set-cache-size").textContent = fmtBytes(info.cache_bytes || 0);
  } catch {}
}

export function syncSettingsMicTestBtn() {
  const btn = $("btn-set-mic-test");
  if (btn) btn.textContent = _tr(state.settingsMicTesting ? "rec.stopTest" : "rec.testMic");
}

async function toggleSettingsMicTest() {
  if (state.settingsMicTesting) {
    state.settingsMicTesting = false;
    teardownMicPipeline();
    syncSettingsMicTestBtn();
    return;
  }
  try {
    state.settingsMicTesting = true;
    await startMicPipeline(false);
    syncSettingsMicTestBtn();
  } catch (err) {
    state.settingsMicTesting = false;
    teardownMicPipeline();
    syncSettingsMicTestBtn();
    showToast(_tr("rec.errPermission", { msg: err && err.message ? err.message : String(err) }), "err");
  }
}

export function openSettingsModal() {
  $("modal-settings").hidden = false;
  syncSettingsMicTestBtn();
  refreshRecDevices();
  refreshStorageInfo();
}

export function closeSettingsModal() {
  if (state.settingsMicTesting) {
    state.settingsMicTesting = false;
    teardownMicPipeline();
    syncSettingsMicTestBtn();
  }
  $("modal-settings").hidden = true;
}

function getMergeModel(id) { return state.models.find((m) => m.id === id) || null; }

export function openMergeModal() {
  if (state.models.length < 2) {
    showToast(_tr("merge.needTwo"), "err");
    return;
  }
  const first = state.models[0];
  const sameSr = state.models.find((m) => m.id !== first.id && (m.sr || 40000) === (first.sr || 40000)) || state.models[1];
  mergeItems = [
    { id: first.id, weight: 70 },
    { id: sameSr.id, weight: 30 },
  ];
  $("merge-name").value = "";
  renderMergeModal();
  $("modal-merge").hidden = false;
}

export function closeMergeModal() {
  if (state.mergeBusy) return;
  $("modal-merge").hidden = true;
}

export function renderMergeModal() {
  const total = mergeItems.reduce((s, x) => s + Math.max(1, Number(x.weight || 0)), 0) || 1;
  const rowsEl = $("merge-rows");
  rowsEl.innerHTML = mergeItems.map((it, idx) => {
    const pct = Math.round((Math.max(1, Number(it.weight || 0)) / total) * 100);
    const opts = state.models.map((m) => {
      const sr = Math.round((m.sr || 40000) / 1000);
      const base = m.base_model ? ` · ${m.base_model}` : "";
      return `<option value="${esc(m.id)}"${m.id === it.id ? " selected" : ""}>${esc(m.name)} (${sr}k${esc(base)})</option>`;
    }).join("");
    const rmBtn = mergeItems.length > 2
      ? `<button type="button" class="btn sm danger merge-rm" data-merge-rm="${idx}" title="${esc(_tr("btn.delete"))}">×</button>`
      : "";
    return `<div class="merge-row">
      <div class="merge-row-top">
        <span class="merge-idx">${String.fromCharCode(65 + idx)}</span>
        <select class="merge-sel" data-merge-sel="${idx}">${opts}</select>
        <span class="merge-pct" data-merge-pct="${idx}">${pct}%</span>
        ${rmBtn}
      </div>
      <input type="range" class="merge-range" data-merge-rng="${idx}" min="5" max="${mergeItems.length === 2 ? 95 : 100}" step="5" value="${Math.round(it.weight)}">
    </div>`;
  }).join("");

  $("btn-merge-add").hidden = mergeItems.length >= 3;
  updateMergeValidation();
}

function updateMergeValidation() {
  const alertEl = $("merge-alert");
  const submitBtn = $("btn-merge-submit");
  const picked = mergeItems.map((x) => getMergeModel(x.id)).filter(Boolean);
  const ids = new Set(mergeItems.map((x) => x.id));
  let errMsg = "";
  let warnMsg = "";

  if (picked.length < 2) {
    errMsg = _tr("merge.needTwo");
  } else if (ids.size !== mergeItems.length) {
    errMsg = _tr("merge.errDuplicate");
  } else {
    const srs = new Set(picked.map((m) => Number(m.sr || 40000)));
    const vers = new Set(picked.map((m) => String(m.version || "v2")));
    if (srs.size > 1) errMsg = _tr("merge.errSrMismatch");
    else if (vers.size > 1) errMsg = _tr("merge.errArchMismatch");
    else {
      const bases = new Set(picked.map((m) => String(m.base_model || "").trim()).filter(Boolean));
      if (bases.size > 1) warnMsg = _tr("merge.warnBaseDiff");
    }
  }

  alertEl.className = "merge-alert" + (errMsg ? " err" : (warnMsg ? " warn" : ""));
  alertEl.textContent = errMsg || warnMsg || _tr("merge.noIndexTip");
  submitBtn.disabled = Boolean(errMsg) || state.mergeBusy;
  submitBtn.textContent = state.mergeBusy ? _tr("merge.merging") : _tr("merge.submit");
}

export function initModals() {
  $("btn-logs-open").addEventListener("click", () => {
    $("modal-logs").hidden = false;
    refreshLogs();
    clearInterval(state.logTimer);
    state.logTimer = setInterval(refreshLogs, 2000);
  });
  $("btn-logs-close").addEventListener("click", () => { $("modal-logs").hidden = true; clearInterval(state.logTimer); });
  $("btn-logs-clear").addEventListener("click", async () => {
    if (!(await askConfirm({ title: _tr("modal.clearLogsTitle"), message: _tr("modal.clearLogsMsg"), okText: _tr("modal.clearLogsOk") }))) return;
    await api("/api/studio/rvc/logs/clear", { method: "POST" });
    refreshLogs();
  });
  $("btn-logs-copy").addEventListener("click", () => { navigator.clipboard?.writeText($("logs-content").textContent); showToast(_tr("toast.copied"), "ok"); });

  $("confirm-input").addEventListener("input", () => {
    if (!hasConfirmRequireText()) return;
    $("btn-confirm-ok").disabled = !isConfirmRequireMatched();
  });
  $("confirm-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !$("btn-confirm-ok").disabled) closeConfirm(true);
    else if (e.key === "Escape") closeConfirm(false);
  });
  $("btn-confirm-ok").addEventListener("click", () => { if (!$("btn-confirm-ok").disabled) closeConfirm(true); });
  $("btn-confirm-cancel").addEventListener("click", () => closeConfirm(false));
  $("modal-confirm").addEventListener("click", (e) => { if (e.target === $("modal-confirm")) closeConfirm(false); });

  $("btn-settings-open").addEventListener("click", openSettingsModal);
  $("btn-settings-close").addEventListener("click", closeSettingsModal);
  $("modal-settings").addEventListener("click", (e) => { if (e.target === $("modal-settings")) closeSettingsModal(); });
  $("btn-set-mic-refresh").addEventListener("click", refreshRecDevices);
  $("btn-set-mic-test").addEventListener("click", toggleSettingsMicTest);
  $("set-mic-sel").addEventListener("change", () => {
    setPreferredMicId($("set-mic-sel").value);
    if (state.settingsMicTesting) toggleSettingsMicTest().then(toggleSettingsMicTest);
  });

  document.querySelectorAll("[data-open-dir]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await api("/api/studio/rvc/settings/open-dir", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ target: btn.dataset.openDir }),
        });
        showToast(_tr("settings.dirOpened"), "ok");
      } catch (err) {
        showToast(err.message || String(err), "err");
      }
    });
  });

  $("btn-set-clean-cache").addEventListener("click", async () => {
    try {
      const res = await api("/api/studio/rvc/settings/clean-cache", { method: "POST" });
      $("set-cache-size").textContent = fmtBytes(res.cache_bytes || 0);
      if ((res.freed_bytes || 0) > 0) showToast(_tr("settings.cacheCleaned", { size: fmtBytes(res.freed_bytes) }), "ok");
      else showToast(_tr("settings.cacheEmpty"));
    } catch (err) {
      showToast(err.message || String(err), "err");
    }
  });

  $("btn-set-reset-prefs").addEventListener("click", async () => {
    if (!(await askConfirm({
      title: _tr("settings.resetPrefs"),
      message: _tr("settings.resetPrefsConfirm"),
      okText: _tr("settings.resetPrefsBtn"),
    }))) return;
    try {
      localStorage.removeItem(STORE_KEY);
      localStorage.removeItem("yoyo_player_vol");
      localStorage.removeItem(MIC_STORE_KEY);
      Object.keys(localStorage).forEach((k) => { if (k.startsWith("yoyo_lrc_cal_")) localStorage.removeItem(k); });
    } catch {}
    location.reload();
  });

  $("merge-rows").addEventListener("change", (e) => {
    const sel = e.target.closest("[data-merge-sel]");
    if (!sel) return;
    const idx = Number(sel.dataset.mergeSel);
    if (mergeItems[idx]) {
      mergeItems[idx].id = sel.value;
      updateMergeValidation();
    }
  });

  $("merge-rows").addEventListener("input", (e) => {
    const rng = e.target.closest("[data-merge-rng]");
    if (!rng) return;
    const idx = Number(rng.dataset.mergeRng);
    const val = Number(rng.value);
    if (!mergeItems[idx]) return;
    mergeItems[idx].weight = val;
    if (mergeItems.length === 2) {
      const other = idx === 0 ? 1 : 0;
      mergeItems[other].weight = Math.max(5, 100 - val);
      const otherRng = $("merge-rows").querySelector(`[data-merge-rng="${other}"]`);
      if (otherRng) otherRng.value = mergeItems[other].weight;
    }
    const total = mergeItems.reduce((s, x) => s + Math.max(1, Number(x.weight || 0)), 0) || 1;
    mergeItems.forEach((it, i) => {
      const el = $("merge-rows").querySelector(`[data-merge-pct="${i}"]`);
      if (el) el.textContent = `${Math.round((Math.max(1, Number(it.weight || 0)) / total) * 100)}%`;
    });
  });

  $("merge-rows").addEventListener("click", (e) => {
    const rm = e.target.closest("[data-merge-rm]");
    if (!rm || mergeItems.length <= 2) return;
    mergeItems.splice(Number(rm.dataset.mergeRm), 1);
    if (mergeItems.length === 2) {
      const sum = (mergeItems[0].weight + mergeItems[1].weight) || 100;
      mergeItems[0].weight = Math.max(5, Math.min(95, Math.round((mergeItems[0].weight / sum) * 20) * 5));
      mergeItems[1].weight = 100 - mergeItems[0].weight;
    }
    renderMergeModal();
  });

  $("btn-merge-add").addEventListener("click", () => {
    if (mergeItems.length >= 3) return;
    const used = new Set(mergeItems.map((x) => x.id));
    const refSr = (getMergeModel(mergeItems[0].id) || {}).sr || 40000;
    const cand = state.models.find((m) => !used.has(m.id) && (m.sr || 40000) === refSr)
      || state.models.find((m) => !used.has(m.id))
      || state.models[0];
    mergeItems = [
      { id: mergeItems[0].id, weight: 60 },
      { id: mergeItems[1].id, weight: 30 },
      { id: cand.id, weight: 10 },
    ];
    renderMergeModal();
  });

  $("btn-open-merge").addEventListener("click", openMergeModal);
  $("btn-merge-close").addEventListener("click", closeMergeModal);
  $("btn-merge-cancel").addEventListener("click", closeMergeModal);
  $("modal-merge").addEventListener("click", (e) => { if (e.target === $("modal-merge") && !state.mergeBusy) closeMergeModal(); });

  $("btn-merge-submit").addEventListener("click", async () => {
    if (state.mergeBusy) return;
    state.mergeBusy = true;
    updateMergeValidation();
    try {
      const res = await fetch("/api/studio/rvc/models/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: $("merge-name").value.trim(),
          models: mergeItems.map((x) => ({ id: x.id, weight: Number(x.weight) })),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || _tr("merge.fail"));
      state.mergeBusy = false;
      closeMergeModal();
      await refreshLists();
      if (d.model && d.model.id) {
        state.savedModelId = d.model.id;
        renderModels();
        savePrefs();
      }
      showToast(_tr("merge.done", { name: (d.model && d.model.name) || "" }), "ok");
    } catch (err) {
      state.mergeBusy = false;
      updateMergeValidation();
      showToast(err.message || _tr("merge.fail"), "err");
    }
  });
}
