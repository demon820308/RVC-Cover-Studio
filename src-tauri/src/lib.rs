mod config;
mod installer;
mod platform;
mod supervisor;
mod tray;

use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WindowEvent};
use tauri_plugin_dialog::DialogExt;

use config::{dir_size_bytes, load_config, redact_proxy, save_config_atomic, StudioConfig};
use installer::NetworkProbeResult;
use platform::{detect_nvidia_gpu, inspect_path_health, GpuInfo, PathHealth};
use supervisor::{EnvironmentCheck, ServiceSupervisor};

pub struct AppState {
    pub config: Mutex<StudioConfig>,
    pub supervisor: Mutex<ServiceSupervisor>,
    pub needs_onboarding: Mutex<bool>,
    pub stay_in_launcher: Mutex<bool>,
}

#[derive(Debug, Serialize)]
pub struct BootstrapState {
    pub app_version: String,
    pub os: &'static str,
    pub arch: &'static str,
    pub needs_onboarding: bool,
    pub stay_in_launcher: bool,
    pub gpu: GpuInfo,
    pub path_health: Option<PathHealth>,
    pub config: StudioConfig,
    pub check: EnvironmentCheck,
}

#[derive(Debug, Serialize)]
pub struct CleanCacheResult {
    pub freed_bytes: u64,
}

fn build_state(state: &State<'_, AppState>) -> BootstrapState {
    let cfg = state.config.lock().unwrap().clone();
    let check = ServiceSupervisor::inspect(&cfg);
    let path_health = cfg.data_dir.as_deref().map(inspect_path_health);
    BootstrapState {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        needs_onboarding: *state.needs_onboarding.lock().unwrap(),
        stay_in_launcher: *state.stay_in_launcher.lock().unwrap(),
        gpu: detect_nvidia_gpu(),
        path_health,
        config: cfg,
        check,
    }
}

#[tauri::command]
fn get_bootstrap_state(state: State<'_, AppState>) -> BootstrapState {
    build_state(&state)
}

#[tauri::command]
async fn pick_data_dir(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn set_data_dir(dir: String, state: State<'_, AppState>) -> Result<BootstrapState, String> {
    let trimmed = dir.trim();
    if trimmed.is_empty() {
        return Err("目录路径不能为空".to_string());
    }
    let path = PathBuf::from(trimmed);
    fs::create_dir_all(&path).map_err(|e| format!("无法创建目录：{e}"))?;
    {
        let mut cfg = state.config.lock().unwrap();
        cfg.data_dir = Some(path);
        save_config_atomic(&cfg)?;
    }
    *state.needs_onboarding.lock().unwrap() = false;
    Ok(build_state(&state))
}

#[tauri::command]
fn open_data_dir(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state
        .config
        .lock()
        .unwrap()
        .data_dir
        .clone()
        .ok_or("尚未设置数据目录")?;
    platform::open_in_file_manager(&dir)
}

#[tauri::command]
fn probe_network(state: State<'_, AppState>) -> Result<NetworkProbeResult, String> {
    let proxy = state.config.lock().unwrap().http_proxy.clone();
    installer::probe_network(proxy.as_deref())
}

#[tauri::command]
async fn install_runtime_and_models(
    include_train_bases: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let cfg = state.config.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        installer::install_runtime_and_models(&app, &cfg, include_train_bases)
    })
    .await
    .map_err(|e| format!("安装任务异常：{e}"))?
}

#[tauri::command]
fn launch_studio(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let cfg = state.config.lock().unwrap().clone();
    let url = state.supervisor.lock().unwrap().start(&cfg)?;
    *state.stay_in_launcher.lock().unwrap() = false;
    if let Some(win) = app.get_webview_window("main") {
        let parsed = url.parse().map_err(|e| format!("Invalid URL: {e}"))?;
        win.navigate(parsed).map_err(|e| format!("Navigation failed: {e}"))?;
    }
    Ok(url)
}

#[tauri::command]
fn save_settings(
    model_source: String,
    http_proxy: String,
    close_to_tray: bool,
    state: State<'_, AppState>,
) -> Result<BootstrapState, String> {
    {
        let mut cfg = state.config.lock().unwrap();
        cfg.model_source = model_source;
        cfg.http_proxy = if http_proxy.trim().is_empty() {
            None
        } else {
            Some(http_proxy.trim().to_string())
        };
        cfg.close_to_tray = close_to_tray;
        save_config_atomic(&cfg)?;
    }
    Ok(build_state(&state))
}

#[tauri::command]
fn clean_cache(state: State<'_, AppState>) -> Result<CleanCacheResult, String> {
    let data_dir = state
        .config
        .lock()
        .unwrap()
        .data_dir
        .clone()
        .ok_or("尚未设置数据目录")?;
    let targets = [data_dir.join("data").join("tmp"), data_dir.join("uv-cache")];
    let mut freed = 0u64;
    for dir in targets {
        if dir.is_dir() {
            freed = freed.saturating_add(dir_size_bytes(&dir));
            let _ = fs::remove_dir_all(&dir);
        }
    }
    Ok(CleanCacheResult { freed_bytes: freed })
}

#[tauri::command]
fn export_diagnostics(state: State<'_, AppState>) -> Result<String, String> {
    let cfg = state.config.lock().unwrap().clone();
    let data_dir = cfg.data_dir.clone().ok_or("尚未设置数据目录")?;
    let report = serde_json::json!({
        "app_version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "gpu": detect_nvidia_gpu(),
        "path_health": inspect_path_health(&data_dir),
        "check": ServiceSupervisor::inspect(&cfg),
        "model_source": cfg.model_source,
        "http_proxy": redact_proxy(cfg.http_proxy.as_deref()),
    });
    let out = data_dir.join("yoyo-rvc-diagnostics.json");
    let body = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?;
    fs::write(&out, body).map_err(|e| format!("写入诊断报告失败：{e}"))?;
    let _ = platform::open_in_file_manager(&data_dir);
    Ok(out.to_string_lossy().to_string())
}

#[tauri::command]
fn quit_app(app: AppHandle, state: State<'_, AppState>) {
    state.supervisor.lock().unwrap().stop();
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let detected = platform::detect_existing_workspace();
    let (cfg, needs_onboarding) = load_config(detected);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            config: Mutex::new(cfg),
            supervisor: Mutex::new(ServiceSupervisor::default()),
            needs_onboarding: Mutex::new(needs_onboarding),
            stay_in_launcher: Mutex::new(false),
        })
        .setup(|app| {
            if let Ok(res_dir) = app.path().resource_dir() {
                platform::set_resource_dir(res_dir);
            }
            let _ = tray::setup_tray(app.handle());
            Ok(())
        })
        .on_window_event(|win, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let close_to_tray = win
                    .app_handle()
                    .state::<AppState>()
                    .config
                    .lock()
                    .unwrap()
                    .close_to_tray;
                if close_to_tray {
                    api.prevent_close();
                    let _ = win.hide();
                } else {
                    win.app_handle().state::<AppState>().supervisor.lock().unwrap().stop();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap_state,
            pick_data_dir,
            set_data_dir,
            open_data_dir,
            probe_network,
            install_runtime_and_models,
            launch_studio,
            save_settings,
            clean_cache,
            export_diagnostics,
            quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running YoYo RVC Studio");
}
