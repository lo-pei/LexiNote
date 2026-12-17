/**
 * 规划输出 `needs` 的归一化。
 *
 * prompt 给的契约是「不需要取料就让 needs 为空数组」，这里必须把
 * **「明确空数组」与「字段缺失」当成两件事**：
 *
 *   - `null`  —— 字段不是数组（模型没给），由调用方决定默认值；
 *   - `[]`    —— 模型明确说这次什么都不用查，必须尊重；
 *   - `[...]` —— 白名单过滤 + 去重 + 截断后的清单。
 *
 * 起因是一个真实的回归：调用处曾写成 `if (picked.length) needs = picked`，
 * 空数组被当成「没给」退回默认的 `['docs']`，于是每句「怎么背单词」
 * 都要白扫一遍全库——省成本的那一半完全失效，而且日志上看不出来，
 * 因为 `queries` 与 `hits` 都「正常」得有值。
 *
 * 另一个刻意选择：模型编了白名单外的名字（如 `translate`）时返回 `[]`
 * 而不是回退到 `['docs']`。它想要的能力这里没有，那就一次都别查，
 * 比拿一个不相干的词去扫库更省，也更不容易答非所问。
 */

/** 四只只读工具的固定名字。加工具必须同时改 prompt 的服务端说明 */
export const CHAT_NEEDS = ['docs', 'progress', 'review', 'vocab'] as const;

export type ChatNeed = (typeof CHAT_NEEDS)[number];

/** 一次最多用几只工具：三项读数已经够写满 400 字，再多只会稀释重点 */
export const MAX_CHAT_NEEDS = 3;

const ALLOWED = new Set<string>(CHAT_NEEDS);

export function pickNeeds(raw: unknown, max: number = MAX_CHAT_NEEDS): ChatNeed[] | null {
  if (!Array.isArray(raw)) return null;

  const picked = raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().toLowerCase())
    .filter((item): item is ChatNeed => ALLOWED.has(item));

  return [...new Set(picked)].slice(0, Math.max(0, max));
}
