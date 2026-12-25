import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Eye, EyeOff, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';
import {
  AI_PRESETS,
  fetchAiModels,
  testAiThemeConnection,
  type AiPresetId,
  type AiProtocol,
  type AiThemeConfig,
} from './aiThemeService';

interface AiThemeSettingsModalProps {
  isOpen: boolean;
  isDaylight: boolean;
  config: AiThemeConfig;
  canGenerateNow: boolean;
  onClose: () => void;
  onSave: (cfg: AiThemeConfig) => void;
  onSaveAndGenerate: (cfg: AiThemeConfig) => void;
}

export const AiThemeSettingsModal: React.FC<AiThemeSettingsModalProps> = ({
  isOpen,
  isDaylight,
  config,
  canGenerateNow,
  onClose,
  onSave,
  onSaveAndGenerate,
}) => {
  const [draft, setDraft] = useState<AiThemeConfig>(config);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const fetchSeqRef = useRef(0);
  const comboRef = useRef<HTMLDivElement | null>(null);

  const canFetchModels = useCallback((cfg: Pick<AiThemeConfig, 'apiUrl' | 'apiKey'>) => {
    const raw = cfg.apiUrl.trim();
    if (!/^https?:\/\/.+/i.test(raw)) return false;
    if (cfg.apiKey.trim()) return true;
    try {
      const h = new URL(raw).hostname.toLowerCase();
      return h === 'localhost' || h === '127.0.0.1' || h === '::1';
    } catch {
      return false;
    }
  }, []);

  const loadModels = useCallback(async (cfg: AiThemeConfig, openAfter = false) => {
    if (!canFetchModels(cfg)) return;
    const seq = ++fetchSeqRef.current;
    setLoadingModels(true);
    setModelsError(null);
    const res = await fetchAiModels({
      protocol: cfg.protocol,
      apiUrl: cfg.apiUrl,
      apiKey: cfg.apiKey,
    });
    if (fetchSeqRef.current !== seq) return;
    setLoadingModels(false);
    if (res.ok) {
      setModels(res.models);
      setModelsError(null);
      if (res.models.length > 0) {
        setDraft((prev) => (prev.model.trim() ? prev : { ...prev, model: res.models[0] }));
        if (openAfter) setDropdownOpen(true);
      }
    } else {
      setModels([]);
      setModelsError(res.error || '获取模型列表失败');
    }
  }, [canFetchModels]);

  useEffect(() => {
    if (isOpen) {
      setDraft(config);
      setTestResult(null);
      setShowKey(false);
      setModels([]);
      setModelsError(null);
      setDropdownOpen(false);
    }
  }, [isOpen, config]);

  // Auto-fetch models when apiUrl + apiKey (or localhost url) are ready
  useEffect(() => {
    if (!isOpen || !canFetchModels(draft)) return;
    const timer = window.setTimeout(() => {
      void loadModels(draft, false);
    }, 500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, draft.protocol, draft.apiUrl, draft.apiKey]);

  // Close dropdown on outside click
  useEffect(() => {
    if (!dropdownOpen) return;
    const onDown = (e: MouseEvent) => {
      if (comboRef.current && !comboRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [dropdownOpen]);

  const displayedModels = useMemo(() => {
    const q = draft.model.trim().toLowerCase();
    if (!q) return models;
    // If current value is an exact match, show full list so user can switch easily
    if (models.some((m) => m.toLowerCase() === q)) return models;
    const matched = models.filter((m) => m.toLowerCase().includes(q));
    return matched.length > 0 ? matched : models;
  }, [models, draft.model]);

  if (!isOpen) return null;

  const surfaceCls = isDaylight
    ? 'bg-white/92 text-neutral-900 border-black/10 shadow-2xl'
    : 'bg-neutral-900/92 text-neutral-100 border-white/12 shadow-2xl';
  const mutedTextCls = isDaylight ? 'text-neutral-500' : 'text-neutral-400';
  const inputCls = isDaylight
    ? 'bg-black/[0.04] border-black/12 text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900/40'
    : 'bg-white/[0.06] border-white/12 text-neutral-100 placeholder:text-neutral-500 focus:border-white/35';
  const chipIdleCls = isDaylight
    ? 'bg-black/[0.04] border-black/10 text-neutral-700 hover:bg-black/[0.08]'
    : 'bg-white/[0.06] border-white/10 text-neutral-300 hover:bg-white/[0.12]';
  const chipActiveCls = isDaylight
    ? 'bg-neutral-900 border-neutral-900 text-white'
    : 'bg-white border-white text-neutral-950';
  const subtleBtnCls = isDaylight
    ? 'border-black/12 bg-black/[0.04] text-neutral-800 hover:bg-black/[0.08]'
    : 'border-white/14 bg-white/[0.06] text-neutral-100 hover:bg-white/[0.12]';
  const primaryBtnCls = isDaylight
    ? 'bg-neutral-900 text-white hover:bg-neutral-800'
    : 'bg-white text-neutral-950 hover:bg-neutral-200';

  const handleSelectPreset = (id: AiPresetId) => {
    const preset = AI_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setTestResult(null);
    setModels([]);
    setModelsError(null);
    setDropdownOpen(false);
    setDraft((prev) => ({
      ...prev,
      preset: preset.id,
      protocol: preset.protocol,
      apiUrl: preset.apiUrl,
      model: preset.defaultModel,
    }));
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await testAiThemeConnection(draft);
    setTesting(false);
    if (res.ok) {
      setTestResult({ ok: true, text: `连接成功（${res.latencyMs ?? 0}ms）` });
    } else {
      setTestResult({ ok: false, text: res.error || '连接失败' });
    }
  };

  const activePreset = AI_PRESETS.find((p) => p.id === draft.preset);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/45 backdrop-blur-md"
      onClick={onClose}
      data-testid="yoyo-ai-theme-settings-modal"
    >
      <div
        className={`w-full max-w-[520px] rounded-2xl border backdrop-blur-xl p-5 flex flex-col gap-4 ${surfaceCls}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="AI 主题模型配置"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center border ${isDaylight ? 'bg-black/[0.04] border-black/10' : 'bg-white/[0.08] border-white/12'}`}>
              <Sparkles size={17} />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold leading-tight">AI 主题模型配置</h2>
              <p className={`text-[12px] mt-0.5 ${mutedTextCls}`}>
                调用文本大模型，根据歌名与歌词生成亮暗双配色 JSON 主题
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className={`w-8 h-8 rounded-full flex items-center justify-center border transition ${subtleBtnCls}`}
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className={`text-[12px] font-medium ${mutedTextCls}`}>选择服务商预设</div>
          <div className="grid grid-cols-4 gap-1.5">
            {AI_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`px-2 py-1.5 rounded-lg border text-[12px] font-medium truncate transition ${
                  draft.preset === preset.id ? chipActiveCls : chipIdleCls
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          {draft.preset === 'custom' && (
            <label className="flex flex-col gap-1 text-[12px]">
              <span className={mutedTextCls}>接口协议</span>
              <select
                value={draft.protocol}
                onChange={(e) => setDraft((p) => ({ ...p, protocol: e.target.value as AiProtocol }))}
                className={`h-9 rounded-lg border px-2.5 text-[13px] outline-none ${inputCls}`}
              >
                <option value="openai" className="text-neutral-900">OpenAI 兼容 (/chat/completions)</option>
                <option value="gemini" className="text-neutral-900">Google Gemini</option>
                <option value="anthropic" className="text-neutral-900">Anthropic Messages</option>
              </select>
            </label>
          )}

          <label className="flex flex-col gap-1 text-[12px]">
            <span className={mutedTextCls}>接口地址 (Base URL)</span>
            <input
              type="text"
              value={draft.apiUrl}
              onChange={(e) => setDraft((p) => ({ ...p, apiUrl: e.target.value }))}
              placeholder="https://api.deepseek.com/v1"
              className={`h-9 rounded-lg border px-3 text-[13px] outline-none transition ${inputCls}`}
            />
          </label>

          <div className="flex flex-col gap-1 text-[12px]" ref={comboRef}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className={mutedTextCls}>模型名称</span>
                {loadingModels ? (
                  <span className={`text-[11px] inline-flex items-center gap-1 ${mutedTextCls}`}>
                    <Loader2 size={11} className="animate-spin" />
                    加载中…
                  </span>
                ) : models.length > 0 ? (
                  <span className={`text-[11px] ${isDaylight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                    已获取 {models.length} 个模型
                  </span>
                ) : modelsError ? (
                  <span className={`text-[11px] truncate max-w-[200px] ${isDaylight ? 'text-red-600' : 'text-red-400'}`} title={modelsError}>
                    {modelsError}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                data-testid="yoyo-ai-refresh-models-btn"
                disabled={loadingModels || !canFetchModels(draft)}
                onClick={() => void loadModels(draft, true)}
                className={`text-[11px] inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition disabled:opacity-40 ${mutedTextCls} hover:opacity-100`}
                title="从接口获取可用模型列表"
              >
                <RefreshCw size={11} className={loadingModels ? 'animate-spin' : ''} />
                刷新列表
              </button>
            </div>
            <div className="relative">
              <input
                type="text"
                data-testid="yoyo-ai-model-input"
                value={draft.model}
                onFocus={() => {
                  if (models.length > 0) setDropdownOpen(true);
                }}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, model: e.target.value }));
                  if (models.length > 0) setDropdownOpen(true);
                }}
                placeholder={activePreset?.defaultModel || '例如 deepseek-chat / qwen-plus'}
                className={`h-9 w-full rounded-lg border pl-3 pr-9 text-[13px] outline-none transition ${inputCls}`}
              />
              <button
                type="button"
                data-testid="yoyo-ai-model-dropdown-btn"
                aria-label="展开模型下拉列表"
                onClick={() => {
                  if (models.length > 0) {
                    setDropdownOpen((v) => !v);
                  } else if (!loadingModels && canFetchModels(draft)) {
                    void loadModels(draft, true);
                  }
                }}
                className={`absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded ${mutedTextCls} hover:opacity-100 opacity-80`}
              >
                <ChevronDown size={15} className={`transition-transform ${dropdownOpen ? 'rotate-180' : ''}`} />
              </button>
              {dropdownOpen && displayedModels.length > 0 && (
                <div
                  data-testid="yoyo-ai-model-dropdown"
                  className={`absolute left-0 right-0 top-full mt-1 z-20 max-h-48 overflow-y-auto rounded-lg border shadow-xl backdrop-blur-xl py-1 ${
                    isDaylight
                      ? 'bg-white/95 border-black/12 text-neutral-900'
                      : 'bg-neutral-900/95 border-white/14 text-neutral-100'
                  }`}
                >
                  {displayedModels.map((m) => {
                    const selected = draft.model.trim() === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setDraft((p) => ({ ...p, model: m }));
                          setDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 text-[12.5px] truncate transition ${
                          selected
                            ? isDaylight
                              ? 'bg-neutral-900 text-white font-medium'
                              : 'bg-white text-neutral-950 font-medium'
                            : isDaylight
                              ? 'hover:bg-black/[0.06]'
                              : 'hover:bg-white/[0.10]'
                        }`}
                      >
                        {m}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <label className="flex flex-col gap-1 text-[12px]">
            <div className="flex items-center justify-between">
              <span className={mutedTextCls}>API Key（仅保存在当前浏览器本地）</span>
              {activePreset?.hint && <span className={`text-[11px] ${mutedTextCls}`}>{activePreset.hint}</span>}
            </div>
            <div className="relative flex items-center">
              <input
                type={showKey ? 'text' : 'password'}
                value={draft.apiKey}
                onChange={(e) => setDraft((p) => ({ ...p, apiKey: e.target.value }))}
                placeholder={draft.preset === 'custom' ? '本地 Ollama 等可留空' : 'sk-...'}
                className={`h-9 w-full rounded-lg border pl-3 pr-9 text-[13px] outline-none transition ${inputCls}`}
                data-testid="yoyo-ai-api-key-input"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                className={`absolute right-2 p-1 rounded ${mutedTextCls} hover:opacity-100 opacity-80`}
              >
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </label>

          <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer select-none">
            <span className="text-[12.5px]">切歌时自动应用已缓存的 AI 主题</span>
            <input
              type="checkbox"
              checked={draft.autoApplyCached}
              onChange={(e) => setDraft((p) => ({ ...p, autoApplyCached: e.target.checked }))}
              className="w-4 h-4 accent-neutral-700"
            />
          </label>
        </div>

        {testResult && (
          <div
            className={`text-[12px] px-3 py-2 rounded-lg border ${
              testResult.ok
                ? isDaylight
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-emerald-950/50 border-emerald-500/30 text-emerald-300'
                : isDaylight
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-red-950/50 border-red-500/30 text-red-300'
            }`}
          >
            {testResult.text}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={testing}
            onClick={() => void handleTest()}
            className={`h-9 px-3 rounded-lg border text-[12.5px] font-medium inline-flex items-center gap-1.5 transition disabled:opacity-60 ${subtleBtnCls}`}
          >
            {testing && <Loader2 size={13} className="animate-spin" />}
            测试连接
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onSave(draft);
                onClose();
              }}
              className={`h-9 px-3.5 rounded-lg border text-[12.5px] font-medium transition ${subtleBtnCls}`}
            >
              仅保存
            </button>
            <button
              type="button"
              disabled={!canGenerateNow}
              onClick={() => {
                onSaveAndGenerate(draft);
                onClose();
              }}
              className={`h-9 px-4 rounded-lg text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition disabled:opacity-45 ${primaryBtnCls}`}
              data-testid="yoyo-ai-save-generate-btn"
            >
              <Sparkles size={13} />
              保存并生成主题
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
