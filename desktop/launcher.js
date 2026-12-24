(function () {
  const $ = (id) => document.getElementById(id);
  const invoke = window.__TAURI__?.core?.invoke;
  const listen = window.__TAURI__?.event?.listen;
  const t = (k, v) => (window.DesktopI18n ? window.DesktopI18n.t(k, v) : k);

  let state = null;
  let installing = false;

  function setDot(id, ok) {
    const el = $(id);
    if (el) el.className = "dot " + (ok ? "ok" : "warn");
  }

  function renderState(s) {
    state = s;
    const gpu = s.gpu || {};
    $("platformMeta").textContent = gpu.available
      ? `v${s.app_version} · ${gpu.name} (${gpu.vram_gb.toFixed(1)} GB VRAM · Driver ${gpu.driver})`
      : `v${s.app_version} · ${s.os}/${s.arch}`;

    const gpuNotice = $("gpuNotice");
    if (!gpu.available) {
      gpuNotice.className = "notice err";
      gpuNotice.textContent = t("gpu.missing");
      gpuNotice.classList.remove("hidden");
    } else if (gpu.warning) {
      gpuNotice.className = "notice warn";
      gpuNotice.textContent = gpu.warning;
      gpuNotice.classList.remove("hidden");
    } else {
      gpuNotice.classList.add("hidden");
    }

    if (s.config?.data_dir) $("dirInput").value = s.config.data_dir;
    if (s.path_health) {
      const gib = s.path_health.available_gib;
      if (typeof gib === "number") $("diskMeta").textContent = t("dir.diskFree", { gib: gib.toFixed(1) });
      const pw = $("pathWarnings");
      if (s.path_health.warnings?.length) {
        pw.textContent = s.path_health.warnings.join(" ");
        pw.classList.remove("hidden");
      } else {
        pw.classList.add("hidden");
      }
    }

    const chk = s.check || {};
    setDot("dotPython", chk.python_ready);
    $("descPython").textContent = chk.python_ready ? (chk.python_path || t("components.ok")) : t("components.missing");
    setDot("dotCore", chk.core_weights_ready);
    $("descCore").textContent = chk.core_weights_ready ? t("components.ok") : (chk.missing_core?.join(", ") || t("components.missing"));
    setDot("dotSep", chk.separator_ready);
    $("descSep").textContent = chk.separator_ready ? t("components.ok") : (chk.missing_sep?.join(", ") || t("components.missing"));
    setDot("dotTrain", chk.train_ready);
    $("descTrain").textContent = chk.train_ready ? t("components.ok") : t("components.missing");

    const ready = Boolean(chk.python_ready && chk.core_weights_ready && chk.separator_ready);
    const gn = $("globalNotice");
    gn.className = "notice " + (ready ? "ok" : "warn");
    gn.textContent = ready ? t("notice.ready") : t("notice.incomplete");

    $("launchBtn").disabled = !ready || installing;
    $("installAllBtn").disabled = !gpu.available || installing || !s.config?.data_dir;

    $("modelSourceSelect").value = s.config?.model_source || "auto";
    $("proxyInput").value = s.config?.http_proxy || "";
    $("closeToTrayInput").checked = Boolean(s.config?.close_to_tray);
  }

  async function refresh() {
    if (!invoke) return;
    const s = await invoke("get_bootstrap_state");
    renderState(s);
    if (!s.needs_onboarding && s.check?.python_ready && s.check?.core_weights_ready && s.check?.separator_ready && !s.stay_in_launcher) {
      launchStudio();
    }
  }

  async function launchStudio() {
    if (!invoke) return;
    $("launchBtn").disabled = true;
    $("launchBtn").textContent = t("btn.launching");
    try {
      await invoke("launch_studio");
    } catch (err) {
      $("globalNotice").className = "notice err";
      $("globalNotice").textContent = String(err);
      $("launchBtn").disabled = false;
      $("launchBtn").textContent = t("btn.launch");
    }
  }

  $("tabSetup").addEventListener("click", () => {
    $("tabSetup").classList.add("active");
    $("tabSettings").classList.remove("active");
    $("viewSetup").classList.remove("hidden");
    $("viewSettings").classList.add("hidden");
  });
  $("tabSettings").addEventListener("click", () => {
    $("tabSettings").classList.add("active");
    $("tabSetup").classList.remove("active");
    $("viewSettings").classList.remove("hidden");
    $("viewSetup").classList.add("hidden");
  });

  $("browseBtn").addEventListener("click", async () => {
    if (!invoke) return;
    const picked = await invoke("pick_data_dir");
    if (picked) {
      $("dirInput").value = picked;
      const s = await invoke("set_data_dir", { dir: picked });
      renderState(s);
    }
  });
  $("saveDirBtn").addEventListener("click", async () => {
    if (!invoke) return;
    const s = await invoke("set_data_dir", { dir: $("dirInput").value.trim() });
    renderState(s);
  });
  $("openDirBtn").addEventListener("click", () => invoke && invoke("open_data_dir"));
  $("probeNetBtn").addEventListener("click", async () => {
    if (!invoke) return;
    $("globalNotice").className = "notice";
    $("globalNotice").textContent = t("notice.probingNet");
    try {
      const res = await invoke("probe_network");
      $("globalNotice").className = "notice ok";
      $("globalNotice").textContent = res.summary;
    } catch (err) {
      $("globalNotice").className = "notice err";
      $("globalNotice").textContent = String(err);
    }
  });

  $("installAllBtn").addEventListener("click", async () => {
    if (!invoke || installing) return;
    installing = true;
    $("installAllBtn").disabled = true;
    $("installAllBtn").textContent = t("btn.installing");
    $("progressWrap").classList.remove("hidden");
    $("progressLog").textContent = "";
    try {
      await invoke("install_runtime_and_models", {
        includeTrainBases: $("includeTrainBases").checked,
      });
      await refresh();
    } catch (err) {
      $("globalNotice").className = "notice err";
      $("globalNotice").textContent = String(err);
    } finally {
      installing = false;
      $("installAllBtn").textContent = t("btn.installAll");
      if (state) renderState(state);
    }
  });

  $("launchBtn").addEventListener("click", launchStudio);
  $("saveSettingsBtn").addEventListener("click", async () => {
    if (!invoke) return;
    const s = await invoke("save_settings", {
      modelSource: $("modelSourceSelect").value,
      httpProxy: $("proxyInput").value.trim(),
      closeToTray: $("closeToTrayInput").checked,
    });
    renderState(s);
  });
  $("cleanCacheBtn").addEventListener("click", async () => {
    if (!invoke) return;
    const res = await invoke("clean_cache");
    $("cacheDesc").textContent = t("tools.cache.cleaned", { mb: (res.freed_bytes / 1048576).toFixed(1) });
  });
  $("exportDiagBtn").addEventListener("click", async () => {
    if (!invoke) return;
    const p = await invoke("export_diagnostics");
    $("globalNotice").className = "notice ok";
    $("globalNotice").textContent = t("tools.diag.saved", { path: p });
  });
  $("quitBtn").addEventListener("click", () => invoke && invoke("quit_app"));

  if (listen) {
    listen("installer-progress", (ev) => {
      const p = ev.payload || {};
      $("progressWrap").classList.remove("hidden");
      $("progressTitle").textContent = p.message || "";
      if (typeof p.percent === "number") {
        $("progressFill").style.width = `${Math.max(0, Math.min(100, p.percent)).toFixed(1)}%`;
        $("progressStats").textContent = `${Math.round(p.percent)}%`;
      }
      if (p.message) {
        const log = $("progressLog");
        log.textContent += (log.textContent ? "\n" : "") + p.message;
        log.scrollTop = log.scrollHeight;
      }
    });
  }

  window.DesktopI18n.init().then((loc) => {
    $("langSelect").value = loc;
    $("langSelect").addEventListener("change", () => window.DesktopI18n.setLocale($("langSelect").value).then(() => state && renderState(state)));
    refresh();
  });
})();
