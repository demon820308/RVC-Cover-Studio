use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::OnceLock;

static RESOURCE_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn set_resource_dir(dir: PathBuf) {
    let _ = RESOURCE_DIR.set(dir);
}

#[derive(Debug, Clone, Serialize)]
pub struct GpuInfo {
    pub available: bool,
    pub name: String,
    pub vram_gb: f64,
    pub driver: String,
    pub warning: Option<String>,
}

pub fn detect_nvidia_gpu() -> GpuInfo {
    let mut cmd = Command::new("nvidia-smi");
    cmd.args([
        "--query-gpu=name,memory.total,driver_version",
        "--format=csv,noheader,nounits",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let Ok(out) = cmd.output() else {
        return GpuInfo {
            available: false,
            name: String::new(),
            vram_gb: 0.0,
            driver: String::new(),
            warning: None,
        };
    };
    if !out.status.success() {
        return GpuInfo {
            available: false,
            name: String::new(),
            vram_gb: 0.0,
            driver: String::new(),
            warning: None,
        };
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let Some(line) = text.lines().find(|l| !l.trim().is_empty()) else {
        return GpuInfo {
            available: false,
            name: String::new(),
            vram_gb: 0.0,
            driver: String::new(),
            warning: None,
        };
    };
    let parts: Vec<&str> = line.split(',').map(str::trim).collect();
    let name = parts.first().copied().unwrap_or("NVIDIA GPU").to_string();
    let vram_mb: f64 = parts.get(1).and_then(|s| s.parse().ok()).unwrap_or(0.0);
    let vram_gb = (vram_mb / 1024.0 * 10.0).round() / 10.0;
    let driver = parts.get(2).copied().unwrap_or("").to_string();
    let mut warning = None;
    if vram_gb > 0.0 && vram_gb < 6.0 {
        warning = Some(format!(
            "当前显存 {vram_gb:.1} GB 较小：全曲翻唱可用，但音色训练可能显存不足（建议 ≥ 6 GB）。"
        ));
    }
    GpuInfo {
        available: true,
        name,
        vram_gb,
        driver,
        warning,
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct PathHealth {
    pub path: PathBuf,
    pub available_gib: Option<f64>,
    pub is_system_drive: bool,
    pub path_length: usize,
    pub warnings: Vec<String>,
}

pub fn available_disk_bytes(path: &Path) -> Result<u64, String> {
    let mut probe = path.to_path_buf();
    while !probe.exists() {
        if !probe.pop() {
            return Err(format!("No existing ancestor for {}", path.display()));
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let wide: Vec<u16> = probe.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let mut free_bytes: u64 = 0;
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut free_bytes as *mut u64,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(format!("GetDiskFreeSpaceExW failed for {}", probe.display()));
        }
        Ok(free_bytes)
    }
    #[cfg(not(windows))]
    {
        let _ = probe;
        Ok(0)
    }
}

pub fn inspect_path_health(path: &Path) -> PathHealth {
    let s = path.to_string_lossy();
    let path_length = s.chars().count();
    let available_gib = available_disk_bytes(path)
        .ok()
        .map(|b| (b as f64) / (1024.0 * 1024.0 * 1024.0));

    let is_system_drive = if cfg!(windows) {
        let sys_drive = std::env::var("SystemDrive")
            .unwrap_or_else(|_| "C:".to_string())
            .to_ascii_uppercase();
        s.to_ascii_uppercase().starts_with(&sys_drive)
    } else {
        false
    };

    let mut warnings = Vec::new();
    if is_system_drive {
        warnings.push("当前位于系统盘，运行时与模型约占 10~13 GB，建议改选非系统盘目录。".to_string());
    }
    if let Some(gib) = available_gib {
        if gib < 20.0 {
            warnings.push(format!("目标磁盘剩余空间仅 {gib:.1} GB，建议预留 ≥ 20 GB。"));
        }
    }
    if cfg!(windows) && path_length > 100 {
        warnings.push(format!("路径较长（{path_length} 字符），建议改用更短目录（如 D:\\YoYo-RVC）。"));
    }
    if !s.is_ascii() || s.contains(' ') {
        warnings.push("路径包含中文字符或空格，建议改用纯英文无空格路径以避免底层库兼容问题。".to_string());
    }

    PathHealth {
        path: path.to_path_buf(),
        available_gib,
        is_system_drive,
        path_length,
        warnings,
    }
}

fn candidate_roots(data_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(d) = data_dir {
        roots.push(d.to_path_buf());
    }
    if let Some(res) = RESOURCE_DIR.get() {
        roots.push(res.clone());
        roots.push(res.join("_up_"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd.clone());
        if let Some(p) = cwd.parent() {
            roots.push(p.to_path_buf());
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        for a in exe.ancestors().take(6) {
            roots.push(a.to_path_buf());
        }
    }
    roots
}

pub fn detect_existing_workspace() -> Option<PathBuf> {
    for root in candidate_roots(None) {
        let has_app = root.join("app").join("rvc_studio.py").is_file();
        let has_rt = root.join("runtime").join("python").join("python.exe").is_file()
            || root.join("runtime").join("rvc-venv").join("Scripts").join("python.exe").is_file();
        let has_models = root.join("models").is_dir();
        if has_app && (has_rt || has_models) {
            return Some(root);
        }
    }
    None
}

pub fn find_studio_python(data_dir: &Path) -> Option<PathBuf> {
    let candidates = if cfg!(windows) {
        [
            data_dir.join("runtime").join("python").join("python.exe"),
            data_dir.join("runtime").join("rvc-venv").join("Scripts").join("python.exe"),
        ]
    } else {
        [
            data_dir.join("runtime").join("python").join("bin").join("python"),
            data_dir.join("runtime").join("rvc-venv").join("bin").join("python"),
        ]
    };
    candidates.into_iter().find(|p| p.is_file())
}

pub fn find_app_file(data_dir: &Path, rel: &str) -> Option<PathBuf> {
    for root in candidate_roots(Some(data_dir)) {
        let p = root.join(rel);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

pub fn open_in_file_manager(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("Path does not exist: {}", path.display()));
    }
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("explorer");
        c.arg(path);
        c
    };
    #[cfg(not(target_os = "windows"))]
    let mut cmd = {
        let mut c = Command::new("xdg-open");
        c.arg(path);
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| format!("Failed to open folder: {e}"))
}

pub struct ManagedProcess {
    child: Child,
    #[cfg(windows)]
    job: Option<WinJob>,
}

impl ManagedProcess {
    pub fn spawn(mut cmd: Command) -> Result<Self, String> {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let child = cmd.spawn().map_err(|e| format!("Failed to spawn process: {e}"))?;
        #[cfg(windows)]
        let job = WinJob::assign(&child).ok();
        Ok(Self {
            child,
            #[cfg(windows)]
            job,
        })
    }

    pub fn stdout(&mut self) -> Option<std::process::ChildStdout> {
        self.child.stdout.take()
    }

    pub fn is_running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    pub fn terminate(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        #[cfg(windows)]
        {
            self.job.take();
        }
    }
}

impl Drop for ManagedProcess {
    fn drop(&mut self) {
        self.terminate();
    }
}

#[cfg(windows)]
struct WinJob {
    handle: windows_sys::Win32::Foundation::HANDLE,
}

#[cfg(windows)]
unsafe impl Send for WinJob {}
#[cfg(windows)]
unsafe impl Sync for WinJob {}

#[cfg(windows)]
impl WinJob {
    fn assign(child: &Child) -> Result<Self, String> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err("CreateJobObjectW failed".to_string());
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const std::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                CloseHandle(job);
                return Err("SetInformationJobObject failed".to_string());
            }
            let proc_handle = child.as_raw_handle() as windows_sys::Win32::Foundation::HANDLE;
            if AssignProcessToJobObject(job, proc_handle) == 0 {
                CloseHandle(job);
                return Err("AssignProcessToJobObject failed".to_string());
            }
            Ok(Self { handle: job })
        }
    }
}

#[cfg(windows)]
impl Drop for WinJob {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.handle);
        }
    }
}
