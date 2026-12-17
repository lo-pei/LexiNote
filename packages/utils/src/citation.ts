/**
 * 引用角标的校验。
 *
 * 背景：提示词要求模型「用到哪条资料就在句末标 [1]、[2]」，但从来没有任何代码
 * 检查过这个编号是否越界。模型标一个 [7] 而实际只有 4 条证据时，前端按
 * `sources[index]` 取不到东西，界面上会留一个指向虚空的角标。
 *
 * 这里刻意做成纯函数：不碰数据库、不看 DOM，输入是「一段文本 + 合法证据条数」，
 * 输出是「清洗后的文本 + 被抹掉的编号」。这样它能进单测，也能被未来的导出、
 * 分享、摘要复用，而不只是对话页。
 */

/** 形如 [1]、[12]；不匹配 [a]、[]、[[1]] 这类 */
const CITATION = /\[(\d{1,2})\]/g;

export interface CitationResult {
  /** 抹掉了越界角标的正文 */
  text: string;
  /** 出现过的合法编号，去重，升序 */
  used: number[];
  /** 被判为越界并抹除的编号，去重，升序 */
  invalid: number[];
}

/**
 * 扫描并清理越界引用。
 *
 * 三个细节值得说明：
 * 1. **编号从 1 开始**。`[0]` 一律判越界——模型偶尔会用 0 起编号，
 *    而资料列表在界面上是从 [1] 排的，放过去就是一个永远点不亮的角标。
 * 2. 抹除时连同角标前的一个空格一起去掉，避免留下「……的原则 。」这种尾巴。
 * 3. 不合并连续编号、不改写合法编号——校验只做一件事，别在这里顺手「优化」文本，
 *    否则模型写「[1][3]」会被悄悄改成「[1]-[3]」，反而失真。
 */
export function checkCitations(raw: string, sourceCount: number): CitationResult {
  const used = new Set<number>();
  const invalid = new Set<number>();

  const text = raw.replace(CITATION, (whole, digits: string) => {
    const n = Number(digits);
    if (n >= 1 && n <= sourceCount) {
      used.add(n);
      return whole;
    }
    invalid.add(n);
    return '';
  });

  // 抹除后可能留下「  标点」或多于一个空格，只在这里收一次
  const cleaned = text.replace(/[ \t]{2,}/g, ' ').replace(/\s+([，。；、！？,.;!?])/g, '$1');

  return {
    text: cleaned,
    used: [...used].sort((a, b) => a - b),
    invalid: [...invalid].sort((a, b) => a - b),
  };
}

/**
 * 是否需要在答案末尾补一句「本轮没有可对应的站内出处」。
 *
 * 判据刻意保守：**有越界编号、且一个合法编号都没有**才补。
 * 模型写「根据常识回答」时一个角标都不标，这是正常的，不该被追责；
 * 但它标了 [5][6] 却只有 3 条资料，说明它在编造出处，必须提示学生。
 */
export function needsCitationNotice(result: CitationResult): boolean {
  return result.invalid.length > 0 && result.used.length === 0;
}