---
name: legal-translation
description: Translate legal English and Chinese with locked terms, sourced equivalents and plain precise wording. Use for contracts, statutes, judgments or termbases; not for general prose.
---

# 法律英汉互译

法律翻译最危险的失败不是「看不懂」，而是「读起来通顺，法律效力却偏了」。本 skill 用四道闸门防这种偏差：**分级来源 → 译前锁定 → 逻辑骨架 → 显式自检**。

## 适用与不适用

- 适用：合同、章程、判决/裁定、法律法规、条约、法律意见书、术语表、案例与教材中的法律段落。
- 不适用：一般商业文案、文学翻译、纯口语；也不替代律师出具法律意见。

## 冲突裁决顺序

1. **精确 > 通俗**：通俗化只动句法，不动概念。
2. **锁定 > 流畅**：同一术语全文只用一个译法，除非显式重锁定。
3. **可追溯 > 自信**：没实际查到来源就标「待核」，不得编造出处。
4. **显式 > 隐式**：所有判断写进模块 3/4，不藏在译文里。

## 两种模式

| 模式 | 触发 | 输出 |
| :--- | :--- | :--- |
| 完整 | 合同、判决、法规、条约、整篇文书、要交付的译文 | 四模块（见下） |
| 轻量 | 单词、单句、术语速查 | 译文 + 术语依据 + 风险提示，不列表格 |

只要涉及「整篇」或「要交付」，一律完整模式。

## 完整模式流程

### 0. 定参数（缺省时先声明假设）

- 方向：EN→ZH / ZH→EN。
- 文书类型与法域：合同（中国法 / 英国法 / 纽约法）、判决（普通法）、法规（中国法）、条约（国际公法）。
- 用途：参考译 / 正式签署 / 教学对照 / 入句库。
- 保留项：条号、页码、脚注、斜体、定义词首字母大写、附件编号。

参数会改变译法（例如 `shall` 在合同与法条中的处理不同）。无法确认时，写明「按……处理」，不要默默假设。

### 1. 译前术语对齐

先抽候选，再查源，再锁定。**不要边译边定术语。**

```bash
# 仅在词库缺失或需要更新时运行（已抓取到 data/ 则可跳过）
node .trae/skills/legal-translation/scripts/fetch-hk-doj.mjs                 # 英汉 E-C
node .trae/skills/legal-translation/scripts/fetch-hk-doj.mjs --version ce    # 汉英 C-E
node .trae/skills/legal-translation/scripts/fetch-unterm.mjs                 # UNTERM 常用国际法术语缓存
node .trae/skills/legal-translation/scripts/import-npc-zh.mjs --source <docx 目录>  # 中国法律中文原本
node .trae/skills/legal-translation/scripts/align-npc-zh-en.mjs                    # 核心法中英条号对齐

# 从原文抽候选术语：本地香港词库 + 美国法词库
node .trae/skills/legal-translation/scripts/termbase.mjs extract --source <原文.md> --out .trae/skills/legal-translation/.work/terms.csv

# 查一个词：本地香港词库 + 美国法词库 + 人大英文法律库；UNTERM 仅在联网时补充
node .trae/skills/legal-translation/scripts/termbase.mjs lookup --term "indemnify"
```

每个核心术语至少填四栏：**源术语 / 锁定译法 / 基础释义 / 禁用译法**；再加两栏来源：**层级 + 编号或 URL**。模板见 `assets/termbase.template.csv`。

规则：

- **先看域是否匹配，再看层级。** UNTERM 的 `consideration` 可能落在「审议事项」；这在合同语境是错的。域不匹配的 T1 条目不得引用。
- 层级：T1 机构库/官方译本 > T2 权威词典 > T3 平行语料。平行语料给的是「语境中实际怎么说」，不是定义。
- **词典义 ≠ 合同语境功能译法。** `indemnify` 的词典义是「赔偿」，但在 `indemnify A against B` 中功能是「使 A 免受 B 造成的损害 / 赔偿 A 因此所受损失」。
- 查不到就写 `待核`，选最保守的译法，并在模块 3 说明。**不得编造 recordID、页码或链接。**

### 2. 逻辑骨架

对超过 35 词、或含 `provided that / notwithstanding / subject to / save as / without prejudice to / unless` 的句子，先写骨架再译：

```text
条件 A（if / when / in the event that）
→ 限制 B（subject to / to the extent that）
→ 义务或后果 C（shall / may / is entitled to）
→ 但书 D（provided that）
→ 优先 E（notwithstanding）
```

骨架必须逐项对应原文；译完后逐项回勾。**为通顺删掉一个条件分支，等于改写法律效果。**

### 3. 翻译

- 锁定术语原文照用；定义词的大小写、单复数按原文。
- 情态动词按强度表处理（见 `references/modality-and-structure.md`），不搞「shall = 应」一刀切。
- 句法可拆可顺，但每个修饰成分必须归位：谁、做什么、在什么条件下、例外是什么、违反有什么后果。
- 条号保留原编号体系，全文体例统一（`Article 5` → 第 5 条；`Section 5` → 第 5 节或第 5 条，按文书体例定一次后不再变）。
- 交叉引用（`Clause 8`、`Schedule 2`）与原文一一对应，不改号。

### 4. 自检（必须跑）

```bash
node .trae/skills/legal-translation/scripts/termbase.mjs check \
  --source <原文.md> --target <译文.md> --termbase .trae/skills/legal-translation/.work/terms.csv
```

脚本报四类问题：术语漏译或多种译法、禁用译法、情态强度失衡、逻辑标记缺失。错误必须修完；提示逐条判断。

原文与译文都先存为 UTF-8 纯文本（`.md` / `.txt`），临时文件放 `.trae/skills/legal-translation/.work/`；术语表保留模板列名（`source_term`、`target_term` 等），脚本按列名读取。

再人工过一遍：

- 假朋友与法系错位（`references/false-friends.md`）；
- 条件、例外、但书是否全部落地；
- 情态强度是否被抬高或削弱；
- 通俗化是否动了术语、范围词或操作性动词。

### 5. 输出四模块

严格按 `assets/output-template.md`：

1. 术语对齐表（含依据）；
2. 译文主体；
3. 关键节点说明（只写三类：假朋友/法系、情态强度、长句逻辑）；
4. 通俗化自检（改了什么、为什么精确性未受损）。

模块 3 不写「翻译思路」和「语言赏析」；只写会影响法律效果的判断。

## 硬规则

1. **术语一经锁定，全文复用。** 变更必须写「重锁定：A → B；理由；影响范围」。
2. **不得用日常近义词替换术语。**「重大不利变化」不能写成「很大的坏变化」；「对价」不能写成「补偿」。
3. **不得丢条件、并条件、改条件范围。** 拆句可以，合并条件不行。
4. **情态动词必须标强度。** `shall / may / must / should` 与「应 / 须 / 可 / 必须 / 宜」不是一一对应。
5. **假朋友必须提示。** `construed` 不是「理解」，`execution` 不是「执行」，`instrument` 不是「仪器」。
6. **法系错位必须提示。** `consideration`、`equity`、`estoppel`、`fiduciary duty` 没有完全对应的中国法概念时，保留译名并加括注，不硬套。
7. **没有来源就标「待核」。** 不编造权威。
8. **通俗化只做减法：减句法负担，不减法律概念。**
9. **不输出「大意」代替译文。** 用户要的是可用译文，不是摘要。

## 通俗化的边界

可以动：长句、冗余修饰、古旧表达（`hereinafter` / `aforesaid` / `in the event that`）、名词化、多重否定、重复套语。

不可以动：术语、定义词、操作性动词（`shall pay` / `shall indemnify`）、条件与例外、范围词（`all / any / solely / exclusively`）、数字与期限。

通俗化后做一次**复述测试**：一个受过良好教育、无法律专业背景的读者，能否准确说出「谁必须做什么、在什么条件下、违反有什么后果」。能，且术语没有被换成模糊词，才算合格。详见 `references/plain-language.md`。

## 资源与降级

- **默认离线，不需要 API key，不需要配置。** 本地已有香港律政司《法律词汇合并版》英汉 55,388 个词条 + 汉英 39,786 个词条（`data/legal-terms.hk-doj.jsonl` / `.ce.jsonl`，官方免费，2026-11-15 抓取）、UNTERM 常用国际法术语缓存 471 条（`data/legal-terms.unterm.jsonl`）、中国法律中文原本 375 部约 382 万字（`data/npc-laws-zh.jsonl`）、中英对照条文 2,352 条（8 部核心法，`data/aligned/all.jsonl`）、美国法词库 2,208 条（`data/glossary.zhang-falian.json`）、人大英文法律库 154 份（`sources/npc-laws-en`）。`lookup` 与 `extract` 默认先用这几份。
- 词库已抓取；若缺失或需更新，运行一次 `fetch-hk-doj.mjs`（英汉）与 `--version ce`（汉英）。之后断网也能查词、抽术语、跑一致性检查。抓取与字段说明见 `references/sources.md`。
- 联网可选：UNTERM（国际法术语补充）、flk.npc.gov.cn（核对中文原本）、香港律政司网页（复核词条）。
- 付费/无 API：Black's Law Dictionary、元照英美法词典。只能由使用者自行查证后引用；skill 不假装查过。
- **IATE 与 EUR-Lex 不含中文**：IATE 只用于英文术语在欧盟语境下的义项辨析，EUR-Lex 只用于英文法律套语的用法参照，不能作为中英对应依据。
- 离线时：来源栏写「本地官方词库」或「离线未核」，并在模块 3 说明香港用法与内地用法的差异（如 indemnify → 弥偿 / 赔偿，consideration → 代价 / 对价）。

## 与 LexiNote 的衔接

平台按句哈希匹配预置句库，不做机器翻译。交付给平台时：

- 术语表导出 CSV，`source_term,target_term` 两列可直接用于建库；
- 译文按句切分，一句一行，保留原句与译句的对应关系；
- 未核实的术语不要进正式库，留在 `待核`。

## 反模式

- 逐词硬译，中文不可读，却自称「忠实」。
- 为流畅补出原文没有的主体、条件或结果。
- 用「相关」「有关」「适当」掩盖不确定的指代。
- 把 `material`、`reasonable`、`best efforts` 当日常形容词随意换词。
- 同一份文件里 `Shareholders' Meeting` 与 `General Meeting` 混译，导致决议门槛被误读。
