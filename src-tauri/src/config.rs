use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StudioConfig {
    pub data_dir: Option<PathBuf>,
    #[serde(default = "default_model_source")]
    pub model_source: String,
    #[serde(default)]
    pub http_proxy: Option<String>,
    #[serde(default = "default_close_to_tray")]
    pub close_to_tray: bool,
}

fn default_model_source() -> String {
    "auto".to_string()
}

fn default_close_to_tray() -> bool {
    true
}

impl Default for StudioConfig {
    fn default() -> Self {
        Self {
            data_dir: None,
            model_source: default_model_source(),
            http_proxy: None,
            close_to_tray: default_close_to_tray(),
        }
    }
}

pub fn config_file_path() -> PathBuf {
    let base = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."))
            .join("YoYoRVCStudio")
    } else {
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."))
            .join(".config")
            .join("yoyo-rvc-studio")
    };
    base.join("config.json")
}

pub fn load_config(detected_workspace: Option<PathBuf>) -> (StudioConfig, bool) {
    let path = config_file_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut cfg) = serde_json::from_str::<StudioConfig>(&raw) {
            if cfg.data_dir.is_none() {
                cfg.data_dir = detected_workspace;
            }
            return (cfg, false);
        }
    }
    let cfg = StudioConfig {
        data_dir: detected_workspace,
        ..StudioConfig::default()
    };
    let needs_onboarding = cfg.data_dir.is_none();
    (cfg, needs_onboarding)
}

pub fn save_config_atomic(cfg: &StudioConfig) -> Result<(), String> {
    let path = config_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create config dir: {e}"))?;
    }
    let tmp = path.with_extension("json.part");
    let body = serde_json::to_string_pretty(cfg).map_err(|e| format!("Serialize config failed: {e}"))?;
    fs::write(&tmp, body).map_err(|e| format!("Write temp config failed: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Replace config failed: {e}"))
}

pub fn redact_proxy(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    if let Some(at) = s.rfind('@') {
        if let Some(scheme) = s.find("://") {
            return Some(format!("{}://***@{}", &s[..scheme], &s[at + 1..]));
        }
    }
    Some(s.to_string())
}

pub fn dir_size_bytes(path: &Path) -> u64 {
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(path) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                total = total.saturating_add(dir_size_bytes(&p));
            } else if let Ok(m) = e.metadata() {
                total = total.saturating_add(m.len());
            }
        }
    }
    total
}
