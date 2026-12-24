# YoYo RVC Cover Studio

开源本地人声训练与全曲翻唱工作台（基于 fairseq-free RVC v2 + BS/Mel-Band Roformer 三阶段人声分离），采用与 Ace-Music-Studio 一致的 **Tauri v2 (Rust) + 零前端构建链 HTML/CSS/ES Modules + 内嵌独立 Python 3.11 (CUDA 12.4)** 架构，支持中英文双语与在线/离线双形态分发。

## 硬件要求

- **仅支持 NVIDIA CUDA 显卡**（CUDA 12.4，建议显存 ≥ 6 GB，仅翻唱建议 ≥ 4 GB；不支持纯 CPU 模式）
- Windows 10/11 64 位

## 目录结构

- `src-tauri/`：Tauri v2 Rust 桌面外壳（NVIDIA 显卡检测、目录健康检查、国内镜像自动探测、`uv` 一键初始化、WinJob 进程树托管、系统托盘与诊断导出）
- `desktop/`：桌面启动器与环境维护界面（`zh-CN` / `en-US`）
- `app/`：主工作台前端（`rvc_studio_ui.html`、`style.css`、`i18n.js`、`locales/`）与本地服务（`rvc_studio.py`、`rvc_manager.py`、`rvc_worker.py`、`rvc/`）
- `runtime/`：内嵌独立 Python 3.11（`runtime/python/`，无外部 `pyvenv.cfg` 依赖）与 `runtime/tools/uv.exe`
- `models/`：预训练权重与分离模型（`rvc/`、`separator/`）
- `data/`：音色模型（`voice-models/`）与翻唱成品（`voice-covers/`）
- `scripts/`：`start.bat`、`build-portable-runtime.ps1`、`package-online.ps1`、`package-offline.ps1`、`check-i18n.py`

## 快速启动（开发 / 命令行模式）

```bat
scripts\start.bat
```

如需指定端口或不自动打开浏览器：

```bat
scripts\start.bat --port 18765 --no-browser
```

可通过环境变量或复制 `studio.env.example` 为 `studio.env` 自定义目录：`YOYO_OUT_DIR`、`YOYO_MODELS_DIR`、`YOYO_RUNTIME_DIR`。

## 构建与打包（Tauri v2）

- **校验国际化与阶段 1 测试**：
  ```bat
  runtime\python\python.exe scripts\check-i18n.py
  runtime\python\python.exe tests\test_stage1.py
  ```
- **重建独立便携 Python 运行时**：
  ```powershell
  .\scripts\build-portable-runtime.ps1
  ```
- **打包轻量在线安装包（NSIS）**：
  ```powershell
  .\scripts\package-online.ps1
  ```
- **打包解压即用离线整合包**：
  ```powershell
  .\scripts\package-offline.ps1
  ```

## 开源协议与致谢

本项目自身代码采用 [MIT License](LICENSE)。所有音频均在本地 NVIDIA GPU 上处理，请仅使用您拥有合法授权的人声与音频素材。

上游开源项目与模型致谢：RVC v2 (MIT)、`audio-separator` (MIT)、RMVPE、ContentVec、BS-Roformer / Mel-Band-Roformer、KLM / TITAN 预训练底模社区作者。
