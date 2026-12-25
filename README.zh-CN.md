<div align="center">

<p><b><a href="README.md">English</a> · 简体中文</b></p>

<img src="assets/readme/hero-banner.svg" alt="YoYo RVC Cover Studio" width="100%" />

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Windows" />
  <img src="https://img.shields.io/badge/GPU-NVIDIA%20CUDA%2012.4-76B900?style=flat-square&logo=nvidia&logoColor=white" alt="CUDA 12.4" />
  <img src="https://img.shields.io/badge/Shell-Tauri%20v2%20(Rust)-FFC131?style=flat-square&logo=tauri&logoColor=black" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/Python-3.11%20Embedded-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.11" />
  <img src="https://img.shields.io/badge/UI-ES%20Modules%20%7C%20Zero--Build-34d399?style=flat-square" alt="Zero Build UI" />
  <img src="https://img.shields.io/badge/i18n-中文%20%2F%20English-8b5cf6?style=flat-square" alt="i18n" />
</p>

<p>
  开源本地人声训练与全曲翻唱工作台，基于 <b>fairseq-free RVC v2 + BS/Mel-Band Roformer 三阶段人声分离</b>。<br />
  所有分离、训练、推理、混音与歌词对齐均在 <b>本地 NVIDIA GPU</b> 完成，无需上传任何音频。
</p>

<p>
  <a href="#-界面预览">界面预览</a> •
  <a href="#-处理流水线">处理流水线</a> •
  <a href="#-核心功能">核心功能</a> •
  <a href="#-硬件与环境要求">硬件要求</a> •
  <a href="#-快速启动">快速启动</a> •
  <a href="#-目录结构">目录结构</a> •
  <a href="#-构建与打包">构建与打包</a>
</p>

</div>

---

## ✨ 界面预览

<div align="center">
  <img src="assets/readme/ui-showcase.gif" alt="YoYo RVC Cover Studio 界面动效演示" width="100%" />
  <p><sub>▲ 全曲翻唱工作台 · 音色采集录音棚 · 音色训练与模型库（动态轮播演示）</sub></p>
</div>

<details open>
<summary><b>展开查看高清静态截图</b></summary>

<br />

<table>
  <tr>
    <td colspan="2" align="center">
      <img src="assets/readme/cover-studio.jpg" alt="全曲翻唱工作台" width="100%" />
      <br />
      <b>① 全曲翻唱工作台</b> — 风格预设、音域对比检测、实时滚动歌词、四轨调音台与底部波形多轨播放器
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="assets/readme/recording-booth.png" alt="音色采集录音棚" width="100%" />
      <br />
      <b>② 音色采集录音棚</b> — 5 段引导稿、48kHz 无损直录、实时电平与 Hz 监测、一键人声润色
    </td>
    <td width="50%" align="center" valign="top">
      <img src="assets/readme/train-studio.jpg" alt="音色训练与模型库" width="100%" />
      <br />
      <b>③ 音色训练与模型库</b> — 多底模切换、跳过预处理选项、外部 `.pth/.index` 导入与模型融合
    </td>
  </tr>
</table>

</details>

---

## 🔄 处理流水线

<div align="center">
  <img src="assets/readme/pipeline-flow.svg" alt="本地音频处理流水线" width="100%" />
</div>

1. **素材输入 / 录音采集**：拖入多首参考歌曲，或直接打开内置录音棚录制 5 段 48kHz 无损人声（支持本地音频导入与批量润色）。
2. **三阶段分离与干声缓存**：使用 BS-Roformer / Mel-Band Roformer 完成伴奏分离、和声剥离与去混响，结果自动缓存避免重复计算。
3. **RVC v2 训练与推理**：基于 fairseq-free RVC v2 + RMVPE + ContentVec，支持 KLM / TITAN / lj1995 多底模、跨性别共振峰优化与模型融合。
4. **四轨混音与歌词对齐**：实时多轨试听与 DSP 精细混音，支持异步 MMS FA 歌词强制对齐与一键合并导出成品。

---

## 🚀 核心功能

### 🎤 全曲翻唱工作台
- **风格预设一键切换**：内置 `自然均衡`、`更像原声`、`清澈抒情`、`干声直出` 四档预设，也可自定义微调并持久化偏好。
- **音域检测与智能移调**：自动分析目标歌曲与所选声模的音域重合度（如 `重合 42%`、`F3–F#4`），一键套用推荐移调。
- **跨性别翻唱优化**：支持 `女唱男` / `男唱女` 双档位模式：
  | 模式 | 共振峰预偏移 | 智能移调范围 | 索引 / 辅音保护 | 适用场景 |
  | :--- | :---: | :--- | :--- | :--- |
  | **平衡档** (`f2m` / `m2f`) | `±2.0 st` | 允许模型 `p05–p95` 外扩 `±1 st` | 保持当前设置 | 保留部分原曲唱腔与情感 |
  | **纯正档** (`f2m_strong` / `m2f_strong`) | `±3.0 st` | 严格收紧在模型 `p05–p95` 内 | 自动抬升 `index_rate ≥ 0.85`、`protect ≥ 0.45` | 最大程度减少“半男不女”感 |

### 🎙️ 音色采集录音棚
- **5 段引导稿（中 / 英双语）**：覆盖 `温柔叙事`、`情绪起伏`、`全音素咬字`、`长音与叹息`、`明快元气`，读完约 4–5 分钟即可获得高质量训练素材。
- **48kHz 无损 PCM WAV 直录**：支持麦克风选择、实时电平表与基频 Hz 检测、空格键快速开始/停止、同段多条叠加。
- **本地录音导入与素材润色**：支持导入本地音频（含 `ffmpeg` 回退解码 `.m4a` / `.mp3` 等），提供 **稳妥润色（Studio EQ 去闷增厚）** 与 **AI 棚录重塑（Resemble Enhance）** 两种模式（单条/批量）。
  > 提示：润色功能仅建议用于**纯人声/录音素材**，带伴奏歌曲请勿开启润色。

### 🧠 音色训练、导入与模型融合
- **多底模与采样率**：支持 `48k 高清` / `40k 标准`，预训练底模支持 `自动推荐（优先 KLM）`、`KLM 4.3 X3`、`TITAN-Medium` 与 `官方原版 v2 (lj1995)`。
- **灵活预处理开关**：针对纯人声/录音素材可跳过伴奏分离、和声剥离或去混响；训练完成后自动清空表单、已选素材及录音棚缓存（失败/取消则保留便于重试）。
- **外部模型与融合**：支持导入外部 RVC v2 `.pth` / 可选 `.index` 模型；内置**模型融合（捏新声模）**，按比例混合 2～3 个现有声模快速生成专属音色。

### 🎛️ 四轨实时调音台 & DSP
- **基础混音控制**：人声 / 伴奏 / 原曲和声音量、后期混响、人声明亮度、伴奏避让（Ducking），支持**多轨实时试听**与**按当前比例一键合并**。
- **高级 DSP 效果链**：内置齿音消除（De-esser）、噪声门限（Gate）、浑浊低频调节（Mud EQ）、低切（Low-cut）、压缩（Comp）与延迟（Delay）。
- **Windows 文件安全优化**：已优化文件替换与 Range 分片释放，避免试听/合并时出现文件占用冲突。

### 🎧 沉浸听歌模式（Folia 可视化引擎）
- **一键全屏切换**：可从侧边栏或底部播放器直接切入沉浸听歌界面（`app/immersive/`），支持**全部作品 / 已喜欢**播放列表与列表循环 / 单曲循环 / 随机播放。
- **19 种歌词可视化样式 & 5 种动态背景**：内置流光、静止、调谐、心象、云阶、浮名、莫奈、群唱、倾诉、回环、镜台、时计、商籁、凝彩、绘光、雾笺、隐喻、花火、町景 19 种歌词样式，以及通用流光、莫奈、漫游、隐现、空 5 种动态背景。
- **在线歌词代理与 `.fia` 逐字歌词**：内置本地在线歌词搜索与下载代理（`/api/lyric-proxy`），可与本地 `MMS_FA` 强制对齐配合保存 `.lrc` / `.fia` 歌词。
- **AI 双色主题生成**：可选接入 OpenAI 兼容接口或本地 Ollama（`app/ai_theme.py`），按歌曲意境生成亮/暗双色主题、逐词配色与情绪描述，支持连通性测试与模型列表拉取（默认不启用，仅手动触发）。

### 📝 异步歌词对齐与桌面体验
- **异步歌词强制对齐**：基于 `MMS_FA`（`app/align_lyrics.py`）自动为翻唱成品生成时间戳歌词，支持播放页滚动高亮、`-0.5s / +0.5s` 手动校准与在线编辑。
- **波形多轨播放器**：底部固定波形条支持拖拽跳转与 `成品` / `人声` / `伴奏` 三轨秒切。
- **Tauri v2 桌面外壳**：内置 NVIDIA 显卡检测、目录健康检查、国内镜像自动探测、`uv` 一键初始化、WinJob 进程树托管、系统托盘与诊断导出。
- **零构建链 + 双语 i18n**：原生 HTML / CSS / ES Modules（`app/js/`），无需 Node 打包即可开发调试，内置完整 `zh-CN` / `en-US` 双语词条。

---

## 💻 硬件与环境要求

| 项目 | 最低要求 | 推荐配置 |
| :--- | :--- | :--- |
| **操作系统** | Windows 10 64 位 | Windows 10 / 11 64 位 |
| **显卡（必选）** | NVIDIA GPU，显存 ≥ 4 GB（仅翻唱） | NVIDIA GPU，显存 ≥ 6 GB（训练 + 翻唱） |
| **CUDA 版本** | CUDA 12.4（内嵌运行时自带） | CUDA 12.4 |
| **运行模式** | **不支持纯 CPU 模式** | 本地 GPU 全流程加速 |

---

## ⚡ 快速启动

### 直接下载预构建版本（推荐）

前往 [GitHub Releases](https://github.com/demon820308/RVC-Cover-Studio/releases) 下载最新 Windows 版本：
- **NSIS 在线安装包**：`YoYo-RVC-Studio_<version>_x64-setup.exe`
- **便携绿色压缩包**：`YoYo-RVC-Studio_<version>_x64-portable.zip`
- **校验文件**：`SHA256SUMS.txt`

### 开发 / 命令行模式

```bat
scripts\start.bat
```

指定端口或不自动打开浏览器：

```bat
scripts\start.bat --port 18765 --no-browser
```

### 自定义路径环境变量

可将 `studio.env.example` 复制为 `studio.env`，或直接设置以下环境变量：

| 变量名 | 用途 |
| :--- | :--- |
| `YOYO_OUT_DIR` | 输出目录（音色模型与翻唱成品） |
| `YOYO_MODELS_DIR` | 预训练权重与分离模型目录 |
| `YOYO_RUNTIME_DIR` | 内嵌独立 Python 运行时目录 |

---

## 📁 目录结构

```text
YoYo-RVC-Cover/
├── src-tauri/                 # Tauri v2 Rust 桌面外壳（GPU 检测、镜像探测、uv 初始化、WinJob、托盘）
├── desktop/                   # 桌面启动器与环境维护界面（zh-CN / en-US）
├── app/
│   ├── rvc_studio_ui.html     # 主工作台入口页面
│   ├── style.css              # 暗色工作台样式
│   ├── i18n.js & locales/     # 主界面中英文双语国际化
│   ├── js/                    # 零构建链 ES Modules 前端模块
│   │   ├── main.js            # 入口、偏好持久化、列表渲染、任务轮询
│   │   ├── state.js           # 共享状态、常量、API 客户端与弹窗工具
│   │   ├── detail-mixer.js    # 详情抽屉、四轨实时调音台与 WebAudio DSP
│   │   ├── player-lyrics.js   # 波形渲染、歌词滚动与播放器同步
│   │   ├── recorder.js        # 48kHz 录音棚、电平监测与素材润色
│   │   ├── modals.js          # 右键菜单、设置弹窗与模型融合弹窗
│   │   └── immersive-player.js # 沉浸式 Folia 播放器桥接与遮罩层
│   ├── immersive/             # 预构建的 Folia 沉浸播放器与可视化资源
│   ├── rvc_studio.py          # 本地 HTTP 服务入口
│   ├── rvc_manager.py         # 模型/翻唱/任务生命周期管理
│   ├── rvc_worker.py          # GPU 推理与训练后台工作进程
│   ├── voice_enhance.py       # Studio EQ / Resemble Enhance 人声润色
│   ├── align_lyrics.py        # 异步 MMS_FA 歌词强制对齐
│   ├── ai_theme.py            # 可选 LLM 代理（AI 亮/暗双色主题生成）
│   └── rvc/                   # fairseq-free RVC v2 核心实现
├── runtime/                   # 内嵌独立 Python 3.11（CUDA 12.4）与 uv.exe
├── models/                    # 预训练权重与分离模型（rvc/、separator/、resemble-enhance/）
├── data/                      # 用户数据（voice-models/、voice-covers/、tmp/）
├── assets/                    # 应用图标、内置封面与 README 展示素材（assets/readme/）
├── scripts/                   # 启动、运行时构建、在线/离线打包、i18n 校验脚本
│   └── folia-embed/           # Folia 嵌入包装源码与 Vite 配置
└── tests/                     # 阶段测试、模型融合、分离缓存、增强与 DSP 测试
```

---

## 🛠️ 构建、测试与打包

### 校验与测试

```bat
runtime\python\python.exe scripts\check-i18n.py
runtime\python\python.exe tests\test_stage1.py
runtime\python\python.exe tests\test_model_merge.py
runtime\python\python.exe tests\test_sep_cache.py
runtime\python\python.exe tests\test_voice_enhance.py
runtime\python\python.exe tests\test_enhancements.py
```

### Tauri v2 构建与分发

```powershell
# 重建独立便携 Python 运行时
.\scripts\build-portable-runtime.ps1

# 打包轻量在线安装包（NSIS）
.\scripts\package-online.ps1

# 打包解压即用离线整合包
.\scripts\package-offline.ps1
```

---

## ❓ 常见问题

- **为什么不能用纯 CPU 运行？**
  人声三阶段分离、RVC 训练/推理与歌词对齐均深度依赖 PyTorch CUDA 加速，项目定位为本地 NVIDIA GPU 桌面工作台。
- **训练完成后为什么表单和录音棚清空了？**
  仅在**训练成功**后自动清空模型名、轮数、已选素材、预处理勾选项与录音棚录音，防止下次训练误用旧名称或错误的“跳过伴奏分离”选项；`采样率` 与 `预训练底模` 偏好会保留，**失败或取消时不会清空**，方便直接重试。
- **录音棚素材润色要对所有音频开吗？**
  不要。润色仅适合纯人声/干声录音，带伴奏的歌曲请先走三阶段分离，不要直接润色。

---

## 📄 开源协议与致谢

本项目自身代码采用 [MIT License](LICENSE)。所有音频处理 100% 在本地 NVIDIA GPU 上完成，**请仅使用您拥有合法授权的人声与音频素材**；仅在主动使用在线歌词搜索或自行配置的 AI 主题接口时，才会发送歌名/歌词等元数据。

上游开源项目与模型致谢：
- [RVC v2](https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI) (MIT)
- [`audio-separator`](https://github.com/nomadkaraoke/python-audio-separator) (MIT)
- RMVPE · ContentVec · BS-Roformer / Mel-Band-Roformer
- KLM / TITAN 预训练底模社区作者 · Resemble Enhance · MMS Forced Alignment
