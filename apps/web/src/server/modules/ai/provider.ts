import { getDb } from '../../db';
import { resolveAiConfig, type ResolvedAiConfig } from './config';
import type { ProviderKind } from './catalog';

/**
 * AI 能力地基（方案 §2）。
 *
 * 三条硬约束，改这个文件前先读一遍：
 * 1. 未配置 `AI_API_KEY` 时 `getProvider()` 返回 null，调用方走原逻辑，全站行为与接入前一致；
 * 2. 任何异常（超时、限流、解析失败）都收敛成 null，绝不向上抛——AI 不可用不能让功能变成报错；
 * 3. 日志只记字符数与耗时，**不落原文**：课文句子可能涉版权，学生输入可能涉个人信息。
 *
 * 只依赖全局 fetch，不引入 openai SDK：一次 REST 调用不值得拖进一棵依赖树，
 * 也保住「Node 22 开箱即用、零原生编译」的选型。
 */

/**
 * 对话消息。
 *
 * 前三个角色是 OpenAI 兼容接口的常客；`tool` 是 agent 循环的回填：
 * 模型发起的工具调用（assistant.tool_calls）执行完后，结果以 `tool` 消息
 * 带上 `tool_call_id` 送回，模型才知道哪条结果对应哪次调用。
 * 不支持原生 tools 的供应商走 JSON 回退协议，那时工具结果以 `user` 消息送达。
 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** assistant 消息专用：模型要求调用的工具 */
  tool_calls?: ToolCall[];
  /** tool 消息专用：对应哪一次调用 */
  tool_call_id?: string;
  /** tool 消息专用：工具名，部分供应商要求 */
  name?: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** 发给模型的工具声明（JSON Schema 参数） */
export interface ToolSpec {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatResult {
  content: string;
  toolCalls: ToolCall[];
  finishReason: string;
}

export type AiTask =
  | 'TRANSLATION_DRAFT'
  | 'TERM_LOOKUP'
  | 'REVIEW_QUESTION'
  | 'DIGEST'
  /** 对话首页：先判相关性、再定要不要检索 */
  | 'CHAT_PLAN'
  /** 对话首页：带资料作答 */
  | 'CHAT_ANSWER'
  /** 对话首页：工具循环中的一轮（含最终作答） */
  | 'CHAT_STEP';

export interface CompleteOptions {
  task?: AiTask;
  /** 触发者，仅用于用量统计，不外发 */
  userId?: string;
  /** 关联对象（句子哈希、词条、课程 id、会话 id），日志里只记前 16 位 */
  refId?: string;
  maxTokens?: number;
  temperature?: number;
  /** 要求模型返回 JSON，失败时由调用方拿到 null */
  json?: boolean;
  /**
   * 失败原因回调。
   *
   * `complete()` 把一切失败收敛成 null 是刻意的（AI 不可用不能让功能变报错），
   * 但首页 agent 需要按原因给不同话术：401 让人重填密钥，429 让人等一分钟，
   * TIMEOUT 让人查网络——三者都说「去点测试连接」是懒政。
   * 用回调而不是改返回值，是为了不动其余五个调用点的签名。
   */
  onError?: (code: string) => void;
  /** 结构化摘要，落进 ai_task_log.detail；**不要放提问原文与材料正文** */
  detail?: Record<string, unknown>;
}

export interface ChatOptions extends CompleteOptions {
  /** 原生 tools 声明；供应商不支持时返回 TOOLS_UNSUPPORTED，由循环切 JSON 协议 */
  tools?: ToolSpec[];
}

export interface AiProvider {
  readonly name: string;
  /** 单轮补全。失败一律返回 null，调用方必须处理 */
  complete(messages: ChatMessage[], opts?: CompleteOptions): Promise<string | null>;
  /**
   * 带工具的单轮补全。与 complete 共用并发闸门与日志；
   * 返回 null 表示这一轮失败（原因经 onError 给出），由循环决定降级。
   */
  chat(messages: ChatMessage[], opts?: ChatOptions): Promise<ChatResult | null>;
}

interface AiConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  kind: ProviderKind;
  providerId: string | null;
  origin: ResolvedAiConfig['origin'] | null;
  timeoutMs: number;
  maxConcurrency: number;
}

/** 排队上限：超过就直接降级，宁可让用户重试，不排长队拖垮单进程 */
const MAX_QUEUE = 8;
/** 排队等待上限：单次请求的总等待不该超过一个阅读动作的耐心 */
const QUEUE_WAIT_MS = 8_000;

function intFromEnv(key: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[key]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(raw)));
}

function readConfig(): AiConfig {
  // 生效配置由 config.resolveAiConfig 统一裁决：手动选定的模型 > 密钥簿里的自动挑拣
  // > 旧版 ai.config > 环境变量。这里只补上并发与超时这些部署参数。
  const resolved = resolveAiConfig();
  return {
    enabled: Boolean(resolved),
    baseUrl: resolved?.baseUrl ?? '',
    apiKey: resolved?.apiKey ?? '',
    model: resolved?.model ?? '',
    kind: resolved?.kind ?? 'openai',
    providerId: resolved?.providerId ?? null,
    origin: resolved?.origin ?? null,
    timeoutMs: intFromEnv('AI_TIMEOUT_MS', 15_000, 3_000, 60_000),
    maxConcurrency: intFromEnv('AI_MAX_CONCURRENCY', 2, 1, 8),
  };
}

/* ── 并发闸门 ─────────────────────────────────────────────────
   单进程 + SQLite 的架构下，一个卡住的模型请求阻塞的是所有人的页面，
   所以这里必须有硬上限，且排队也要能放弃。                         */

interface Waiter {
  resolve: () => void;
  cancelled: boolean;
}

let active = 0;
const queue: Waiter[] = [];
let limit = 2;

async function acquire(): Promise<boolean> {
  if (active < limit) {
    active += 1;
    return true;
  }
  if (queue.length >= MAX_QUEUE) return false;

  const waiter: Waiter = { resolve: () => {}, cancelled: false };
  const granted = new Promise<void>((resolve) => {
    waiter.resolve = resolve;
  });
  queue.push(waiter);

  const outcome = await Promise.race([
    granted.then(() => 'ok' as const),
    new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), QUEUE_WAIT_MS)),
  ]);

  if (outcome === 'timeout') {
    waiter.cancelled = true;
    return false;
  }
  // 被唤醒即代表名额已由 release() 让出，这里接手计数
  active += 1;
  return true;
}

function release(): void {
  active = Math.max(0, active - 1);
  while (queue.length > 0) {
    const next = queue.shift();
    if (!next) return;
    if (!next.cancelled) {
      next.resolve();
      return;
    }
  }
}

/* ── 用量日志（不含原文）──────────────────────────────────── */

interface LogEntry {
  task: string;
  ok: boolean;
  /** 没有发生模型调用的事件（预筛、拒答）传 null，不要传空串 */
  model: string | null;
  userId?: string;
  refId?: string;
  startedAt: number;
  promptChars: number;
  outputChars: number;
  error?: string;
  /** 结构化摘要（JSON 字符串）。不含提问原文、不含材料正文 */
  detail?: string;
}

function logUsage(entry: LogEntry): void {
  try {
    getDb().run(
      `INSERT INTO ai_task_log
         (id, task, model, user_id, ref_id, ok, latency_ms, prompt_chars, output_chars, error, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      `ail_${globalThis.crypto.randomUUID().slice(0, 16)}`,
      entry.task,
      entry.model,
      entry.userId ?? null,
      entry.refId ? entry.refId.slice(0, 16) : null,
      entry.ok ? 1 : 0,
      Date.now() - entry.startedAt,
      entry.promptChars,
      entry.outputChars,
      entry.error ? entry.error.slice(0, 200) : null,
      entry.detail ? entry.detail.slice(0, 1_000) : null,
      new Date().toISOString(),
    );
  } catch (error) {
    // 日志失败绝不能影响主流程
    console.warn('[ai] 用量日志写入失败', error);
  }
}

/**
 * 记一条「没有发生模型调用」的事件。
 *
 * 拒答和本地预筛都发生在调模型之前，但它们的次数与原因恰恰是评估
 * 「这个 agent 的边界划得对不对」的唯一数据。原来这两条路一行日志都没有，
 * 事后只能看到「有一半问题没走模型」，却不知道为什么。
 *
 * 刻意与用量日志共用一张表：`ref_id` 能把它们和同一会话的两跳调用串起来。
 * `model` 为空表示这一条没花过任何 token。
 */
export function logEvent(entry: {
  task: string;
  userId?: string;
  refId?: string;
  detail?: Record<string, unknown>;
}): void {
  logUsage({
    task: entry.task,
    ok: true,
    model: null,
    userId: entry.userId,
    refId: entry.refId,
    startedAt: Date.now(),
    promptChars: 0,
    outputChars: 0,
    detail: entry.detail ? JSON.stringify(entry.detail) : undefined,
  });
}

/* ── JSON 容错 ────────────────────────────────────────────────
   模型经常带 ```json 围栏或前后废话。解析逻辑收敛在这里一份，
   不让二十行剥离代码散落在四个业务模块里。                        */

export function parseJsonLoose<T>(text: string | null): T | null {
  if (!text) return null;
  let body = text.trim();
  const fence = body.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) body = fence[1].trim();
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start >= 0 && end > start) body = body.slice(start, end + 1);
  try {
    return JSON.parse(body) as T;
  } catch {
    return null;
  }
}

/* ── Provider 实现 ─────────────────────────────────────────── */

/** 把供应商返回的 tool_calls 收成我们认识的形状；畸形项直接丢弃 */
function normalizeToolCalls(raw: unknown): ToolCall[] {
  if (!Array.isArray(raw)) return [];
  const out: ToolCall[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as {
      id?: unknown;
      function?: { name?: unknown; arguments?: unknown };
    };
    const name = typeof row.function?.name === 'string' ? row.function.name : '';
    if (!name) continue;
    const args = row.function?.arguments;
    out.push({
      id:
        typeof row.id === 'string' && row.id
          ? row.id
          : `call_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      type: 'function',
      function: {
        name,
        arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
      },
    });
  }
  // 一轮最多认 6 次调用：再多也不是「合法回答」，而是模型在乱撒
  return out.slice(0, 6);
}

/* ── Anthropic Messages 适配 ─────────────────────────────────
   Anthropic 与 OpenAI 兼容端点差在三处：
   1. system 是顶层字段，不放进 messages；
   2. 工具调用是 assistant 内容块（tool_use），工具结果作为
      user 消息里的 tool_result 块送回；
   3. max_tokens 必填，且没有 response_format，JSON 只能靠指令约束。
   历史里连续同角色（OpenAI 习惯）要合并，Anthropic 要求交替出现。 */

interface AnthropicBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
}

type AnthropicTurn = { role: 'user' | 'assistant'; content: AnthropicBlock[] };

function toAnthropicPayload(
  cfg: AiConfig,
  messages: ChatMessage[],
  opts: CompleteOptions,
  tools?: ToolSpec[],
): Record<string, unknown> {
  const systemParts: string[] = [];
  const turns: AnthropicTurn[] = [];

  for (const message of messages) {
    if (message.role === 'system') {
      if (message.content) systemParts.push(message.content);
      continue;
    }
    if (message.role === 'tool') {
      const block: AnthropicBlock = {
        type: 'tool_result',
        tool_use_id: message.tool_call_id ?? '',
        content: message.content ?? '',
      };
      const last = turns[turns.length - 1];
      if (last && last.role === 'user' && last.content.every((item) => item.type === 'tool_result')) {
        last.content.push(block);
      } else {
        turns.push({ role: 'user', content: [block] });
      }
      continue;
    }
    if (message.role === 'assistant') {
      const content: AnthropicBlock[] = [];
      if (message.content) content.push({ type: 'text', text: message.content });
      for (const call of message.tool_calls ?? []) {
        content.push({
          type: 'tool_use',
          id: call.id,
          name: call.function.name,
          input: parseJsonLoose<Record<string, unknown>>(call.function.arguments) ?? {},
        });
      }
      if (!content.length) continue;
      turns.push({ role: 'assistant', content });
      continue;
    }
    turns.push({ role: 'user', content: [{ type: 'text', text: message.content ?? '' }] });
  }

  const merged: AnthropicTurn[] = [];
  for (const turn of turns) {
    const last = merged[merged.length - 1];
    if (last && last.role === turn.role) last.content.push(...turn.content);
    else merged.push({ role: turn.role, content: [...turn.content] });
  }

  if (opts.json) {
    systemParts.push('只输出一个 JSON 对象，不要代码围栏，也不要在 JSON 前后写任何别的文字。');
  }

  const payload: Record<string, unknown> = {
    model: cfg.model,
    messages: merged,
    max_tokens: opts.maxTokens ?? 1_024,
    temperature: Math.min(1, Math.max(0, opts.temperature ?? 0.2)),
  };
  if (systemParts.length) payload.system = systemParts.join('\n\n');
  if (tools?.length) {
    payload.tools = tools.map((tool) => ({
      name: tool.function.name,
      description: tool.function.description,
      input_schema: tool.function.parameters,
    }));
    payload.tool_choice = { type: 'auto' };
  }
  return payload;
}

function parseAnthropicResponse(data: unknown): ChatResult {
  const body = (data ?? {}) as { content?: AnthropicBlock[]; stop_reason?: string };
  const content = (body.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text ?? '')
    .join('')
    .trim();
  const toolCalls: ToolCall[] = [];
  for (const block of body.content ?? []) {
    if (block.type !== 'tool_use' || !block.name) continue;
    toolCalls.push({
      id: block.id || `call_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      type: 'function',
      function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
    });
  }
  return { content, toolCalls: toolCalls.slice(0, 6), finishReason: body.stop_reason ?? '' };
}

function createProvider(cfg: AiConfig): AiProvider {
  limit = cfg.maxConcurrency;

  /**
   * 两种入口共用的一次 HTTP 调用。
   *
   * 为什么不各写一份：并发闸门、超时、日志、错误码收敛这四件事必须一致，
   * 复制一份迟早有一边漏掉 release() 或 logUsage()。
   */
  const invoke = async (
    messages: ChatMessage[],
    opts: CompleteOptions,
    tools?: ToolSpec[],
  ): Promise<ChatResult | null> => {
    if (!cfg.enabled) {
      opts.onError?.('DISABLED');
      return null;
    }

    const task = opts.task ?? 'UNKNOWN';
    const promptChars =
      messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0) +
      (tools?.length ? JSON.stringify(tools).length : 0);
    const startedAt = Date.now();
    const detail = opts.detail ? JSON.stringify(opts.detail) : undefined;
    const fail = (code: string): null => {
      opts.onError?.(code);
      return null;
    };

    if (!(await acquire())) {
      logUsage({
        task,
        ok: false,
        model: cfg.model,
        userId: opts.userId,
        refId: opts.refId,
        startedAt,
        promptChars,
        outputChars: 0,
        error: 'BUSY',
        detail,
      });
      return fail('BUSY');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    let outputChars = 0;

    try {
      const anthropic = cfg.kind === 'anthropic';
      const payload: Record<string, unknown> = anthropic
        ? toAnthropicPayload(cfg, messages, opts, tools)
        : {
            model: cfg.model,
            messages: messages.map((message) => {
              const wire: Record<string, unknown> = { role: message.role, content: message.content ?? '' };
              if (message.tool_calls?.length) wire.tool_calls = message.tool_calls;
              if (message.tool_call_id) wire.tool_call_id = message.tool_call_id;
              if (message.name) wire.name = message.name;
              return wire;
            }),
            temperature: opts.temperature ?? 0.2,
            stream: false,
          };
      if (!anthropic) {
        if (opts.maxTokens) payload.max_tokens = opts.maxTokens;
        if (opts.json) payload.response_format = { type: 'json_object' };
        if (tools?.length) {
          payload.tools = tools;
          payload.tool_choice = 'auto';
        }
      }

      const url = anthropic
        ? `${cfg.baseUrl.replace(/\/v1$/i, '')}/v1/messages`
        : `${cfg.baseUrl}/chat/completions`;
      const headers: Record<string, string> = anthropic
        ? { 'content-type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' }
        : { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` };

      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        // 429 / 401 / 供应商维护，统一在这里落地，不把状态码抛给界面
        const detailText = await response.text().catch(() => '');
        // 带 tools 的请求被 400/404/422 拒绝，多半是供应商不认原生 tools。
        // 单独给一个码，让 agent 循环切 JSON 回退协议，而不是把错误扔给学生。
        // Anthropic 走原生工具，不存在这个问题，400 就是请求本身有问题。
        const code =
          !anthropic && tools?.length && (response.status === 400 || response.status === 404 || response.status === 422)
            ? 'TOOLS_UNSUPPORTED'
            : `HTTP_${response.status}`;
        logUsage({
          task,
          ok: false,
          model: cfg.model,
          userId: opts.userId,
          refId: opts.refId,
          startedAt,
          promptChars,
          outputChars: 0,
          error: `HTTP ${response.status} ${detailText.slice(0, 120)}`,
          detail,
        });
        console.warn(`[ai] ${task} 请求失败：HTTP ${response.status}`);
        // 只把状态码交给调用方，响应体可能含密钥片段，不上行
        return fail(code);
      }

      let content = '';
      let toolCalls: ToolCall[] = [];
      let finishReason = '';
      if (anthropic) {
        const parsed = parseAnthropicResponse(await response.json());
        content = parsed.content;
        toolCalls = parsed.toolCalls;
        finishReason = parsed.finishReason;
      } else {
        const data = (await response.json()) as {
          choices?: {
            message?: { content?: string | null; tool_calls?: unknown };
            finish_reason?: string;
          }[];
        };
        const choice = data.choices?.[0];
        content = (choice?.message?.content ?? '').trim();
        toolCalls = normalizeToolCalls(choice?.message?.tool_calls);
        finishReason = choice?.finish_reason ?? '';
      }
      outputChars = content.length + (toolCalls.length ? JSON.stringify(toolCalls).length : 0);

      if (!content && !toolCalls.length) {
        logUsage({
          task,
          ok: false,
          model: cfg.model,
          userId: opts.userId,
          refId: opts.refId,
          startedAt,
          promptChars,
          outputChars: 0,
          error: 'EMPTY',
          detail,
        });
        return fail('EMPTY');
      }

      logUsage({
        task,
        ok: true,
        model: cfg.model,
        userId: opts.userId,
        refId: opts.refId,
        startedAt,
        promptChars,
        outputChars,
        detail,
      });
      return { content, toolCalls, finishReason };
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'UNKNOWN';
      const code = reason === 'AbortError' ? 'TIMEOUT' : reason === 'TypeError' ? 'NETWORK' : reason;
      logUsage({
        task,
        ok: false,
        model: cfg.model,
        userId: opts.userId,
        refId: opts.refId,
        startedAt,
        promptChars,
        outputChars,
        error: code,
        detail,
      });
      if (reason !== 'AbortError') console.warn(`[ai] ${task} 调用异常`, error);
      return fail(code);
    } finally {
      clearTimeout(timer);
      release();
    }
  };

  const complete: AiProvider['complete'] = async (messages, opts = {}) => {
    const result = await invoke(messages, opts);
    return result ? result.content : null;
  };

  const chat: AiProvider['chat'] = (messages, opts = {}) => invoke(messages, opts, opts.tools);

  return { name: cfg.model, complete, chat };
}

let cached: AiProvider | null | undefined;

/** 未配置返回 null；结果缓存，避免每个请求都读一遍 env */
export function getProvider(): AiProvider | null {
  if (cached === undefined) {
    const cfg = readConfig();
    cached = cfg.enabled ? createProvider(cfg) : null;
    if (cached) console.info(`[ai] 已启用 ${cfg.model}（并发 ${cfg.maxConcurrency}，超时 ${cfg.timeoutMs}ms）`);
  }
  return cached;
}

/** 供 /api/ai/status 与前端决定是否显示 AI 入口。
 *  `source` 让设置页说清「这套配置是从哪来的」：界面填的，还是部署机环境变量；
 *  `providerId` 让输入区的模型胶囊能显示「DeepSeek」而不是一串模型 id。 */
export function aiStatus(): {
  enabled: boolean;
  model: string | null;
  source: 'stored' | 'env' | null;
  providerId: string | null;
} {
  const cfg = readConfig();
  const source = !cfg.enabled ? null : cfg.origin === 'env' ? 'env' : 'stored';
  return {
    enabled: cfg.enabled,
    model: cfg.enabled ? cfg.model : null,
    source,
    providerId: cfg.enabled ? cfg.providerId : null,
  };
}

/** 测试用：清掉缓存，让下一次 getProvider() 重新读 env */
export function resetProviderCache(): void {
  cached = undefined;
}
