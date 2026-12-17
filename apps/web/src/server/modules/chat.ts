import { getDb, id, nowIso, parseJson } from '../db';
import type { DocKind } from '@ln/types';
import type { AgentTrace } from './agent/types';

/**
 * 对话会话的持久化。
 *
 * 上一版把整段对话塞在 `localStorage` 的 `ln:chat` 里，只有一个流水号，
 * 既没有「会话」这个概念，也谈不上重命名与删除，换个浏览器就全没了。
 * 这里改成落库：一个用户多条会话，标题可改、可删，消息随会话级联消失。
 *
 * 刻意没做的两件事：
 * - 不做软删除：对话不是业务凭证，删掉就是删掉，留一份只会让列表越来越脏。
 * - 不做全文索引：会话量级是个位数到几十，标题 LIKE 足够。
 */

export interface ChatSourceRow {
  id: string;
  title: string;
  href: string;
  kind: DocKind;
  label: string;
  snippet: string;
}

export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources: ChatSourceRow[];
  /** local = 本地预筛直接回话，没调模型（历史里当作普通回答展示） */
  engine: 'model' | 'offline' | 'local' | null;
  scope: 'on' | 'off' | null;
  /** 这条提问带了哪些附件（只存 id 与文件名，正文在 chat_attachments） */
  attachments: { id: string; name: string }[];
  /** 本次经过（工具、轮次、耗时）。用户消息为 null；老消息也为 null */
  trace: AgentTrace | null;
  createdAt: string;
}

export interface ChatThreadSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  /** 最后一条消息的片段，列表里给一行线索 */
  preview: string;
}

export const DEFAULT_TITLE = '新对话';
/** 标题最多留多少字：列表一行放得下，也不会把侧栏撑开 */
const TITLE_MAX = 28;

const clampTitle = (raw: string): string => {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return DEFAULT_TITLE;
  return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX)}…` : text;
};

interface ThreadRow {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
  preview: string | null;
}

export function listThreads(userId: string): ChatThreadSummary[] {
  const rows = getDb().all<ThreadRow>(
    `SELECT t.id, t.title, t.created_at, t.updated_at,
            (SELECT COUNT(*) FROM chat_messages m WHERE m.thread_id = t.id) AS message_count,
            (SELECT m.content FROM chat_messages m
              WHERE m.thread_id = t.id AND m.role = 'user'
              ORDER BY m.created_at DESC LIMIT 1) AS preview
       FROM chat_threads t
      WHERE t.user_id = ?
      ORDER BY t.updated_at DESC`,
    userId,
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: Number(row.message_count) || 0,
    preview: (row.preview ?? '').replace(/\s+/g, ' ').slice(0, 60),
  }));
}

/** 取一条会话并校验归属；不存在或不属于此人一律返回 undefined，由调用方转 404 */
export function findThread(userId: string, threadId: string): { id: string; title: string } | undefined {
  return getDb().get<{ id: string; title: string }>(
    'SELECT id, title FROM chat_threads WHERE id = ? AND user_id = ?',
    threadId,
    userId,
  );
}

export function createThread(userId: string, title = DEFAULT_TITLE): ChatThreadSummary {
  const stamp = nowIso();
  const threadId = id('thr');
  getDb().run(
    'INSERT INTO chat_threads (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    threadId,
    userId,
    clampTitle(title),
    stamp,
    stamp,
  );
  return { id: threadId, title: clampTitle(title), createdAt: stamp, updatedAt: stamp, messageCount: 0, preview: '' };
}

export function renameThread(userId: string, threadId: string, title: string): void {
  const next = clampTitle(title);
  getDb().run(
    'UPDATE chat_threads SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    next,
    nowIso(),
    threadId,
    userId,
  );
}

export function deleteThread(userId: string, threadId: string): void {
  // 外键已带 ON DELETE CASCADE，但连接是长生命周期的，
  // 显式再删一次消息不花什么代价，也免得 PRAGMA 被谁关掉后留下孤儿行。
  const db = getDb();
  db.run('DELETE FROM chat_messages WHERE thread_id = ?', threadId);
  db.run('DELETE FROM chat_threads WHERE id = ? AND user_id = ?', threadId, userId);
}

/** 清空本人的全部会话（设置 › 数据）。返回删掉的会话数 */
export function deleteAllThreads(userId: string): number {
  const db = getDb();
  const count =
    db.get<{ c: number }>('SELECT count(*) AS c FROM chat_threads WHERE user_id = ?', userId)?.c ?? 0;
  db.run(
    'DELETE FROM chat_messages WHERE thread_id IN (SELECT id FROM chat_threads WHERE user_id = ?)',
    userId,
  );
  db.run('DELETE FROM chat_threads WHERE user_id = ?', userId);
  return count;
}

interface MessageRow {
  id: string;
  role: string;
  content: string;
  sources: string | null;
  engine: string | null;
  scope: string | null;
  attachments: string | null;
  trace: string | null;
  created_at: string;
}

export function listMessages(userId: string, threadId: string): StoredMessage[] {
  if (!findThread(userId, threadId)) return [];
  const rows = getDb().all<MessageRow>(
    `SELECT id, role, content, sources, engine, scope, attachments, trace, created_at
       FROM chat_messages WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC`,
    threadId,
  );
  return rows.map((row) => ({
    id: row.id,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    content: row.content,
    sources: parseJson<ChatSourceRow[]>(row.sources, []),
    engine: row.engine === 'model' || row.engine === 'offline' || row.engine === 'local' ? row.engine : null,
    scope: row.scope === 'on' || row.scope === 'off' ? row.scope : null,
    attachments: parseJson<{ id: string; name: string }[]>(row.attachments, []),
    trace: parseJson<AgentTrace | null>(row.trace, null),
    createdAt: row.created_at,
  }));
}

export function appendMessage(
  threadId: string,
  message: Omit<StoredMessage, 'id' | 'createdAt'> & { createdAt?: string },
): StoredMessage {
  const stamp = message.createdAt ?? nowIso();
  const messageId = id('msg');
  getDb().run(
    `INSERT INTO chat_messages (id, thread_id, role, content, sources, engine, scope, attachments, trace, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    messageId,
    threadId,
    message.role,
    message.content,
    message.sources.length ? JSON.stringify(message.sources) : null,
    message.engine,
    message.scope,
    message.attachments.length ? JSON.stringify(message.attachments) : null,
    message.trace ? JSON.stringify(message.trace) : null,
    stamp,
  );
  getDb().run('UPDATE chat_threads SET updated_at = ? WHERE id = ?', stamp, threadId);
  return { ...message, id: messageId, createdAt: stamp };
}

/**
 * 首问落标题：会话还叫「新对话」时，用提问内容顶上。
 * 用户手动改过标题就不再覆盖——他改过就说明那次命名是有意的。
 */
export function ensureTitle(userId: string, threadId: string, question: string): string {
  const row = getDb().get<{ title: string }>(
    'SELECT title FROM chat_threads WHERE id = ? AND user_id = ?',
    threadId,
    userId,
  );
  if (!row) return DEFAULT_TITLE;
  if (row.title !== DEFAULT_TITLE) return row.title;
  const next = clampTitle(question);
  if (next === DEFAULT_TITLE) return row.title;
  getDb().run('UPDATE chat_threads SET title = ? WHERE id = ? AND user_id = ?', next, threadId, userId);
  return next;
}

/* ── 附件 ─────────────────────────────────────────────────────
   只存解析后的纯文本：原始文件不落盘，省掉一套文件生命周期，
   教学场景也不需要回下载原件。                            */

export interface StoredAttachment {
  id: string;
  name: string;
  ext: string;
  size: number;
  chars: number;
  text: string;
}

/** 单份附件最多取多少字进上下文；超出的部分不参与推理，但会告诉用户 */
export const ATTACHMENT_CONTEXT_MAX = 6_000;
/** 一次提问最多带几份 */
export const ATTACHMENT_MAX_COUNT = 3;

export function createAttachment(
  userId: string,
  input: { name: string; ext: string; size: number; text: string },
): StoredAttachment {
  const attachmentId = id('att');
  getDb().run(
    `INSERT INTO chat_attachments (id, user_id, name, ext, size, chars, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    attachmentId,
    userId,
    input.name,
    input.ext,
    input.size,
    input.text.length,
    input.text,
    nowIso(),
  );
  return { id: attachmentId, name: input.name, ext: input.ext, size: input.size, chars: input.text.length, text: input.text };
}

/** 按 id 取附件，**同时校验归属**：不能靠别人的附件 id 把内容读出来 */
export function findAttachments(userId: string, ids: string[]): StoredAttachment[] {
  const wanted = ids.filter((item) => typeof item === 'string' && item.trim()).slice(0, ATTACHMENT_MAX_COUNT);
  if (!wanted.length) return [];
  const marks = wanted.map(() => '?').join(',');
  const rows = getDb().all<{
    id: string;
    name: string;
    ext: string;
    size: number;
    chars: number;
    text: string;
  }>(
    `SELECT id, name, ext, size, chars, text FROM chat_attachments
      WHERE user_id = ? AND id IN (${marks})`,
    userId,
    ...wanted,
  );
  // 按用户给的顺序还原，别让附件顺序在 prompt 里随机跳
  const byId = new Map(rows.map((row) => [row.id, row]));
  return wanted.map((item) => byId.get(item)).filter((item): item is NonNullable<typeof item> => Boolean(item));
}
