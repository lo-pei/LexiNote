import type { DocKind, Role, SessionUser, TiptapDoc } from '@ln/types';
import { textOf } from '@ln/utils';
import { getDb } from '../../db';
import { getDocument } from '../documents';
import { searchDocuments, type SearchHit } from '../search';
import { dueReview, myProgress, myVocab } from '../assistant-tools';
import { courseProgress } from '../teaching-progress';
import type { ChatSource } from './types';

/**
 * Agent 的只读工具注册表。
 *
 * 四条纪律：
 * 1. **只读**：八只工具没有一只写库；`due_reviews` 不调用会 seed 排期的 reviewQueue()。
 * 2. **注册即文档**：description 与 parameters 直接进原生 tools 声明，也用于
 *    JSON 回退协议的提示；新增工具只改这一张表。
 * 3. **ACL 在服务端**：roles 决定谁能调用，而不是靠提示词约束。教师专属两只
 *    （class_overview / pending_reviews）对学生连声明都不发。
 * 4. **结果裁剪**：单次结果 ≤1200 字符，数字与事实在本机算好再交给模型。
 *
 * 证据账本（SourceLedger）只有 search_materials 与 read_document 会写入，
 * 最多 6 条；编号 [n] 与最终「出处」列表一一对应，模型引用超界会被引用校验抹掉。
 */

export const MAX_TOOL_RESULT = 1_200;
export const MAX_SOURCES = 6;

const KIND_LABEL: Record<DocKind, string> = {
  COURSEWARE: '课件',
  NOTE: '笔记',
  TEXTBOOK: '教材',
  LAW: '英文法律',
};

const stripMarks = (value: string): string => value.replace(/[\u0001\u0002]/g, '');

export function clip(value: string, max = MAX_TOOL_RESULT): string {
  const text = value.trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 证据账本：编号一旦分配就不回收，保证 [n] 在整轮对话里指向同一份材料 */
export class SourceLedger {
  readonly sources: ChatSource[] = [];
  private readonly index = new Map<string, number>();

  /** 返回编号；账本已满且是新材料时返回 null */
  add(hit: { docId: string; title: string; kind: DocKind; snippet: string }): number | null {
    const existing = this.index.get(hit.docId);
    if (existing) return existing;
    if (this.sources.length >= MAX_SOURCES) return null;
    const no = this.sources.length + 1;
    this.index.set(hit.docId, no);
    this.sources.push({
      id: hit.docId,
      title: hit.title,
      href: `/docs/${hit.docId}`,
      kind: hit.kind,
      label: KIND_LABEL[hit.kind],
      snippet: stripMarks(hit.snippet).replace(/\s+/g, ' ').slice(0, 160),
    });
    return no;
  }

  numberOf(docId: string): number | null {
    return this.index.get(docId) ?? null;
  }
}

export interface ToolContext {
  user: SessionUser;
  ledger: SourceLedger;
  /** 带附件时站内检索与 read_document 不开放，避免两套依据互相串 */
  attachments: boolean;
  dailyReviewCap: number;
  /** 用户技能声明的共享工具白名单；不传 = 不收窄（内置技能与无技能对话） */
  only?: readonly string[];
}

export interface ToolOutcome {
  ok: boolean;
  text: string;
}

interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** 能调用这只工具的角色。教师专属工具不发给学生。 */
  roles: Role[];
  run(args: Record<string, unknown>, ctx: ToolContext): ToolOutcome;
}

const asString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const asInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
};

/** Tiptap 正文转纯文本：顶层块之间保留换行，否则段落会粘成一段 */
function plainDoc(doc: TiptapDoc): string {
  return (doc.content ?? [])
    .map((node) => textOf(node))
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const ALL_ROLES: Role[] = ['ADMIN', 'TEACHER', 'STUDENT'];
const TEACHER_ROLES: Role[] = ['ADMIN', 'TEACHER'];

/* ── 八只工具 ───────────────────────────────────────────────── */

const TOOLS: ToolDef[] = [
  {
    name: 'search_materials',
    description:
      '检索站内课件、笔记、教材与英文法律，返回带 [n] 编号的标题与片段。要回答「课文怎么说的」「哪里提到」时先用它。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索词，中英文均可；多个关键词用空格分开' },
        limit: { type: 'integer', description: '最多返回几条，1–5，默认 4', minimum: 1, maximum: 5 },
      },
      required: ['query'],
    },
    roles: ALL_ROLES,
    run(args, ctx) {
      const query = asString(args.query);
      if (!query) return { ok: false, text: '缺少 query 参数。' };
      const limit = asInt(args.limit, 4, 1, 5);
      try {
        const result = searchDocuments(query, ctx.user, { limit: 8 });
        if (!result.hits.length) {
          return {
            ok: true,
            text: `没有命中「${query}」。可以换一个更短的关键词再查；这不等于站内没有，只说明这个查法没找到。`,
          };
        }
        const lines: string[] = [];
        let added = 0;
        for (const hit of result.hits as SearchHit[]) {
          const no = ctx.ledger.add(hit);
          if (no === null) continue;
          lines.push(
            `[${no}] ${hit.title}（${KIND_LABEL[hit.kind]}${hit.courseTitle ? ` · ${hit.courseTitle}` : ''}）\n${stripMarks(hit.snippet).replace(/\s+/g, ' ')}`,
          );
          added += 1;
          if (added >= limit) break;
        }
        if (!lines.length) {
          return {
            ok: true,
            text: '这些结果都已经在证据账本里，或账本已满 6 条。直接使用已有编号，不要再加新编号。',
          };
        }
        return { ok: true, text: lines.join('\n\n') };
      } catch (error) {
        console.warn('[tool] 检索失败', error);
        return { ok: false, text: '检索这次失败了（不是「没有资料」）。可以稍后重试，或直接说明无法查证。' };
      }
    },
  },
  {
    name: 'read_document',
    description:
      '按文档 id 读取站内文档正文（可分段落取）。先用 search_materials 找到 id；读到的内容若在账本里已有编号，引用那个编号。',
    parameters: {
      type: 'object',
      properties: {
        doc_id: { type: 'string', description: 'search_materials 返回的文档 id' },
        start: { type: 'integer', description: '起始字符位置，默认 0', minimum: 0 },
        max_chars: { type: 'integer', description: '读取多少字，400–2000，默认 1600', minimum: 400, maximum: 2_000 },
      },
      required: ['doc_id'],
    },
    roles: ALL_ROLES,
    run(args, ctx) {
      const docId = asString(args.doc_id);
      if (!docId) return { ok: false, text: '缺少 doc_id 参数。' };
      if (ctx.attachments) {
        return { ok: false, text: '这次提问带了附件，按约定只依据附件作答，不读站内文档。' };
      }
      try {
        const doc = getDocument(docId, ctx.user);
        const text = plainDoc(doc.content);
        const start = asInt(args.start, 0, 0, Math.max(0, text.length - 1));
        const max = asInt(args.max_chars, 1_600, 400, 2_000);
        const slice = text.slice(start, start + max);
        const no = ctx.ledger.add({
          docId: doc.id,
          title: doc.title,
          kind: doc.kind,
          snippet: slice.slice(0, 160),
        });
        const head = `《${doc.title}》（${KIND_LABEL[doc.kind]}）${no ? `出处 [${no}]` : '证据账本已满，无编号'}，第 ${start}–${start + slice.length} 字：`;
        const tail = start + slice.length < text.length ? `\n（如需继续，把 start 设为 ${start + slice.length}）` : '';
        return { ok: true, text: `${head}\n${slice}${tail}` };
      } catch (error) {
        const message = error instanceof Error ? error.message : '文档读不了。';
        return { ok: false, text: `${message} 不要假装读过这份材料。` };
      }
    },
  },
  {
    name: 'my_progress',
    description: '读取当前学生的课程进度、本周位置与未交作业。问「讲到哪」「有什么作业」时使用。教师调用返回其所教课程。',
    parameters: { type: 'object', properties: {}, required: [] },
    roles: ALL_ROLES,
    run(_args, ctx) {
      const result = myProgress(ctx.user);
      if (!result.ok || !result.data) return { ok: false, text: result.error ?? '进度这次没取到。' };
      const d = result.data;
      const lines = [
        `课程：${d.courseTitle}${d.className ? `（${d.className}）` : ''}`,
        `进度：第 ${d.week}/${d.totalWeeks} 周，已讲 ${d.done}/${d.total} 讲（${d.percent}%）`,
        d.currentNo
          ? `当前：第 ${d.currentNo} 讲《${d.currentTitle ?? '未命名'}》${d.currentDate ? `，日期 ${d.currentDate}` : ''}`
          : '当前：全部专题已讲完',
      ];
      if (d.nextTitle) lines.push(`下一讲：${d.nextTitle}`);
      lines.push(
        d.assignments.length
          ? `未交作业：${d.assignments.map((a) => `${a.title}（${a.overdue ? '已逾期' : '截止'} ${a.dueAt.slice(0, 10)}）`).join('；')}`
          : '未交作业：无',
      );
      return { ok: true, text: lines.join('\n') };
    },
  },
  {
    name: 'due_reviews',
    description: '读取当前用户的复习排期：今日到期、已排期总数、今天已完成，以及个人每日上限。问「今天要复习多少」时使用。',
    parameters: { type: 'object', properties: {}, required: [] },
    roles: ALL_ROLES,
    run(_args, ctx) {
      const result = dueReview(ctx.user);
      if (!result.ok || !result.data) return { ok: false, text: result.error ?? '复习统计这次没取到。' };
      const d = result.data;
      const cap = ctx.dailyReviewCap > 0 ? `${ctx.dailyReviewCap} 个` : '不限';
      if (!d.initialized) {
        return {
          ok: true,
          text: `还没有开始排期（已排期 0 个）。进入复习页会自动排一队（20 个词），现在不用把它当成故障。个人每日上限：${cap}。`,
        };
      }
      return {
        ok: true,
        text: `今日到期 ${d.due} 个；已排期 ${d.total} 个；今天已完成 ${d.doneToday} 个。个人每日上限：${cap}。`,
      };
    },
  },
  {
    name: 'my_vocab',
    description: '读取当前用户的个人生词与掌握度分布；可给 query 只看包含该词或释义的词。问「我的生词」「这个词我加过吗」时使用。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '可选：过滤词或中文释义' },
        limit: { type: 'integer', description: '最多列几个，1–20，默认 10', minimum: 1, maximum: 20 },
      },
      required: [],
    },
    roles: ALL_ROLES,
    run(args, ctx) {
      const result = myVocab(ctx.user, 30);
      if (!result.ok || !result.data) return { ok: false, text: result.error ?? '生词本这次没取到。' };
      const query = asString(args.query).toLowerCase();
      const limit = asInt(args.limit, 10, 1, 20);
      const items = query
        ? result.data.items.filter(
            (item) => item.term.toLowerCase().includes(query) || item.definition.includes(query),
          )
        : result.data.items;

      if (query && !items.length) {
        return { ok: true, text: `个人生词里没有与「${query}」匹配的词（共 ${result.data.total} 个）。这不等于站内术语表没有收录。` };
      }
      const dist = result.data.distribution;
      const lines = [
        `个人生词 ${result.data.total} 个（未标掌握 ${dist['0'] ?? 0}、一档 ${dist['1'] ?? 0}、二档 ${dist['2'] ?? 0}、三档 ${dist['3'] ?? 0}）`,
      ];
      if (items.length) {
        lines.push(
          `词条：${items
            .slice(0, limit)
            .map((item) => `${item.term}（${item.definition}；掌握 ${item.mastery}）`)
            .join('、')}`,
        );
      } else {
        lines.push('个人生词本还是空的。');
      }
      return { ok: true, text: lines.join('\n') };
    },
  },
  {
    name: 'lookup_term',
    description: '查站内术语表：英文术语、音标、中文释义与法律领域。解释术语或确认译名时先查它；没收录会明确说没有。',
    parameters: {
      type: 'object',
      properties: {
        term: { type: 'string', description: '要查的英文术语或中文说法' },
        limit: { type: 'integer', description: '最多几条，1–5，默认 3', minimum: 1, maximum: 5 },
      },
      required: ['term'],
    },
    roles: ALL_ROLES,
    run(args) {
      const term = asString(args.term);
      if (!term) return { ok: false, text: '缺少 term 参数。' };
      const limit = asInt(args.limit, 3, 1, 5);
      try {
        const like = `%${term}%`;
        const rows = getDb().all<{
          term: string;
          phonetic: string | null;
          definition_zh: string;
          definition_en: string | null;
          legal_domain: string | null;
        }>(
          `SELECT term, phonetic, definition_zh, definition_en, legal_domain
             FROM vocabulary_entries
            WHERE term LIKE ? OR definition_zh LIKE ? OR definition_en LIKE ?
            ORDER BY CASE WHEN lower(term) = lower(?) THEN 0 WHEN term LIKE ? THEN 1 ELSE 2 END, length(term)
            LIMIT ?`,
          like,
          like,
          like,
          term,
          `${term}%`,
          limit,
        );
        if (!rows.length) {
          return {
            ok: true,
            text: `站内术语表没有收录「${term}」。可以 search_materials 查课文里的用法；若按通用知识解释，要说明未能在站内核实。`,
          };
        }
        return {
          ok: true,
          text: rows
            .map(
              (row) =>
                `${row.term}${row.phonetic ? ` /${row.phonetic}/` : ''}：${row.definition_zh}${row.legal_domain ? `（${row.legal_domain}）` : ''}`,
            )
            .join('\n'),
        };
      } catch (error) {
        console.warn('[tool] 术语查询失败', error);
        return { ok: false, text: '术语表这次没查成。' };
      }
    },
  },
  {
    name: 'class_overview',
    description: '教师视角：查看自己所教课程的班级、学生人数与教学进度；可指定 course_id。学生不可用。',
    parameters: {
      type: 'object',
      properties: {
        course_id: { type: 'string', description: '可选：只看某一门课' },
      },
      required: [],
    },
    roles: TEACHER_ROLES,
    run(args, ctx) {
      const wanted = asString(args.course_id);
      try {
        if (ctx.user.role === 'ADMIN') {
          const rows = getDb().all<{ id: string; title: string; class_name: string | null; students: number }>(
            `SELECT c.id, c.title, cl.name AS class_name,
                    (SELECT count(*) FROM enrollments e WHERE e.course_id = c.id) AS students
               FROM courses c
               LEFT JOIN classes cl ON cl.id = c.class_id
              ${wanted ? 'WHERE c.id = ?' : ''}
              ORDER BY cl.name ASC, c.title ASC
              LIMIT 12`,
            ...(wanted ? [wanted] : []),
          );
          if (!rows.length) return { ok: true, text: '没有找到课程。' };
          return {
            ok: true,
            text: rows
              .map((row) => `《${row.title}》${row.class_name ? `（${row.class_name}）` : ''}：学生 ${row.students} 人`)
              .join('\n'),
          };
        }

        const list = courseProgress(ctx.user).filter((course) => !wanted || course.courseId === wanted);
        if (!list.length) return { ok: true, text: '你名下还没有课程安排或课程。' };
        const lines = list.slice(0, 6).map((course) => {
          const students =
            getDb().get<{ c: number }>(`SELECT count(*) AS c FROM enrollments WHERE course_id = ?`, course.courseId)
              ?.c ?? 0;
          const where = course.currentNo
            ? `第 ${course.currentNo} 讲《${course.currentTitle ?? '未命名'}》`
            : '专题已讲完';
          return `《${course.courseTitle}》${course.className ? `（${course.className}）` : ''}：学生 ${students} 人；第 ${course.week}/${course.totalWeeks} 周，已讲 ${course.done}/${course.total}，当前${where}`;
        });
        return { ok: true, text: lines.join('\n') };
      } catch (error) {
        console.warn('[tool] 班级概览失败', error);
        return { ok: false, text: '班级概览这次没算出来。' };
      }
    },
  },
  {
    name: 'pending_reviews',
    description: '教师视角：查看待审的 AI 术语草稿与译文草稿数量及最近几条术语。学生不可用。',
    parameters: { type: 'object', properties: {}, required: [] },
    roles: TEACHER_ROLES,
    run() {
      try {
        const db = getDb();
        const terms =
          db.get<{ c: number }>(`SELECT count(*) AS c FROM ai_term_suggestions WHERE status = 'AI_DRAFT'`)?.c ?? 0;
        const translations =
          db.get<{ c: number }>(`SELECT count(*) AS c FROM translation_templates WHERE status = 'AI_DRAFT'`)?.c ?? 0;
        const latest = db.all<{ term: string }>(
          `SELECT term FROM ai_term_suggestions WHERE status = 'AI_DRAFT' ORDER BY created_at DESC LIMIT 5`,
        );
        const lines = [`待审术语草稿 ${terms} 条；待审译文草稿 ${translations} 条。`];
        if (latest.length) lines.push(`最近待审术语：${latest.map((row) => row.term).join('、')}。`);
        if (!terms && !translations) lines.push('目前没有待审草稿。');
        return { ok: true, text: lines.join('\n') };
      } catch (error) {
        console.warn('[tool] 待审统计失败', error);
        return { ok: false, text: '待审统计这次没取到。' };
      }
    },
  },
];

const BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));

/** 发给模型的工具声明：按角色过滤；带附件时去掉站内检索两只 */
export function toolSpecsFor(user: SessionUser, options: { attachments: boolean; only?: readonly string[] }): {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}[] {
  return TOOLS.filter((tool) => tool.roles.includes(user.role))
    .filter((tool) => !options.only || options.only.includes(tool.name))
    .filter((tool) => !(options.attachments && (tool.name === 'search_materials' || tool.name === 'read_document')))
    .map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));
}

export function canUseTool(name: string, user: SessionUser, only?: readonly string[]): boolean {
  const tool = BY_NAME.get(name);
  if (!tool || !tool.roles.includes(user.role)) return false;
  return !only || only.includes(name);
}

export function executeTool(name: string, rawArgs: unknown, ctx: ToolContext): ToolOutcome {
  const tool = BY_NAME.get(name);
  if (!tool) return { ok: false, text: `没有这只工具：${name}。只能使用目录里列出的工具。` };
  if (!tool.roles.includes(ctx.user.role)) return { ok: false, text: '当前账号没有使用这只工具的权限。' };
  if (ctx.only && !ctx.only.includes(name)) {
    return { ok: false, text: `当前技能没有声明使用「${name}」，只能用技能目录里的工具。` };
  }
  if (ctx.attachments && (name === 'search_materials' || name === 'read_document')) {
    return { ok: false, text: '这次提问带了附件，按约定只依据附件作答，不检索站内材料。' };
  }
  const args = rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : {};
  try {
    const outcome = tool.run(args, ctx);
    return { ...outcome, text: clip(outcome.text) };
  } catch (error) {
    console.warn('[tool] 执行异常', name, error);
    return { ok: false, text: '这只工具执行时出错了。不要假装拿到了结果。' };
  }
}

/** 给系统提示的紧凑目录（名称 + 参数 + 一句话），与原生声明同源。
    JSON 回退协议没有原生 tools 声明，全靠这段文字让模型知道怎么调。 */
export function renderToolCatalog(user: SessionUser, options: { attachments: boolean; only?: readonly string[] }): string {
  return toolSpecsFor(user, options)
    .map((spec) => {
      const params = Object.keys(
        (spec.function.parameters as { properties?: Record<string, unknown> }).properties ?? {},
      );
      return `- ${spec.function.name}${params.length ? `(${params.join(', ')})` : ''}：${spec.function.description}`;
    })
    .join('\n');
}