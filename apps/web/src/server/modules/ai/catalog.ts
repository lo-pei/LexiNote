/**
 * AI 供应商与模型目录。
 *
 * 来源是用户指定的 https://github.com/strangeloopcanon/llm-api-hub：
 * 那里只收纳「填一把密钥就能用」的 OpenAI 兼容端点，本目录据此整理，
 * 并按国内学习场景补了 DeepSeek、通义、智谱与本地 Ollama。
 *
 * 这里只放**稳定信息**：名称、协议、Base URL、模型 id、去哪拿密钥。
 * 价格、繁忙程度这类会变的数据不进来——界面上的「消耗/繁忙」用静态档位示意，
 * 不假装是实时行情。
 *
 * kind 决定 provider.ts 走哪套协议：
 * - openai：POST {baseUrl}/chat/completions，Bearer 认证；
 * - anthropic：POST {baseUrl}/v1/messages，x-api-key + anthropic-version。
 */

export type ProviderKind = 'openai' | 'anthropic';

export interface CatalogModel {
  /** 原样发给供应商的 model 参数 */
  id: string;
  /** 界面上的短名 */
  label: string;
  /** 一句话定位：快 / 强 / 便宜 */
  hint?: string;
}

export interface CatalogProvider {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  /** 去哪儿创建密钥；界面直接显示成一行说明 */
  keyHint: string;
  /** 拿密钥的控制台地址，弹窗里「获取密钥」用 */
  consoleUrl?: string;
  /** 本地服务（Ollama）不需要真密钥，空着也能启用 */
  keyOptional?: boolean;
  models: CatalogModel[];
}

/**
 * 排列顺序即「自动模式」的优先级：
 * 有哪家的密钥就先用排在前面的那家。DeepSeek 放第一是刻意的——
 * 国内直连、便宜、中文法律语料表现稳，作为默认最不容易踩坑。
 */
export const PROVIDER_CATALOG: CatalogProvider[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    keyHint: '在 platform.deepseek.com 创建 API Key，形如 sk-…',
    consoleUrl: 'https://platform.deepseek.com/api_keys',
    models: [
      { id: 'deepseek-chat', label: 'DeepSeek Chat', hint: '通用对话，快而省' },
      { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner', hint: '先推理再作答，适合长难句分析' },
    ],
  },
  {
    id: 'dashscope',
    name: '通义千问',
    kind: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyHint: '在阿里云百炼控制台创建 DashScope API Key',
    consoleUrl: 'https://bailian.console.aliyun.com/',
    models: [
      { id: 'qwen-plus', label: 'Qwen Plus', hint: '均衡，日常首选' },
      { id: 'qwen-max', label: 'Qwen Max', hint: '更强，价格更高' },
      { id: 'qwen-turbo', label: 'Qwen Turbo', hint: '最快最省' },
    ],
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    kind: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    keyHint: '在 bigmodel.cn 的「API Keys」页创建',
    consoleUrl: 'https://bigmodel.cn/usercenter/apikeys',
    models: [
      { id: 'glm-4-flash', label: 'GLM-4 Flash', hint: '免费档，适合试用' },
      { id: 'glm-4.6', label: 'GLM-4.6', hint: '旗舰，长文本稳' },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    keyHint: '在 platform.openai.com 创建 Secret Key（国内访问需自备代理）',
    consoleUrl: 'https://platform.openai.com/api-keys',
    models: [
      { id: 'gpt-5', label: 'GPT-5', hint: '旗舰' },
      { id: 'gpt-5-mini', label: 'GPT-5 mini', hint: '快而省' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', hint: '上一代轻量' },
      { id: 'gpt-4o-mini', label: 'GPT-4o mini', hint: '便宜稳定' },
    ],
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    keyHint: '在 console.anthropic.com 创建 API Key，形如 sk-ant-…',
    consoleUrl: 'https://console.anthropic.com/settings/keys',
    models: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', hint: '最强推理' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', hint: '均衡，推荐' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', hint: '最快' },
    ],
  },
  {
    id: 'google',
    name: 'Google Gemini',
    kind: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyHint: '在 aistudio.google.com 创建 API Key（走 Gemini 的 OpenAI 兼容端点）',
    consoleUrl: 'https://aistudio.google.com/apikey',
    models: [
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', hint: '长上下文旗舰' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', hint: '快而省' },
    ],
  },
  {
    id: 'xai',
    name: 'xAI Grok',
    kind: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    keyHint: '在 console.x.ai 创建 API Key',
    consoleUrl: 'https://console.x.ai/',
    models: [
      { id: 'grok-4', label: 'Grok 4', hint: '旗舰' },
      { id: 'grok-3', label: 'Grok 3', hint: '上一代' },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyHint: '一把 OpenRouter Key 可调多家模型，在 openrouter.ai/keys 创建',
    consoleUrl: 'https://openrouter.ai/keys',
    models: [
      { id: 'openai/gpt-5', label: 'GPT-5', hint: '经 OpenRouter' },
      { id: 'anthropic/claude-sonnet-5-5', label: 'Claude Sonnet 5.5', hint: '经 OpenRouter' },
      { id: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro', hint: '经 OpenRouter' },
      { id: 'deepseek/deepseek-chat', label: 'DeepSeek Chat', hint: '经 OpenRouter' },
    ],
  },
  {
    id: 'ollama',
    name: '本地 Ollama',
    kind: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    keyHint: '本机跑模型，密钥可以留空；先 ollama pull 对应的模型',
    keyOptional: true,
    models: [
      { id: 'qwen2.5:14b', label: 'Qwen2.5 14B', hint: '中文稳，需 16GB 内存' },
      { id: 'qwen3:8b', label: 'Qwen3 8B', hint: '轻量' },
      { id: 'llama3.1:8b', label: 'Llama 3.1 8B', hint: '英文强' },
    ],
  },
];

/** 自定义模型：协议固定 OpenAI 兼容，Base URL 由用户填 */
export const CUSTOM_PROVIDER_ID = 'custom';

export function findProvider(id: string): CatalogProvider | null {
  return PROVIDER_CATALOG.find((provider) => provider.id === id) ?? null;
}

/** Base URL 归一化：去空白、去尾部斜杠，用于跟目录比对 */
export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

/** 按 Base URL 反查预设，旧设置表单填的地址也能对上供应商 */
export function providerForBaseUrl(baseUrl: string): CatalogProvider | null {
  const normalized = normalizeBaseUrl(baseUrl).toLowerCase();
  return (
    PROVIDER_CATALOG.find((provider) => normalizeBaseUrl(provider.baseUrl).toLowerCase() === normalized) ?? null
  );
}