<div align="center">

<p><b>English · <a href="README.zh-CN.md">简体中文</a></b></p>

<img src="assets/readme/hero-banner-en.svg" alt="YoYo RVC Cover Studio" width="100%" />

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Windows" />
  <img src="https://img.shields.io/badge/GPU-NVIDIA%20CUDA%2012.4-76B900?style=flat-square&logo=nvidia&logoColor=white" alt="CUDA 12.4" />
  <img src="https://img.shields.io/badge/Shell-Tauri%20v2%20(Rust)-FFC131?style=flat-square&logo=tauri&logoColor=black" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/Python-3.11%20Embedded-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.11" />
  <img src="https://img.shields.io/badge/UI-ES%20Modules%20%7C%20Zero--Build-34d399?style=flat-square" alt="Zero Build UI" />
  <img src="https://img.shields.io/badge/i18n-English%20%2F%20中文-8b5cf6?style=flat-square" alt="i18n" />
</p>

<p>
  Open-source local voice training and full-song cover studio built on <b>fairseq-free RVC v2 + 3-stage BS/Mel-Band Roformer separation</b>.<br />
  Separation, training, inference, live mixing, and lyrics alignment all run on your <b>local NVIDIA GPU</b> — no audio is ever uploaded.
</p>

<p>
  <a href="#-interface-preview">Preview</a> •
  <a href="#-local-pipeline">Pipeline</a> •
  <a href="#-features">Features</a> •
  <a href="#-requirements">Requirements</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-project-structure">Structure</a> •
  <a href="#-build-test--packaging">Build &amp; Test</a>
</p>

</div>

---

## ✨ Interface Preview

<div align="center">
  <img src="assets/readme/ui-showcase-en.gif" alt="YoYo RVC Cover Studio UI Showcase" width="100%" />
  <p><sub>▲ Voice Train &amp; Synced Lyrics · Voice Recording Booth · Cover Art &amp; 4-Track Live Mixer (animated showcase)</sub></p>
</div>

<details open>
<summary><b>Click to expand high-resolution screenshots</b></summary>

<br />

<table>
  <tr>
    <td colspan="2" align="center">
      <img src="assets/readme/train-lyrics-en.jpg" alt="Voice Train and Synced Lyrics" width="100%" />
      <br />
      <b>① Voice Train &amp; Synced Lyrics</b> — Pretrained base selection, model library, auto-aligned lyrics with offset controls, and 4-track live mixer
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="assets/readme/recording-booth-en.png" alt="Voice Recording Booth" width="100%" />
      <br />
      <b>② Voice Recording Booth</b> — 5 guided scripts, 48kHz lossless WAV recording, live input meter &amp; Hz readout, and one-click vocal polish
    </td>
    <td width="50%" align="center" valign="top">
      <img src="assets/readme/train-cover-en.jpg" alt="Cover Art and 4-Track Live Mixer" width="100%" />
      <br />
      <b>③ Cover Art, Range Match &amp; Mixer</b> — External `.pth/.index` import, Voice Model Merge, range compatibility bars, and real-time stem mixing
    </td>
  </tr>
</table>

</details>

---

## 🔄 Local Pipeline

<div align="center">
  <img src="assets/readme/pipeline-flow-en.svg" alt="Local Audio Processing Pipeline" width="100%" />
</div>

1. **Audio Input / 48kHz Recording**: Drop reference songs or record directly inside the built-in 5-script booth (local audio import & batch vocal polish supported).
2. **3-Stage Separation & Dry Cache**: BS-Roformer / Mel-Band Roformer handle vocal isolation, backing-vocal removal, and dereverb with automatic caching.
3. **RVC v2 Training & Conversion**: Powered by fairseq-free RVC v2 + RMVPE + ContentVec, with KLM / TITAN / lj1995 bases, cross-gender formant shifting, and model merging.
4. **4-Track Live Mix & Lyrics Alignment**: Real-time multi-stem preview with DSP controls, async `MMS_FA` forced lyrics alignment, and one-click render & merge.

---

## 🚀 Features

### 🎤 Full-Song Cover Studio
- **Style Presets**: Switch quickly between Balanced, Similar, Airy, and Dry presets, or fine-tune every parameter with persistent preferences.
- **Range Detection & Smart Pitch**: Measures overlap between the target song and voice model range (e.g. `42% match`, `G2–B3` vs `F#3–F#4`) and applies the suggested pitch shift in one click.
- **Cross-Gender Modes**: Supports both `Female → Male` and `Male → Female` in two tiers:
  | Mode | Formant Pre-Shift | Smart Pitch Range | Index / Protect | Best For |
  | :--- | :---: | :--- | :--- | :--- |
  | **Balanced** (`f2m` / `m2f`) | `±2.0 st` | Model `p05–p95` `±1 st` | Keep current settings | Preserving more original phrasing & tone |
  | **Strong** (`f2m_strong` / `m2f_strong`) | `±3.0 st` | Strictly within model `p05–p95` | Auto-raises `index_rate ≥ 0.85`, `protect ≥ 0.45` | Reducing blended/ambiguous gender timbre |

### 🎙️ Voice Recording Booth
- **5 Guided Scripts (EN & ZH)**: Covers *Warm Narrative*, *Emotional Range*, *Crisp Articulation*, *Sustained Vowels*, and *Bright & Upbeat* (~4–5 min total).
- **48kHz Lossless PCM WAV**: Microphone picker, live input level meter and pitch Hz monitor, Spacebar start/stop shortcut, and multi-take stacking per script.
- **Import & Vocal Polish**: Imports local audio (with `ffmpeg` fallback decoding for `.m4a` / `.mp3`, etc.) and supports single/batch **Studio Polish (EQ + Warmth)** and **AI Resemble Enhance**.
  > Note: Vocal polish is intended for **dry solo vocals / mic recordings** only — do not run it on songs with accompaniment.

### 🧠 Voice Training, Import & Model Merge
- **Sample Rates & Pretrained Bases**: Choose `48k HD` or `40k`, with `Auto (Prefer KLM)`, `KLM 4.3 X3`, `TITAN-Medium`, or official `v2 (lj1995)`.
- **Flexible Preprocessing**: Skip music separation, backing-vocal removal, or dereverb when training on clean recordings. On **successful** training completion, the form, uploaded clips, preprocessing checkboxes, and recording booth takes reset automatically (failures/cancellations keep everything intact for retry).
- **Import & Merge**: Import external RVC v2 `.pth` / optional `.index` models, or blend 2–3 existing voice models in seconds to craft a unique timbre.

### 🎛️ 4-Track Live Mixer & DSP
- **Core Controls**: Vocals, Instrumental, Backing, Reverb, Presence, and Instrumental Ducking — preview live across stems and click **Render & Merge** to export.
- **Advanced DSP Chain**: De-esser, Noise Gate, Mud EQ, Low-cut, Compressor, and Delay.
- **Windows File Safety**: Optimized atomic file replacement and HTTP Range handle cleanup to prevent file-locking conflicts during playback and merging.

### 🎧 Immersive Listening Mode (Folia Renderer)
- **One-Click Fullscreen Switch**: Toggle straight from the sidebar or bottom player bar into the immersive player (`app/immersive/`), with **All Covers** / **Liked** playlists and repeat/shuffle controls.
- **19 Lyric Visualizers & 5 Dynamic Backdrops**: Choose from Luminous, Still, Tune, Mindscape, Partita, Fume, Monet, Cappella, Tilt, Claddagh, Diorama, Pendolo, Sonnet, Tempera, Lumiere, Nebbia, Metaphor, Hanabi, and Machi, paired with 5 dynamic backdrops (Common, Monet, Nomand, Latent, Sora).
- **Online Lyric Proxy & `.fia` Word-Level Lyrics**: Built-in local proxy (`/api/lyric-proxy`) for online lyric search and download, saving `.lrc` / `.fia` lyrics alongside local `MMS_FA` forced alignment.
- **AI Dual-Mode Theme Generator**: Optional OpenAI-compatible / local Ollama endpoint (`app/ai_theme.py`) generates synced light/dark palettes, word colors, and mood themes, with connection testing and model list lookup (strictly opt-in).

### 📝 Async Lyrics Alignment & Desktop Shell
- **Async Forced Alignment**: Powered by `MMS_FA` (`app/align_lyrics.py`) for automatic timestamped lyrics, with live scrolling, `-0.5s / +0.5s` offset nudge, reset, and inline editing.
- **Waveform Multi-Stem Player**: Bottom bar supports seeking and instant switching between `Mix`, `Vocal`, and `Inst`.
- **Tauri v2 Desktop Shell**: NVIDIA GPU detection, health checks, mirror probing, one-click `uv` environment setup, WinJob process tree management, system tray, and diagnostic export.
- **Zero-Build ES Modules + Bilingual i18n**: Plain HTML/CSS/ES Modules (`app/js/`) with full `en-US` and `zh-CN` translations.

---

## 💻 Requirements

| Component | Minimum | Recommended |
| :--- | :--- | :--- |
| **OS** | Windows 10 64-bit | Windows 10 / 11 64-bit |
| **GPU (required)** | NVIDIA GPU, ≥ 4 GB VRAM (cover only) | NVIDIA GPU, ≥ 6 GB VRAM (train + cover) |
| **CUDA** | CUDA 12.4 (bundled runtime) | CUDA 12.4 |
| **Runtime Mode** | **CPU-only mode is not supported** | Local NVIDIA GPU acceleration |

---

## ⚡ Quick Start

### Prebuilt Windows Release (Recommended)

Download the latest build from [GitHub Releases](https://github.com/demon820308/RVC-Cover-Studio/releases):
- **NSIS Online Installer**: `YoYo-RVC-Studio_<version>_x64-setup.exe`
- **Portable Archive**: `YoYo-RVC-Studio_<version>_x64-portable.zip`
- **Checksums**: `SHA256SUMS.txt`

### Dev / CLI Mode

```bat
scripts\start.bat
```

Custom port or headless launch:

```bat
scripts\start.bat --port 18765 --no-browser
```

### Environment Variables

Copy `studio.env.example` to `studio.env` or set these variables directly:

| Variable | Purpose |
| :--- | :--- |
| `YOYO_OUT_DIR` | Output directory (voice models & finished covers) |
| `YOYO_MODELS_DIR` | Pretrained RVC weights & separator models directory |
| `YOYO_RUNTIME_DIR` | Embedded standalone Python runtime directory |

---

## 📁 Project Structure

```text
YoYo-RVC-Cover/
├── src-tauri/                 # Tauri v2 Rust desktop shell (GPU check, mirror probe, uv setup, WinJob, tray)
├── desktop/                   # Launcher & environment maintenance UI (en-US / zh-CN)
├── app/
│   ├── rvc_studio_ui.html     # Main studio UI entry
│   ├── style.css              # Dark studio stylesheet
│   ├── i18n.js & locales/     # Bilingual i18n dictionaries
│   ├── js/                    # Zero-build ES Modules frontend
│   │   ├── main.js            # Entry, prefs, lists, job polling
│   │   ├── state.js           # Shared state, constants, API client & modals
│   │   ├── detail-mixer.js    # Detail drawer, 4-track live mixer & WebAudio DSP
│   │   ├── player-lyrics.js   # Waveform renderer, lyrics sync & player
│   │   ├── recorder.js        # 48kHz recording booth, level meter & polish
│   │   ├── modals.js          # Context menu, settings & model merge dialogs
│   │   └── immersive-player.js # Immersive Folia player bridge & overlay
│   ├── immersive/             # Prebuilt Folia immersive player & visualizers
│   ├── rvc_studio.py          # Local HTTP server entry
│   ├── rvc_manager.py         # Model / cover / job lifecycle manager
│   ├── rvc_worker.py          # Background GPU training & inference worker
│   ├── voice_enhance.py       # Studio EQ / Resemble Enhance vocal polish
│   ├── align_lyrics.py        # Async MMS_FA lyrics forced alignment
│   ├── ai_theme.py            # Optional LLM proxy for AI dual light/dark themes
│   └── rvc/                   # fairseq-free RVC v2 core
├── runtime/                   # Embedded standalone Python 3.11 (CUDA 12.4) & uv.exe
├── models/                    # Pretrained weights & separators (rvc/, separator/, resemble-enhance/)
├── data/                      # User data (voice-models/, voice-covers/, tmp/)
├── assets/                    # App icon, built-in covers & README visuals (assets/readme/)
├── scripts/                   # Start, runtime build, packaging, i18n check & folia-embed/
│   └── folia-embed/           # Folia embed wrapper source & Vite config
└── tests/                     # Stage, model merge, separation cache, enhance & DSP tests
```

---

## 🛠️ Build, Test & Packaging

### Validation & Tests

```bat
runtime\python\python.exe scripts\check-i18n.py
runtime\python\python.exe tests\test_stage1.py
runtime\python\python.exe tests\test_model_merge.py
runtime\python\python.exe tests\test_sep_cache.py
runtime\python\python.exe tests\test_voice_enhance.py
runtime\python\python.exe tests\test_enhancements.py
```

### Tauri v2 Packaging

```powershell
# Rebuild standalone portable Python runtime
.\scripts\build-portable-runtime.ps1

# Build lightweight online installer (NSIS)
.\scripts\package-online.ps1

# Build ready-to-run offline bundle
.\scripts\package-offline.ps1
```

---

## ❓ FAQ

- **Why is CPU-only mode not supported?**
  Three-stage separation, RVC training/inference, and forced lyrics alignment rely heavily on PyTorch CUDA acceleration. This app is built specifically for local NVIDIA GPUs.
- **Why do the training form and recording booth clear after training finishes?**
  Only on **successful** training completion do the model name, epochs, uploaded clips, preprocessing checkboxes, and recording booth takes reset (preventing accidental reuse of old names or vocal-only flags). `Sample Rate` and `Pretrained Base` preferences are preserved, and failures/cancellations leave everything intact for retry.
- **Should I run vocal polish on every audio file?**
  No. Vocal polish is only for dry solo vocals or mic recordings — songs with accompaniment should go through 3-stage separation instead.

---

## 📄 License & Credits

Source code in this repository is licensed under the [MIT License](LICENSE). All audio processing stays 100% local on your NVIDIA GPU — **please only use vocals and audio you have legal rights to process**. Optional online lyric lookup and user-configured AI theme endpoints send only song metadata/lyrics when explicitly used.

Upstream open-source projects and model credits:
- [RVC v2](https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI) (MIT)
- [`audio-separator`](https://github.com/nomadkaraoke/python-audio-separator) (MIT)
- RMVPE · ContentVec · BS-Roformer / Mel-Band-Roformer
- KLM / TITAN pretrained base authors · Resemble Enhance · MMS Forced Alignment
