use serde::Serialize;
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};

use crate::config::StudioConfig;
use crate::platform::{self, ManagedProcess};

#[derive(Debug, Clone, Serialize)]
pub struct EnvironmentCheck {
    pub python_ready: bool,
    pub python_path: Option<PathBuf>,
    pub core_weights_ready: bool,
    pub separator_ready: bool,
    pub train_ready: bool,
    pub missing_core: Vec<String>,
    pub missing_sep: Vec<String>,
}

pub struct ServiceSupervisor {
    proc: Option<ManagedProcess>,
    running_url: Option<String>,
}

impl Default for ServiceSupervisor {
    fn default() -> Self {
        Self {
            proc: None,
            running_url: None,
        }
    }
}

fn generate_session_token() -> String {
    let mut out = String::with_capacity(48);
    for _ in 0..3 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos() as u64)
                .unwrap_or(0),
        );
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

impl ServiceSupervisor {
    pub fn inspect(cfg: &StudioConfig) -> EnvironmentCheck {
        let Some(data_dir) = &cfg.data_dir else {
            return EnvironmentCheck {
                python_ready: false,
                python_path: None,
                core_weights_ready: false,
                separator_ready: false,
                train_ready: false,
                missing_core: vec!["请先选择数据目录".to_string()],
                missing_sep: vec![],
            };
        };

        let python_path = platform::find_studio_python(data_dir);
        let python_ready = python_path.is_some();
        let models_dir = data_dir.join("models");
        let rvc_dir = models_dir.join("rvc");
        let sep_dir = models_dir.join("separator");

        let core_files = [
            ("rmvpe.pt", rvc_dir.join("rmvpe.pt")),
            ("content-vec-best/config.json", rvc_dir.join("content-vec-best").join("config.json")),
            ("content-vec-best/pytorch_model.bin", rvc_dir.join("content-vec-best").join("pytorch_model.bin")),
        ];
        let missing_core: Vec<String> = core_files
            .into_iter()
            .filter(|(_, p)| !p.is_file())
            .map(|(n, _)| n.to_string())
            .collect();

        let sep_files = [
            ("bs_roformer_317", sep_dir.join("model_bs_roformer_ep_317_sdr_12.9755.ckpt")),
            ("karaoke_gabox", sep_dir.join("mel_band_roformer_karaoke_gabox.ckpt")),
            ("dereverb_less_aggressive", sep_dir.join("dereverb_mel_band_roformer_less_aggressive_anvuew_sdr_18.8050.ckpt")),
        ];
        let missing_sep: Vec<String> = sep_files
            .into_iter()
            .filter(|(_, p)| !p.is_file())
            .map(|(n, _)| n.to_string())
            .collect();

        let pre_dir = rvc_dir.join("pretrained_v2");
        let train_ready = [
            ("G_KLM43_X3_48k.pth", "D_KLM43_X3_48k.pth"),
            ("G_KLM43_X3_40k.pth", "D_KLM43_X3_40k.pth"),
            ("G-f048k-TITAN-Medium.pth", "D-f048k-TITAN-Medium.pth"),
            ("G-f040k-TITAN-Medium.pth", "D-f040k-TITAN-Medium.pth"),
            ("f0G40k.pth", "f0D40k.pth"),
        ]
        .iter()
        .any(|(g, d)| pre_dir.join(g).is_file() && pre_dir.join(d).is_file());

        EnvironmentCheck {
            python_ready,
            python_path,
            core_weights_ready: missing_core.is_empty(),
            separator_ready: missing_sep.is_empty(),
            train_ready,
            missing_core,
            missing_sep,
        }
    }

    pub fn is_alive(&mut self) -> bool {
        self.proc.as_mut().map(|p| p.is_running()).unwrap_or(false)
    }

    pub fn running_url(&self) -> Option<String> {
        self.running_url.clone()
    }

    pub fn start(&mut self, cfg: &StudioConfig) -> Result<String, String> {
        if self.is_alive() {
            if let Some(url) = &self.running_url {
                return Ok(url.clone());
            }
        }
        let data_dir = cfg.data_dir.clone().ok_or("未配置数据目录")?;
        let py = platform::find_studio_python(&data_dir).ok_or("未检测到内置 Python 运行时")?;
        let script = platform::find_app_file(&data_dir, "app/rvc_studio.py")
            .ok_or("未找到 app/rvc_studio.py")?;
        let token = generate_session_token();

        let mut cmd = Command::new(&py);
        cmd.arg(&script)
            .args(["--port", "0", "--no-browser"])
            .env("PYTHONIOENCODING", "utf-8")
            .env("YOYO_OUT_DIR", data_dir.join("data"))
            .env("YOYO_MODELS_DIR", data_dir.join("models"))
            .env("YOYO_RUNTIME_DIR", data_dir.join("runtime"))
            .env("YOYO_SESSION_TOKEN", &token)
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        if let Some(proxy) = cfg.http_proxy.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            cmd.env("HTTP_PROXY", proxy).env("HTTPS_PROXY", proxy);
        }

        let mut managed = ManagedProcess::spawn(cmd)?;
        let stdout = managed.stdout().ok_or("无法读取服务输出")?;
        let reader = BufReader::new(stdout);
        let mut ready_url = None;
        for line in reader.lines().map_while(Result::ok) {
            let trimmed = line.trim();
            if trimmed.starts_with('{') && trimmed.ends_with('}') {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) {
                    if v.get("event").and_then(|e| e.as_str()) == Some("ready") {
                        if let Some(u) = v.get("url").and_then(|u| u.as_str()) {
                            ready_url = Some(u.to_string());
                            break;
                        }
                    }
                }
            }
        }
        let url = ready_url.ok_or("本地 RVC 服务启动失败，未收到就绪信号")?;
        self.proc = Some(managed);
        self.running_url = Some(url.clone());
        Ok(url)
    }

    pub fn stop(&mut self) {
        if let Some(mut p) = self.proc.take() {
            p.terminate();
        }
        self.running_url = None;
    }
}
