import type { DualTheme } from '../types';
import { sanitizeDualTheme } from '../services/themeSanitizer';

export type AiProtocol = 'openai' | 'gemini' | 'anthropic';

export type AiPresetId =
  | 'deepseek'
  | 'qwen'
  | 'glm'
  | 'kimi'
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'custom';

export interface AiPresetOption {
  id: AiPresetId;
  label: string;
  protocol: AiProtocol;
  apiUrl: string;
  defaultModel: string;
  hint: string;
}

export interface AiThemeConfig {
  preset: AiPresetId;
  protocol: AiProtocol;
  apiUrl: string;
  apiKey: string;
  model: string;
  autoApplyCached: boolean;
}

export const AI_PRESETS: AiPresetOption[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai',
    apiUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    hint: 'platform.deepseek.com',
  },
  {
    id: 'qwen',
    label: '阿里云 Qwen',
    protocol: 'openai',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    hint: 'dashscope.console.aliyun.com',
  },
  {
    id: 'glm',
    label: '智谱 GLM',
    protocol: 'openai',
    apiUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    hint: 'open.bigmodel.cn',
  },
  {
    id: 'kimi',
    label: '月之暗面 Kimi',
    protocol: 'openai',
    apiUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    hint: 'platform.moonshot.cn',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini',
    apiUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    hint: 'aistudio.google.com',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai',
    apiUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    hint: 'platform.openai.com',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    apiUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    hint: 'console.anthropic.com',
  },
  {
    id: 'custom',
    label: '自定义兼容接口',
    protocol: 'openai',
    apiUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: '',
    hint: 'Ollama / LM Studio / 中转站',
  },
];

const AI_CONFIG_KEY = 'yoyo_folia_ai_config_v1';
const AI_THEME_CACHE_KEY = 'yoyo_folia_ai_themes_v1';
const MAX_CACHED_THEMES = 100;

export const DEFAULT_AI_THEME_CONFIG: AiThemeConfig = {
  preset: 'deepseek',
  protocol: 'openai',
  apiUrl: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-chat',
  autoApplyCached: true,
};

function isLocalUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

export function loadAiThemeConfig(): AiThemeConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (!raw) return DEFAULT_AI_THEME_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AiThemeConfig>;
    return {
      preset: parsed.preset ?? DEFAULT_AI_THEME_CONFIG.preset,
      protocol: parsed.protocol ?? DEFAULT_AI_THEME_CONFIG.protocol,
      apiUrl: typeof parsed.apiUrl === 'string' ? parsed.apiUrl : DEFAULT_AI_THEME_CONFIG.apiUrl,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      model: typeof parsed.model === 'string' ? parsed.model : DEFAULT_AI_THEME_CONFIG.model,
      autoApplyCached: parsed.autoApplyCached !== false,
    };
  } catch {
    return DEFAULT_AI_THEME_CONFIG;
  }
}

export function saveAiThemeConfig(cfg: AiThemeConfig): void {
  try {
    localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

export function isAiThemeConfigured(cfg: AiThemeConfig): boolean {
  if (!cfg.apiUrl.trim() || !cfg.model.trim()) return false;
  return Boolean(cfg.apiKey.trim()) || isLocalUrl(cfg.apiUrl);
}

interface CacheEntry {
  theme: DualTheme;
  savedAt: number;
}

function readCacheMap(): Record<string, CacheEntry> {
  try {
    const raw = localStorage.getItem(AI_THEME_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CacheEntry>) : {};
  } catch {
    return {};
  }
}

export function getCachedSongAiTheme(trackId: string | null | undefined): DualTheme | null {
  if (!trackId) return null;
  const entry = readCacheMap()[trackId];
  return entry?.theme ? sanitizeDualTheme(entry.theme) : null;
}

export function hasCachedSongAiTheme(trackId: string | null | undefined): boolean {
  return Boolean(getCachedSongAiTheme(trackId));
}

export function saveCachedSongAiTheme(trackId: string, dual: DualTheme): void {
  if (!trackId) return;
  try {
    const map = readCacheMap();
    map[trackId] = { theme: dual, savedAt: Date.now() };
    const entries = Object.entries(map);
    if (entries.length > MAX_CACHED_THEMES) {
      entries.sort((a, b) => (b[1]?.savedAt ?? 0) - (a[1]?.savedAt ?? 0));
      const trimmed = Object.fromEntries(entries.slice(0, MAX_CACHED_THEMES));
      localStorage.setItem(AI_THEME_CACHE_KEY, JSON.stringify(trimmed));
    } else {
      localStorage.setItem(AI_THEME_CACHE_KEY, JSON.stringify(map));
    }
  } catch {
    // ignore storage quota errors
  }
}

export async function requestAiTheme(
  cfg: AiThemeConfig,
  input: { lyricsText: string; songTitle: string; isPureMusic: boolean },
): Promise<DualTheme> {
  const res = await fetch('/api/immersive/ai-theme', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      protocol: cfg.protocol,
      apiUrl: cfg.apiUrl.trim(),
      apiKey: cfg.apiKey.trim(),
      model: cfg.model.trim(),
      lyricsText: input.lyricsText.slice(0, 2000),
      songTitle: input.songTitle,
      isPureMusic: input.isPureMusic,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    theme?: unknown;
    provider?: string;
    error?: string;
  };
  if (!res.ok || !data.theme) {
    throw new Error(data.error || `生成失败 (HTTP ${res.status})`);
  }
  const dual = sanitizeDualTheme(data.theme);
  const provider = data.provider || cfg.model.trim();
  dual.light.fontStyle = 'sans';
  dual.light.animationIntensity = 'normal';
  dual.light.provider = provider;
  dual.dark.fontStyle = 'sans';
  dual.dark.animationIntensity = 'normal';
  dual.dark.provider = provider;
  return dual;
}

export async function fetchAiModels(
  cfg: Pick<AiThemeConfig, 'protocol' | 'apiUrl' | 'apiKey'>,
): Promise<{ ok: boolean; models: string[]; error?: string }> {
  try {
    const res = await fetch('/api/immersive/ai-theme/models', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        protocol: cfg.protocol,
        apiUrl: cfg.apiUrl.trim(),
        apiKey: cfg.apiKey.trim(),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      models?: unknown;
      error?: string;
    };
    if (!res.ok || !data.ok || !Array.isArray(data.models)) {
      return { ok: false, models: [], error: data.error || `获取模型失败 (HTTP ${res.status})` };
    }
    const models = data.models.filter((m): m is string => typeof m === 'string' && m.trim().length > 0);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, models: [], error: err instanceof Error ? err.message : String(err) };
  }
}

export async function testAiThemeConnection(
  cfg: AiThemeConfig,
): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  try {
    const res = await fetch('/api/immersive/ai-theme/test', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        protocol: cfg.protocol,
        apiUrl: cfg.apiUrl.trim(),
        apiKey: cfg.apiKey.trim(),
        model: cfg.model.trim(),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      latencyMs?: number;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `连接失败 (HTTP ${res.status})` };
    }
    return { ok: true, latencyMs: data.latencyMs };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
