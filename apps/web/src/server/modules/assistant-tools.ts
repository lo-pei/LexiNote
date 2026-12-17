import type { SessionUser } from '@ln/types';
import { getDb } from '../db';
import { courseProgress } from './teaching-progress';
import { reviewStats } from './review';

/**
 * 对话 agent 的只读工具。
 *
 * 三条纪律，改这个文件前先读：
 *
 * 1. **只读**。这五只工具没有一只写库。特别地，到期复习**不能调 `reviewQueue()`**——
 *    那个函数会先跑 `seedSchedules()` 把 20 条生词排进今日队列。用户只是问一句
 *    「我还有多少张卡」，不该因此改变他的复习计划。
 * 2. **算数在本机，说话才给模型**。`overview()` 与 `courseProgress()` 的做法是范本：
 *    先把数字算准，prompt 里只喂算好的结果。反过来做（把明细表丢给模型让它数）
 *    必然出现「12 个学生上了 15 次课」这类错误。
 * 3. **失败要能被区分**。每只工具返回带 `ok` 的对象，而不是抛异常或返回空数组——
 *    「今天没有到期」和「这张表查不了」在界面上必须是两句不同的话。
 */

/** 一批读数最多带多少字进上下文 */
const DIGEST_MAX = 1_200;

export interface ToolResult<T> {
  ok: boolean;
  data: T | null;
  /** 失败时给人看的一句话，成功时为 null */
  error: string | null;
}

const ok = <T>(data: T): ToolResult<T> => ({ ok: true, data, error: null });
const fail = <T>(error: string): ToolResult<T> => ({ ok: false, data: null, error });

/* ── 1. 教学进度 ───────────────────────────────────────────────
   没有 teaching_progress 表：进度由 `courseProgress()` 从课程安排 JSON
   + 班级 weekday + 今天日期**现算**。所以它只能回答「现在讲到哪」，
   不能回答「上个月讲到哪」——没有历史快照。                            */

export interface ProgressDigest {
  courseTitle: string;
  className: string | null;
  /** 本次课（或下一讲）序号；全部讲完为 null */
  currentNo: number | null;
  currentTitle: string | null;
  currentDate: string | null;
  week: number;
  totalWeeks: number;
  percent: number;
  done: number;
  total: number;
  /** 下一讲标题，用来回答「接下来讲什么」 */
  nextTitle: string | null;
  /** 未交的作业（含截止日） */
  assignments: { title: string; dueAt: string; overdue: boolean }[];
}

export function myProgress(user: SessionUser): ToolResult<ProgressDigest> {
  let list;
  try {
    list = courseProgress(user);
  } catch (error) {
    console.warn('[tool] 进度计算失败', error);
    return fail('课程进度这次没算出来');
  }
  if (!list.length) return fail('课程安排还没有导入，暂时看不到进度');

  // 学生可能选多门课。第一门是本班主课，其余暂不进上下文——
  // 一句话里塞三门课的进度，模型只会把数字串错。
  const main = list[0];
  if (!main) return fail('课程安排还没有导入，暂时看不到进度');
  const assignments = pendingAssignments(user.id, main.courseId);
  const idx = main.marks.findIndex((mark) => mark.no === main.currentNo);
  const next = idx >= 0 ? main.marks[idx + 1] : undefined;

  return ok({
    courseTitle: main.courseTitle,
    className: main.className,
    currentNo: main.currentNo,
    currentTitle: main.currentTitle,
    currentDate: main.currentDate ?? null,
    week: main.week,
    totalWeeks: main.totalWeeks,
    percent: main.percent,
    done: main.done,
    total: main.total,
    nextTitle: next?.title ?? null,
    assignments,
  });
}

/** 未交作业：只看本课程的 ASSIGNMENT，且学生自己没发过帖 */
function pendingAssignments(studentId: string, courseId: string): ProgressDigest['assignments'] {
  try {
    const rows = getDb().all<{ title: string; due_at: string }>(
      `SELECT t.title, t.due_at
         FROM forum_topics t
        WHERE t.course_id = ? AND t.type = 'ASSIGNMENT' AND t.due_at IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM forum_posts p
             WHERE p.topic_id = t.id AND p.author_id = ? AND p.parent_post_id IS NULL
          )
        ORDER BY t.due_at ASC
        LIMIT 5`,
      courseId,
      studentId,
    );
    const today = new Date().toISOString().slice(0, 10);
    return rows.map((row) => ({
      title: row.title,
      dueAt: row.due_at,
      overdue: row.due_at.slice(0, 10) < today,
    }));
  } catch (error) {
    // 作业查不到不影响进度本身，降级成空数组即可
    console.warn('[tool] 作业查询失败', error);
    return [];
  }
}

/* ── 2. 到期复习 ───────────────────────────────────────────────
   `reviewStats()` 只做三次 count，不写库，可以放心调。
   关键是把「没排期」与「没到期」分开：多数学生第一次进复习页之前
   `total` 都是 0，这不是故障，是还没初始化。                          */

export interface ReviewDigest {
  due: number;
  total: number;
  doneToday: number;
  /** 是否已经有排期。false 时告诉学生「进复习页会自动排一队」 */
  initialized: boolean;
}

export function dueReview(user: SessionUser): ToolResult<ReviewDigest> {
  try {
    const stats = reviewStats(user.id);
    return ok({ ...stats, initialized: stats.total > 0 });
  } catch (error) {
    console.warn('[tool] 复习统计失败', error);
    return fail('复习队列这次没取到');
  }
}

/* ── 3. 我的生词 ───────────────────────────────────────────────
   这是最容易被写错的一只。实测 `wordbook_items` 4,661 条里，
   **4,646 条是每个学生各复制一份的内置术语表**，真正的个人标记只有 15 条。
   不过滤 `wordbooks.kind`，回答「我生词还剩多少」必然是废话。

   过滤条件取 `kind='CUSTOM' OR mastery_level>0`：宁可重叠，也不要把
   「加到术语本里但标过掌握度」的词漏掉。                                */

export interface VocabDigest {
  /** 个人生词总数（已按上面的口径收窄） */
  total: number;
  /** 掌握度分布：0 未标、1–3 依次递进 */
  distribution: Record<string, number>;
  /** 最近加的词，给学生一个具体抓手 */
  items: { term: string; definition: string; mastery: number }[];
}

export function myVocab(user: SessionUser, limit = 10): ToolResult<VocabDigest> {
  const db = getDb();
  const scope = `i.user_id = ? AND (w.kind = 'CUSTOM' OR i.mastery_level > 0)`;
  try {
    const total =
      db.get<{ c: number }>(
        `SELECT count(*) AS c FROM wordbook_items i JOIN wordbooks w ON w.id = i.wordbook_id WHERE ${scope}`,
        user.id,
      )?.c ?? 0;

    const rows = db.all<{ mastery_level: number; n: number }>(
      `SELECT i.mastery_level, count(*) AS n
         FROM wordbook_items i JOIN wordbooks w ON w.id = i.wordbook_id
        WHERE ${scope}
        GROUP BY i.mastery_level`,
      user.id,
    );
    const distribution: Record<string, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
    for (const row of rows) distribution[String(row.mastery_level)] = row.n;

    const items = db.all<{ term: string; definition_zh: string; mastery_level: number }>(
      `SELECT e.term, e.definition_zh, i.mastery_level
         FROM wordbook_items i
         JOIN wordbooks w ON w.id = i.wordbook_id
         JOIN vocabulary_entries e ON e.id = i.entry_id
        WHERE ${scope}
        ORDER BY i.added_at DESC
        LIMIT ?`,
      user.id,
      Math.max(1, Math.min(30, Math.trunc(limit))),
    );

    return ok({
      total,
      distribution,
      items: items.map((row) => ({
        term: row.term,
        definition: row.definition_zh,
        mastery: row.mastery_level,
      })),
    });
  } catch (error) {
    console.warn('[tool] 生词查询失败', error);
    return fail('生词本这次没取到');
  }
}

/* ── 装配 ─────────────────────────────────────────────────────
   把若干只工具的结果压成一段「学习读数」文本，交给作答 prompt 的第二块。
   刻意写成事实罗列而不是自然语言：模型容易把「12 张到期」改写成
   「不少词到期了」，而这两个说法对学生的可执行性完全不同。              */

export function renderDigest(parts: {
  progress?: ToolResult<ProgressDigest>;
  review?: ToolResult<ReviewDigest>;
  vocab?: ToolResult<VocabDigest>;
}): string {
  const lines: string[] = [];

  const p = parts.progress;
  if (p) {
    if (!p.ok || !p.data) {
      lines.push(`- 教学进度：${p.error ?? '暂不可用'}`);
    } else {
      const d = p.data;
      const where = d.currentNo
        ? `第 ${d.currentNo} 讲《${d.currentTitle ?? '未命名'}》`
        : '全部专题已讲完';
      lines.push(`- 教学进度：${d.courseTitle}${d.className ? `（${d.className}）` : ''}，第 ${d.week}/${d.totalWeeks} 周，已讲 ${d.done}/${d.total} 讲（${d.percent}%），当前${where}`);
      if (d.nextTitle) lines.push(`- 下一讲：${d.nextTitle}`);
      if (d.assignments.length) {
        const items = d.assignments.map((a) => `${a.title}（${a.overdue ? '已逾期' : '截止'} ${a.dueAt.slice(0, 10)}）`);
        lines.push(`- 未交作业：${items.join('；')}`);
      } else {
        lines.push('- 未交作业：无');
      }
    }
  }

  const r = parts.review;
  if (r) {
    if (!r.ok || !r.data) {
      lines.push(`- 复习：${r.error ?? '暂不可用'}`);
    } else if (!r.data.initialized) {
      lines.push('- 复习：还没有开始排期，进入复习页会自动排一队（20 个词）');
    } else {
      lines.push(`- 复习：今日到期 ${r.data.due} 个，已排期 ${r.data.total} 个，今天已完成 ${r.data.doneToday} 个`);
    }
  }

  const v = parts.vocab;
  if (v) {
    if (!v.ok || !v.data) {
      lines.push(`- 生词：${v.error ?? '暂不可用'}`);
    } else if (v.data.total === 0) {
      lines.push('- 生词：个人生词本还是空的');
    } else {
      const dist = v.data.distribution;
      lines.push(
        `- 生词：个人生词 ${v.data.total} 个（未标掌握 ${dist['0'] ?? 0}、一档 ${dist['1'] ?? 0}、二档 ${dist['2'] ?? 0}、三档 ${dist['3'] ?? 0}）`,
      );
      if (v.data.items.length) {
        lines.push(`- 最近加入：${v.data.items.map((i) => `${i.term}（${i.definition}）`).join('、')}`);
      }
    }
  }

  const text = lines.join('\n');
  return text.length > DIGEST_MAX ? `${text.slice(0, DIGEST_MAX)}…` : text;
}