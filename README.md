# YoYo RVC Cover Studio

独立版 YoYo 人声训练与翻唱工作台（基于 fairseq-free RVC v2 + Roformer 人声分离），已与 `ACE-Music` 完全解耦。

## 目录结构

- `app/`：`rvc_studio.py`（HTTP 服务与前端界面）、`rvc_manager.py`（任务编排与混音）、`rvc_worker.py`（训练/推理/分离/权重校验）、`rvc/`（模型结构与 RMVPE）
- `assets/`：应用图标
- `scripts/start.bat`：Windows 一键启动脚本
- `data/`：音色模型（`voice-models/`）与翻唱成品（`voice-covers/`）
- `models/`：预训练权重与分离模型（`rvc/`、`separator/`）
- `runtime/rvc-venv/`：独立 Python 虚拟环境
- `requirements.txt`：从现有 `rvc-venv` 导出的已安装包清单

## 启动方式

双击或运行：

```bat
scripts\start.bat
```

如需指定端口或不自动打开浏览器：

```bat
scripts\start.bat --port 18765 --no-browser
```

可通过环境变量或复制 `studio.env.example` 为 `studio.env` 自定义目录：`YOYO_OUT_DIR`、`YOYO_MODELS_DIR`、`YOYO_RUNTIME_DIR`。
