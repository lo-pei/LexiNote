import { getDb, nowIso } from '../../db';
import {
  CUSTOM_PROVIDER_ID,
  PROVIDER_CATALOG,
  findProvider,
  normalizeBaseUrl,
  providerForBaseUrl,
  type ProviderKind,
} from './catalog';

/**
 * AI 接口配置的读写层。
 *
 * 为什么要有这一层：原先只认环境变量，装在 Program Files 里的桌面版用户
 * 根本没有改 `.env.local` 的入口，「配置模型」这件事在产品上等于不存在。
 * 现在配置可以存在数据库里，界面上填完立即生效，环境变量退为兜底
 * （部署机想统一锁死模型时，删掉库里的记录、只留 env 即可）。
 *
 * 三条约定：
 * 1. **密钥不回落前端**：读接口只返回尾号与是否已配置，原文不出服务端。
 * 2. **不进日志**：这里不打任何含 key 的字符串。
 * 3. **明文存本机 SQLite**：这是单机教学工具，数据库文件在安装目录，
 *    与教材、作业同处一地；要跨机同步就别把 data/ 目录同步出去。
 *    这一点必须写在设置页的说明里，不能只在代码注释里。
 */

export interface AiConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  /** 协议：OpenAI 兼容（默认）或 Anthropic Messages。旧配置没有这一项，读时按 Base URL 反查 */
  kind?: ProviderKind;
  /** 目录里的供应商 id；自定义模型存 'custom'，旧配置可为空 */
  providerId?: string;
}

/** app_settings 里的键名，改了就等于丢弃既有配置 */
const SETTINGS_KEY = 'ai.config';
/** 选定的模式：'auto' 按目录顺序挑一把已存的密钥；'manual' 用 SETTINGS_KEY 里那套 */
const SELECTION_KEY = 'ai.selection';
/** 各供应商的密钥。与「当前启用哪套」分开存，换模型不必重新粘密钥 */
const KEYS_KEY = 'ai.keys';

/** 默认值与环境变量兜底保持一致，避免「库里存半份、env 存半份」时行为割裂 */
export const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1';
export const DEFAULT_MODEL = 'deepseek-chat';

/** 常见服务商预设，设置页用它做一键填充 */
export const PROVIDER_PRESETS: { id: string; label: string; baseUrl: string; model: string; hint: string }[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    hint: '在 platform.deepseek.com 创建 API Key，形如 sk-…',
  },
  {
    id: 'dashscope',
    label: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    hint: '在阿里云百炼控制台创建 DashScope Key',
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    hint: '在 bigmodel.cn 的「API Keys」页创建',
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:14b',
    hint: '本机跑模型，密钥随便填一个非空值（如 ollama）即可',
  },
];

const clean = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function readSetting(key: string): string | null {
  const row = getDb().get<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', key);
  return row?.value ?? null;
}

function writeSetting(key: string, value: string | null): void {
  if (value === null) {
    getDb().run('DELETE FROM app_settings WHERE key = ?', key);
    return;
  }
  getDb().run(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key,
    value,
    nowIso(),
  );
}

/**
 * 读库里的配置。没配过、或存的内容坏掉，一律返回 null，
 * 让调用方回落到环境变量——**不能因为一段坏 JSON 把模型能力整体弄丢**。
 */
export function readStoredConfig(): AiConfig | null {
  try {
    const value = readSetting(SETTINGS_KEY);
    if (!value) return null;
    const parsed = JSON.parse(value) as Partial<AiConfig>;
    const baseUrl = normalizeBaseUrl(clean(parsed.baseUrl) || DEFAULT_BASE_URL);
    const model = clean(parsed.model) || DEFAULT_MODEL;
    const apiKey = clean(parsed.apiKey);
    if (!apiKey) return null;
    const preset = providerForBaseUrl(baseUrl);
    const providerId = clean(parsed.providerId) || preset?.id || CUSTOM_PROVIDER_ID;
    const kind: ProviderKind =
      parsed.kind === 'anthropic' || parsed.kind === 'openai'
        ? parsed.kind
        : (preset?.kind ?? 'openai');
    return { baseUrl, model, apiKey, kind, providerId };
  } catch (error) {
    console.warn('[ai] 读取配置失败，按未配置处理', error);
    return null;
  }
}

/** 保存配置；传空串表示清除这一项（apiKey 清空即整体停用） */
export function saveStoredConfig(input: AiConfig): void {
  const baseUrl = normalizeBaseUrl(clean(input.baseUrl) || DEFAULT_BASE_URL);
  const preset = providerForBaseUrl(baseUrl);
  writeSetting(
    SETTINGS_KEY,
    JSON.stringify({
      baseUrl,
      model: clean(input.model) || DEFAULT_MODEL,
      apiKey: clean(input.apiKey),
      providerId: clean(input.providerId) || preset?.id || CUSTOM_PROVIDER_ID,
      kind: input.kind ?? preset?.kind ?? 'openai',
    }),
  );
}

export function clearStoredConfig(): void {
  writeSetting(SETTINGS_KEY, null);
}

/* ── 密钥簿与模式 ─────────────────────────────────────────────
   换模型不换密钥是常态：密钥按供应商存一把（ai.keys），
   「当前用哪家哪个模型」另存（ai.config + ai.selection），
   两边分开，用户点模型时才有「只输 key 就切换」的体验。 */

export type SelectionMode = 'auto' | 'manual';

export function readKeyring(): Record<string, string> {
  try {
    const value = readSetting(KEYS_KEY);
    if (!value) return {};
    const parsed = JSON.parse(value) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [id, key] of Object.entries(parsed)) {
      if (typeof key === 'string' && key.trim()) out[id] = key.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export function getProviderKey(providerId: string): string {
  return readKeyring()[providerId] ?? '';
}

export function saveProviderKey(providerId: string, apiKey: string): void {
  const ring = readKeyring();
  const trimmed = apiKey.trim();
  if (!trimmed) return;
  ring[providerId] = trimmed;
  writeSetting(KEYS_KEY, JSON.stringify(ring));
}

export function removeProviderKey(providerId: string): void {
  const ring = readKeyring();
  if (!(providerId in ring)) return;
  delete ring[providerId];
  writeSetting(KEYS_KEY, Object.keys(ring).length ? JSON.stringify(ring) : null);
}

export function readSelection(): SelectionMode {
  return readSetting(SELECTION_KEY) === 'manual' ? 'manual' : 'auto';
}

export function writeSelection(mode: SelectionMode): void {
  writeSetting(SELECTION_KEY, mode);
}

export interface ResolvedAiConfig extends AiConfig {
  /** 这套配置从哪来：界面手动选的、自动挑的密钥、还是部署机环境变量 */
  origin: 'manual' | 'auto' | 'env';
}

/**
 * 决定此刻真正生效的一套配置。
 *
 * - manual：用户明确点过某个模型，用 ai.config（密钥也从密钥簿补齐）；
 * - auto（默认）：先在密钥簿里找——优先上次手动用过的供应商，
 *   否则按目录顺序取第一家；都没有再用旧的 ai.config 兜底；
 * - 最后才是环境变量，部署机锁死模型的老办法继续有效。
 */
export function resolveAiConfig(): ResolvedAiConfig | null {
  const flag = (process.env.AI_ENABLED ?? '').trim();
  if (flag === '0') return null;

  const stored = readStoredConfig();
  const ring = readKeyring();

  if (readSelection() === 'manual' && stored) {
    const apiKey = ring[stored.providerId ?? ''] || stored.apiKey;
    return { ...stored, apiKey, origin: 'manual' };
  }

  const preferred = stored?.providerId ? ring[stored.providerId] : undefined;
  if (preferred) {
    const provider = stored?.providerId ? findProvider(stored.providerId) : null;
    if (provider) {
      return {
        baseUrl: provider.baseUrl,
        model: provider.models[0]?.id ?? (stored?.model || DEFAULT_MODEL),
        apiKey: preferred,
        kind: provider.kind,
        providerId: provider.id,
        origin: 'auto',
      };
    }
  }
  for (const provider of PROVIDER_CATALOG) {
    const key = ring[provider.id];
    if (!key) continue;
    return {
      baseUrl: provider.baseUrl,
      model: provider.models[0]?.id ?? DEFAULT_MODEL,
      apiKey: key,
      kind: provider.kind,
      providerId: provider.id,
      origin: 'auto',
    };
  }

  if (stored) return { ...stored, origin: 'auto' };

  const envKey = (process.env.AI_API_KEY ?? '').trim();
  if (envKey) {
    const baseUrl = normalizeBaseUrl((process.env.AI_BASE_URL ?? DEFAULT_BASE_URL).trim() || DEFAULT_BASE_URL);
    const preset = providerForBaseUrl(baseUrl);
    return {
      baseUrl,
      model: (process.env.AI_MODEL ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL,
      apiKey: envKey,
      kind: preset?.kind ?? 'openai',
      providerId: preset?.id ?? CUSTOM_PROVIDER_ID,
      origin: 'env',
    };
  }
  return null;
}

/** `sk-1234567890abcd` → `sk-1……abcd`：够让填的人认出是哪一把，不够让别人用 */
export function maskKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}……`;
  return `${trimmed.slice(0, 4)}……${trimmed.slice(-4)}`;
}

export interface ProbeResult {
  ok: boolean;
  /** 给界面直接显示的一句话，不要带堆栈 */
  message: string;
  /** 命中时的耗时，便于判断是不是要走代理 */
  latencyMs?: number;
}

/**
 * 测试连接：直接用待保存的配置打一次最小请求，**不经过 provider**——
 * provider 会把所有失败收敛成 null，而这里恰恰需要错误原因
 * （401 是密钥错、404 是 Base URL 错、超时是网络或代理）。
 */
export async function probeConfig(cfg: AiConfig, timeoutMs = 15_000): Promise<ProbeResult> {
  const baseUrl = normalizeBaseUrl(clean(cfg.baseUrl) || DEFAULT_BASE_URL);
  const model = clean(cfg.model) || DEFAULT_MODEL;
  const preset = providerForBaseUrl(baseUrl);
  const kind = cfg.kind ?? preset?.kind ?? 'openai';
  const apiKey = clean(cfg.apiKey) || (preset?.keyOptional ? 'ollama' : '');
  if (!apiKey) return { ok: false, message: '请先填写 API Key。' };
  if (!/^https?:\/\//i.test(baseUrl)) return { ok: false, message: 'Base URL 需要以 http:// 或 https:// 开头。' };

  const anthropic = kind === 'anthropic';
  const url = anthropic
    ? `${baseUrl.replace(/\/v1$/i, '')}/v1/messages`
    : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = anthropic
    ? {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      }
    : { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` };
  const payload = anthropic
    ? { model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }
    : { model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;

    if (response.ok) return { ok: true, message: `连接正常，模型 ${model} 已就绪。`, latencyMs };

    const detail = await response.text().catch(() => '');
    const brief = detail.replace(/\s+/g, ' ').slice(0, 120);
    if (response.status === 401 || response.status === 403) {
      return { ok: false, message: '密钥被拒绝（401/403），请确认 Key 是否复制完整、是否已过期。', latencyMs };
    }
    if (response.status === 404) {
      return { ok: false, message: `找不到接口（404），请检查 Base URL 是否为 ${baseUrl}。`, latencyMs };
    }
    if (response.status === 429) {
      return { ok: false, message: '请求被限流（429），稍后重试或换一把 Key。', latencyMs };
    }
    return { ok: false, message: `服务端返回 ${response.status}：${brief || '无更多信息'}`, latencyMs };
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'UNKNOWN';
    if (reason === 'AbortError') {
      return { ok: false, message: `请求超时（${Math.round(timeoutMs / 1000)} 秒）。若在内网，检查代理与防火墙。` };
    }
    return { ok: false, message: '连不上这个地址。检查 Base URL、网络与代理设置。' };
  } finally {
    clearTimeout(timer);
  }
}
