import type { SessionUser } from '@ln/types';
import { getDb, nowIso } from '../db';

/**
 * 个人偏好。
 *
 * 只收「有真实生效点」的项，不做摆设：
 * - `chat.verbosity` → 系统提示的篇幅要求 + 单次作答 maxTokens；
 * - `chat.showTrace` → 首页回答下方的「本次经过」是否显示；
 * - `chat.mode` → 仅问答（单轮直接答）还是自主执行（闸门 + 工具 + 引用）；
 * - `chat.thinking` → 思考强度：工具轮数、单步 token 与提示的语气；
 * - `chat.contextWindow` → 带多少轮历史进模型；
 * - `links` → 输入区「+」菜单里的常用网站（每个账号自己维护）；
 * - `study.dailyReviewCap` → 复习页排期上限与 due_reviews 工具的提示口径（0 = 不限）。
 *
 * 整份 JSON 存 `user_prefs`：新增一个偏好不必改表结构，读取时按默认值补齐，
 * 老账号第一次读就能拿到完整对象。主题与「回车发送」不在这里——
 * 它们只存本机 localStorage（跟着设备走，不跟着账号走）。
 */

export type Verbosity = 'brief' | 'standard' | 'detailed';
export type ChatMode = 'qa' | 'agent';
export type ThinkingLevel = 'low' | 'standard' | 'high';
export type ContextWindow = 'short' | 'standard' | 'long';

/** 常用网站：英文法律学习与检索的常驻入口 */
export interface QuickLink {
  name: string;
  url: string;
}

export const MAX_LINKS = 12;

export const DEFAULT_LINKS: QuickLink[] = [
  { name: 'Cornell LII', url: 'https://www.law.cornell.edu/' },
  { name: 'Justia', url: 'https://www.justia.com/' },
  { name: 'Oyez', url: 'https://www.oyez.org/' },
  { name: 'BAILII', url: 'https://www.bailii.org/' },
  { name: 'legislation.gov.uk', url: 'https://www.legislation.gov.uk/' },
  { name: 'Cambridge Dictionary', url: 'https://dictionary.cambridge.org/' },
];

export interface UserPrefs {
  version: 1;
  chat: {
    verbosity: Verbosity;
    showTrace: boolean;
    mode: ChatMode;
    thinking: ThinkingLevel;
    contextWindow: ContextWindow;
  };
  links: QuickLink[];
  study: {
    dailyReviewCap: number;
  };
}

export const DEFAULT_PREFS: UserPrefs = {
  version: 1,
  chat: { verbosity: 'standard', showTrace: true, mode: 'agent', thinking: 'standard', contextWindow: 'standard' },
  links: DEFAULT_LINKS,
  study: { dailyReviewCap: 20 },
};

const VERBOSITIES: Verbosity[] = ['brief', 'standard', 'detailed'];
const MODES: ChatMode[] = ['qa', 'agent'];
const THINKING_LEVELS: ThinkingLevel[] = ['low', 'standard', 'high'];
const CONTEXT_WINDOWS: ContextWindow[] = ['short', 'standard', 'long'];

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/**
 * 常用网站：没存过就回默认清单；存过（哪怕是空数组）就按存的来——
 * 「全删光」是用户的有效选择，不能被默认清单悄悄顶回来。
 */
function normalizeLinks(raw: unknown): QuickLink[] {
  if (!Array.isArray(raw)) return DEFAULT_LINKS.map((link) => ({ ...link }));
  const out: QuickLink[] = [];
  for (const item of raw.slice(0, MAX_LINKS)) {
    const row = asObject(item);
    const name = typeof row.name === 'string' ? row.name.trim().slice(0, 24) : '';
    const url = typeof row.url === 'string' ? row.url.trim().slice(0, 300) : '';
    if (!name || !/^https?:\/\//i.test(url)) continue;
    out.push({ name, url });
  }
  return out;
}

/** 把库里的任意 JSON 收成合法偏好：类型不对就回默认，数值越界就夹到边界 */
export function normalizePrefs(raw: unknown): UserPrefs {
  const root = asObject(raw);
  const chat = asObject(root.chat);
  const study = asObject(root.study);

  const verbosity = VERBOSITIES.includes(chat.verbosity as Verbosity)
    ? (chat.verbosity as Verbosity)
    : DEFAULT_PREFS.chat.verbosity;
  const showTrace = typeof chat.showTrace === 'boolean' ? chat.showTrace : DEFAULT_PREFS.chat.showTrace;
  const mode = MODES.includes(chat.mode as ChatMode) ? (chat.mode as ChatMode) : DEFAULT_PREFS.chat.mode;
  const thinking = THINKING_LEVELS.includes(chat.thinking as ThinkingLevel)
    ? (chat.thinking as ThinkingLevel)
    : DEFAULT_PREFS.chat.thinking;
  const contextWindow = CONTEXT_WINDOWS.includes(chat.contextWindow as ContextWindow)
    ? (chat.contextWindow as ContextWindow)
    : DEFAULT_PREFS.chat.contextWindow;
  const capRaw = Number(study.dailyReviewCap);
  // 0 是「不限」的显式取值，不能落进 5–100 的夹取里
  const dailyReviewCap = !Number.isFinite(capRaw)
    ? DEFAULT_PREFS.study.dailyReviewCap
    : capRaw === 0
      ? 0
      : Math.min(100, Math.max(5, Math.trunc(capRaw)));

  return {
    version: 1,
    chat: { verbosity, showTrace, mode, thinking, contextWindow },
    links: normalizeLinks(root.links),
    study: { dailyReviewCap },
  };
}

function cloneDefaults(): UserPrefs {
  return {
    ...DEFAULT_PREFS,
    chat: { ...DEFAULT_PREFS.chat },
    links: DEFAULT_LINKS.map((link) => ({ ...link })),
    study: { ...DEFAULT_PREFS.study },
  };
}

export function readPrefs(userId: string): UserPrefs {
  const row = getDb().get<{ json: string }>(`SELECT json FROM user_prefs WHERE user_id = ?`, userId);
  if (!row) return cloneDefaults();
  try {
    return normalizePrefs(JSON.parse(row.json));
  } catch {
    return cloneDefaults();
  }
}

/** 深合并一层：只传 showTrace 时不能把 verbosity 冲掉；links 是整体替换 */
export function mergePrefs(current: UserPrefs, patch: unknown): UserPrefs {
  const root = asObject(patch);
  const chat = asObject(root.chat);
  const study = asObject(root.study);
  return normalizePrefs({
    version: 1,
    chat: { ...current.chat, ...chat },
    links: Array.isArray(root.links) ? root.links : current.links,
    study: { ...current.study, ...study },
  });
}

/** 带几轮历史进模型：精简 2 / 标准 6 / 长 12 */
export function historyTurns(prefs: UserPrefs): number {
  if (prefs.chat.contextWindow === 'short') return 2;
  if (prefs.chat.contextWindow === 'long') return 12;
  return 6;
}

export function writePrefs(userId: string, patch: unknown): UserPrefs {
  const next = mergePrefs(readPrefs(userId), patch);
  getDb().run(
    `INSERT INTO user_prefs (user_id, json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
    userId,
    JSON.stringify(next),
    nowIso(),
  );
  return next;
}

/** 作答篇幅：同时决定系统提示与 maxTokens，二者不能各说各话 */
export function verbosityBudget(verbosity: Verbosity): { maxTokens: number; instruction: string } {
  if (verbosity === 'brief') {
    return { maxTokens: 600, instruction: '回答尽量短：先给结论，再给不超过三条依据；能一句话说清就不写第二段。' };
  }
  if (verbosity === 'detailed') {
    return {
      // 4000 是跨服务商的安全上限：GLM-4 系列单次输出上限 4096，DeepSeek / 通义为 8192。
      // 上限只决定「最多能写多长」，不要求写满；answer 仍由系统提示约束篇幅与相关性。
      maxTokens: 4_000,
      instruction:
        '回答可以展开：结论、依据、例外与例子分开写；任务较长（如逐句分析一批评例长难句）时按原文顺序连续输出，不要只挑前几句举例；确实超出篇幅时，说明已完成到第几项、如何继续。',
    };
  }
  return { maxTokens: 1_200, instruction: '回答保持中等篇幅：结论 + 关键依据 + 一个例子或下一步，避免长篇大论。' };
}

/** 仅用于设置页展示：当前用户是否改过默认值 */
export function prefsSummary(user: SessionUser): { prefs: UserPrefs; customized: boolean } {
  const prefs = readPrefs(user.id);
  const customized =
    prefs.chat.verbosity !== DEFAULT_PREFS.chat.verbosity ||
    prefs.chat.showTrace !== DEFAULT_PREFS.chat.showTrace ||
    prefs.chat.mode !== DEFAULT_PREFS.chat.mode ||
    prefs.chat.thinking !== DEFAULT_PREFS.chat.thinking ||
    prefs.chat.contextWindow !== DEFAULT_PREFS.chat.contextWindow ||
    JSON.stringify(prefs.links) !== JSON.stringify(DEFAULT_LINKS) ||
    prefs.study.dailyReviewCap !== DEFAULT_PREFS.study.dailyReviewCap;
  return { prefs, customized };
}