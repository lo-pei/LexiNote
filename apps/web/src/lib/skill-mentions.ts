/**
 * 输入框里的技能标签（@ 提及）。
 *
 * 交互约定：用户点「+ › 使用技能」后，技能以 `@短名` 的形式插进草稿的
 * 光标处（如 `@精读 这段话…`）。一条消息可以放多个技能标签：
 * **每个标签只作用于它后面、下一个标签之前的文字**；
 * 标签后面没有文字（放在句尾或单独一条）时，作用于整条消息。
 *
 * 解析在服务端做（loop.ts），客户端只用 SKILL_LABELS 显示短名、
 * 以及用 parseSkillMentions 在发送前把标签换算成提示（可选）。
 * 这个文件同时被客户端组件引用，不能引入任何服务端依赖。
 */

/** 内置技能在界面与 @ 标签里的短名 */
export const SKILL_LABELS: Record<string, string> = {
  'close-reading': '精读',
  'sentence-breakdown': '长难句',
  'term-explainer': '术语',
  'translation-draft': '翻译',
  'quiz-authoring': '出题',
  'case-briefing': '判例导读',
  'writing-feedback': '写作批改',
  'study-coach': '学习教练',
  'study-planner': '学习计划',
  'citation-check': '引用核对',
};

export function skillLabel(name: string): string {
  return SKILL_LABELS[name] ?? name;
}

export interface SkillMentionPlan {
  /** 去掉 @ 标签后的正文（发给模型当「用户问题」） */
  cleaned: string;
  /** 标签与它划定的文字；`text` 为空串表示作用于整条消息 */
  segments: { skill: string; text: string }[];
  /** 提到的技能名，按首次出现排序去重 */
  used: string[];
}

/**
 * 从草稿里认出 @ 标签。
 *
 * 认得两种写法：内置技能的中文短名（@精读）与个人技能的名字（@my-skill）。
 * 认不出的 @ 词（比如 @张三）原样留在正文里，不当作技能。
 * 标签需要以空格或标点与正文分开——插入时已经自动补了空格。
 */
export function parseSkillMentions(text: string, skills: { name: string }[]): SkillMentionPlan {
  if (!text || !text.includes('@')) return { cleaned: text, segments: [], used: [] };

  const alias = new Map<string, string>();
  for (const skill of skills) {
    alias.set(skill.name.toLowerCase(), skill.name);
    const label = SKILL_LABELS[skill.name];
    if (label) alias.set(label.toLowerCase(), skill.name);
  }

  const tokens: { skill: string; start: number; end: number }[] = [];
  const pattern = /@([\p{L}\p{N}][\p{L}\p{N}-]*)/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const name = alias.get((match[1] ?? '').toLowerCase());
    if (!name) continue;
    tokens.push({ skill: name, start: match.index, end: match.index + match[0].length });
  }
  if (!tokens.length) return { cleaned: text, segments: [], used: [] };

  let cleaned = '';
  let cursor = 0;
  for (const token of tokens) {
    cleaned += text.slice(cursor, token.start);
    cursor = token.end;
  }
  cleaned += text.slice(cursor);

  const segments: { skill: string; text: string }[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const next = tokens[index + 1];
    const span = text.slice(token.end, next ? next.start : text.length);
    segments.push({ skill: token.skill, text: span.replace(/\s+/g, ' ').trim() });
  }

  return {
    cleaned: cleaned.replace(/[ \t]{2,}/g, ' ').trim(),
    segments,
    used: [...new Set(tokens.map((token) => token.skill))],
  };
}

/** 在草稿的指定位置插入一个技能标签，返回新草稿与新光标位置 */
export function insertSkillToken(
  draft: string,
  position: number,
  label: string,
): { next: string; cursor: number } {
  const safe = Math.min(Math.max(0, position), draft.length);
  const before = draft.slice(0, safe);
  const after = draft.slice(safe);
  const padBefore = before && !/[\s\n]$/.test(before) ? ' ' : '';
  const padAfter = !after || !/^[\s\n]/.test(after) ? ' ' : '';
  const token = `${padBefore}@${label}${padAfter}`;
  return { next: `${before}${token}${after}`, cursor: safe + token.length };
}