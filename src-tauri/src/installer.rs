use reqwest::blocking::Client;
use serde::Serialize;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::config::StudioConfig;
use crate::platform;

const GH_MIRRORS: &[&str] = &[
    "https://gh-proxy.com",
    "https://v6.gh-proxy.org",
    "https://ghfast.top",
];

#[derive(Debug, Clone, Serialize)]
pub struct NetworkProbeResult {
    pub using_proxy: bool,
    pub huggingface_direct_ok: bool,
    pub recommended_hf_endpoint: String,
    pub recommended_pypi_index: Option<String>,
    pub recommended_uv_python_mirror: Option<String>,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct InstallerProgress {
    pub stage: String,
    pub percent: Option<f64>,
    pub message: String,
    pub done: bool,
    pub error: Option<String>,
}

fn emit_progress(app: &AppHandle, progress: InstallerProgress) {
    let _ = app.emit("installer-progress", progress);
}

fn build_client(proxy: Option<&str>, timeout_secs: u64) -> Result<Client, String> {
    let mut b = Client::builder()
        .user_agent(format!("YoYo-RVC-Studio/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(timeout_secs));
    if let Some(p) = proxy.map(str::trim).filter(|s| !s.is_empty()) {
        b = b.proxy(reqwest::Proxy::all(p).map_err(|e| format!("Invalid proxy ({p}): {e}"))?);
    }
    b.build().map_err(|e| format!("HTTP client error: {e}"))
}

fn reachable(client: &Client, url: &str) -> bool {
    matches!(
        client.get(url).timeout(Duration::from_secs(5)).send(),
        Ok(r) if r.status().is_success() || r.status().is_redirection()
    )
}

pub fn probe_network(proxy: Option<&str>) -> Result<NetworkProbeResult, String> {
    let using_proxy = proxy.map(|s| !s.trim().is_empty()).unwrap_or(false);
    let client = build_client(proxy, 8)?;
    if using_proxy {
        return Ok(NetworkProbeResult {
            using_proxy: true,
            huggingface_direct_ok: true,
            recommended_hf_endpoint: "https://huggingface.co".to_string(),
            recommended_pypi_index: None,
            recommended_uv_python_mirror: None,
            summary: "已配置代理，将通过代理访问官方源。".to_string(),
        });
    }
    let hf_ok = reachable(&client, "https://huggingface.co");
    if hf_ok {
        return Ok(NetworkProbeResult {
            using_proxy: false,
            huggingface_direct_ok: true,
            recommended_hf_endpoint: "https://huggingface.co".to_string(),
            recommended_pypi_index: None,
            recommended_uv_python_mirror: None,
            summary: "直连 HuggingFace 畅通，将使用官方源。".to_string(),
        });
    }
    let tuna = "https://pypi.tuna.tsinghua.edu.cn/simple";
    let pypi = if reachable(&client, tuna) {
        tuna
    } else {
        "https://mirrors.aliyun.com/pypi/simple/"
    };
    let uv_mirror = GH_MIRRORS
        .iter()
        .find(|m| reachable(&client, m))
        .map(|m| format!("{m}/https://github.com/astral-sh/python-build-standalone/releases/download"));
    Ok(NetworkProbeResult {
        using_proxy: false,
        huggingface_direct_ok: false,
        recommended_hf_endpoint: "https://hf-mirror.com".to_string(),
        recommended_pypi_index: Some(pypi.to_string()),
        recommended_uv_python_mirror: uv_mirror,
        summary: "检测到国内直连环境，已自动启用 hf-mirror 与国内 PyPI 镜像加速。".to_string(),
    })
}

fn stream_cmd(app: &AppHandle, mut cmd: Command, stage: &str, base_pct: f64, span_pct: f64) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("Failed to start {stage}: {e}"))?;
    let stderr = child.stderr.take();
    let app_err = app.clone();
    let stage_err = stage.to_string();
    let err_thread = std::thread::spawn(move || {
        let mut last = String::new();
        if let Some(s) = stderr {
            for line in BufReader::new(s).lines().map_while(Result::ok) {
                let t = line.trim();
                if !t.is_empty() {
                    last = t.to_string();
                    emit_progress(
                        &app_err,
                        InstallerProgress {
                            stage: stage_err.clone(),
                            percent: None,
                            message: t.to_string(),
                            done: false,
                            error: None,
                        },
                    );
                }
            }
        }
        last
    });

    if let Some(stdout) = child.stdout.take() {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let t = line.trim();
            if t.is_empty() {
                continue;
            }
            if t.starts_with('{') && t.ends_with('}') {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(t) {
                    let msg = v.get("message").and_then(|x| x.as_str()).unwrap_or(t).to_string();
                    let pct = v.get("progress").and_then(|x| x.as_f64()).map(|p| base_pct + p * span_pct);
                    emit_progress(
                        app,
                        InstallerProgress {
                            stage: stage.to_string(),
                            percent: pct,
                            message: msg,
                            done: false,
                            error: None,
                        },
                    );
                    continue;
                }
            }
            emit_progress(
                app,
                InstallerProgress {
                    stage: stage.to_string(),
                    percent: None,
                    message: t.to_string(),
                    done: false,
                    error: None,
                },
            );
        }
    }

    let last_err = err_thread.join().unwrap_or_default();
    let status = child.wait().map_err(|e| format!("Wait failed for {stage}: {e}"))?;
    if !status.success() {
        let msg = if last_err.is_empty() {
            format!("{stage} failed (exit {status})")
        } else {
            format!("{stage} failed: {last_err}")
        };
        return Err(msg);
    }
    Ok(())
}

pub fn install_runtime_and_models(
    app: &AppHandle,
    cfg: &StudioConfig,
    include_train_bases: bool,
) -> Result<(), String> {
    let data_dir = cfg.data_dir.clone().ok_or("请先选择数据与模型目录")?;
    fs::create_dir_all(&data_dir).map_err(|e| format!("创建数据目录失败：{e}"))?;
    let runtime_dir = data_dir.join("runtime");
    let models_dir = data_dir.join("models");
    fs::create_dir_all(&runtime_dir).map_err(|e| format!("创建 runtime 目录失败：{e}"))?;
    fs::create_dir_all(&models_dir).map_err(|e| format!("创建 models 目录失败：{e}"))?;

    let net = probe_network(cfg.http_proxy.as_deref()).ok();
    let hf_endpoint = match cfg.model_source.as_str() {
        "hf-mirror" => "https://hf-mirror.com".to_string(),
        "huggingface" => "https://huggingface.co".to_string(),
        _ => net
            .as_ref()
            .map(|n| n.recommended_hf_endpoint.clone())
            .unwrap_or_else(|| "https://huggingface.co".to_string()),
    };

    // 1. Install standalone Python 3.11 + CUDA 12.4 dependencies if missing
    if platform::find_studio_python(&data_dir).is_none() {
        let uv_exe = platform::find_app_file(&data_dir, "runtime/tools/uv.exe")
            .ok_or("未找到内置 uv.exe（runtime/tools/uv.exe）")?;
        let req_file = platform::find_app_file(&data_dir, "requirements.txt")
            .ok_or("未找到依赖清单 requirements.txt")?;
        let py_dl = runtime_dir.join("_py_dl");
        let py_dest = runtime_dir.join("python");
        let uv_cache = data_dir.join("uv-cache");
        fs::create_dir_all(&py_dl).map_err(|e| format!("创建临时目录失败：{e}"))?;

        emit_progress(
            app,
            InstallerProgress {
                stage: "python".to_string(),
                percent: Some(5.0),
                message: "正在下载独立 Python 3.11 运行时...".to_string(),
                done: false,
                error: None,
            },
        );
        let mut cmd_py = Command::new(&uv_exe);
        cmd_py
            .args(["python", "install", "3.11", "--managed-python"])
            .env("UV_PYTHON_INSTALL_DIR", &py_dl)
            .env("UV_CACHE_DIR", &uv_cache);
        if let Some(proxy) = cfg.http_proxy.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            cmd_py.env("HTTP_PROXY", proxy).env("HTTPS_PROXY", proxy);
        } else if let Some(m) = net.as_ref().and_then(|n| n.recommended_uv_python_mirror.as_deref()) {
            cmd_py.env("UV_PYTHON_INSTALL_MIRROR", m);
        }
        stream_cmd(app, cmd_py, "python", 5.0, 15.0)?;

        // Copy installed standalone Python into runtime/python
        let found_src = find_python_root(&py_dl).ok_or("下载的 Python 目录中未找到 python.exe")?;
        copy_dir_all(&found_src, &py_dest)?;
        let _ = fs::remove_dir_all(&py_dl);

        emit_progress(
            app,
            InstallerProgress {
                stage: "deps".to_string(),
                percent: Some(22.0),
                message: "正在安装 PyTorch CUDA 12.4 与音频依赖（首次约需几分钟）...".to_string(),
                done: false,
                error: None,
            },
        );
        let py_exe = py_dest.join("python.exe");
        let mut cmd_pip = Command::new(&uv_exe);
        cmd_pip
            .args(["pip", "install", "--python"])
            .arg(&py_exe)
            .args(["--extra-index-url", "https://download.pytorch.org/whl/cu124", "-r"])
            .arg(&req_file)
            .env("UV_CACHE_DIR", &uv_cache);
        if let Some(proxy) = cfg.http_proxy.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            cmd_pip.env("HTTP_PROXY", proxy).env("HTTPS_PROXY", proxy);
        } else if let Some(idx) = net.as_ref().and_then(|n| n.recommended_pypi_index.as_deref()) {
            cmd_pip.args(["--index-url", idx]);
        }
        stream_cmd(app, cmd_pip, "deps", 22.0, 38.0)?;

        // resemble-enhance declares training-only deps (deepspeed/gradio/pandas) that fail on Windows; voice_enhance.py stubs them at runtime.
        let mut cmd_resemble = Command::new(&uv_exe);
        cmd_resemble
            .args(["pip", "install", "--python"])
            .arg(&py_exe)
            .args(["--no-deps", "resemble-enhance==0.0.1"])
            .env("UV_CACHE_DIR", &uv_cache);
        if let Some(proxy) = cfg.http_proxy.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            cmd_resemble.env("HTTP_PROXY", proxy).env("HTTPS_PROXY", proxy);
        } else if let Some(idx) = net.as_ref().and_then(|n| n.recommended_pypi_index.as_deref()) {
            cmd_resemble.args(["--index-url", idx]);
        }
        stream_cmd(app, cmd_resemble, "deps", 38.0, 42.0)?;
        let _ = fs::write(runtime_dir.join("ready"), "{\"python\":\"3.11\"}\n");
    }

    // 2. Download & verify RVC + Roformer weights via rvc_worker.py
    let py_exe = platform::find_studio_python(&data_dir).ok_or("未找到 Python 可执行文件")?;
    let worker = platform::find_app_file(&data_dir, "app/rvc_worker.py")
        .ok_or("未找到 app/rvc_worker.py")?;
    emit_progress(
        app,
        InstallerProgress {
            stage: "models".to_string(),
            percent: Some(60.0),
            message: format!("正在下载并校验模型权重（源：{hf_endpoint}）..."),
            done: false,
            error: None,
        },
    );
    let mut cmd_dl = Command::new(&py_exe);
    cmd_dl
        .arg(&worker)
        .arg("--models-dir")
        .arg(&models_dir)
        .arg("download-models")
        .env("PYTHONIOENCODING", "utf-8")
        .env("HF_ENDPOINT", &hf_endpoint);
    if !include_train_bases {
        cmd_dl.arg("--skip-pretrained");
    }
    if let Some(proxy) = cfg.http_proxy.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        cmd_dl.env("HTTP_PROXY", proxy).env("HTTPS_PROXY", proxy);
    }
    stream_cmd(app, cmd_dl, "models", 60.0, 38.0)?;

    emit_progress(
        app,
        InstallerProgress {
            stage: "done".to_string(),
            percent: Some(100.0),
            message: "独立 Python 运行时与核心模型已全部就绪！".to_string(),
            done: true,
            error: None,
        },
    );
    Ok(())
}

fn find_python_root(base: &Path) -> Option<std::path::PathBuf> {
    for entry in fs::read_dir(base).ok()?.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if p.join("python.exe").is_file() {
                return Some(p);
            }
            if let Some(found) = find_python_root(&p) {
                return Some(found);
            }
        }
    }
    None
}

fn copy_dir_all(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("mkdir {} failed: {e}", dst.display()))?;
    for entry in fs::read_dir(src).map_err(|e| format!("readdir {} failed: {e}", src.display()))? {
        let entry = entry.map_err(|e| format!("entry error: {e}"))?;
        let ty = entry.file_type().map_err(|e| format!("filetype error: {e}"))?;
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target)
                .map_err(|e| format!("copy {} failed: {e}", entry.path().display()))?;
        }
    }
    Ok(())
}
