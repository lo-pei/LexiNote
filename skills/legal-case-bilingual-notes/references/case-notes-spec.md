# 判例双语笔记 DOCX 精确规格

本文件是 `SKILL.md` 第 3 节的展开版，供复现时逐项对照。所有尺寸来自当前样张 `sample/North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx`。

## 0. 开工闸门

- 必须收到源：PDF、DOCX、TXT、MD、HTML、http(s) URL，或直接粘贴的文本。
- 没有源时停止，回复：`无法翻译：请上传源文件（PDF/DOCX/TXT/MD）、提供网页 URL，或直接粘贴文本内容。`
- 提取全文：`python scripts/intake_source.py <源> --out source/{slug}.txt`；提取失败或正文为空时，不翻译。
- 识别案名、引注、法院、年份；不确定内容联网检索（CourtListener、Justia、Google Scholar、法院/机构官网），记录来源；查不到写“待核”。
- 产出双文件：原件规范命名 + 翻译笔记（见第 9 节）。

## 1. 页面与页眉页脚

- 纸张：A4，宽 21cm、高 29.7cm。
- 页边距：左 2.4cm；右、上、下 2.2cm。
- 页眉：`NORTH CAROLINA v. ALFORD · 400 U.S. 25 (1970)　|　英汉对照 · 刑诉术语详注`。
- 页脚：`— N —` 居中。
- 正文从封面后的第 2 页开始；封面单独一页。

## 2. 封面

| 顺序 | 内容 | 字号 | 字重/颜色 | 对齐 | 间距 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `U.S. REPORTS · VOLUME 400` | 9pt | 加粗 `#6B6B6B` | 居中 | 段前 52pt，段后 10pt |
| 2 | 英文案名 | 22pt | 加粗 `#1A1A1A` | 居中 | 段后 2pt |
| 3 | 中文案名 | 18pt | 加粗 `#1A1A1A` | 居中 | 段后 8pt |
| 4 | 引注 + 开庭期 | 10.5pt | `#555555` | 居中 | 段后 14pt |
| 5 | 空段 | — | — | — | — |
| 6 | `英汉对照 · 一段一译 · 刑事诉讼术语详注` | 12pt | 加粗 `#1F4E79` | 居中 | 段后 6pt |
| 7 | 源文本行 | 9pt | `#555555` | 居中 | 段后 2pt |
| 8 | 英文原文说明行 | 9pt | `#555555` | 居中 | 段后 0 |
| 9 | 日期 | 9pt | `#6B6B6B` | 居中 | 段前 180pt |
| 10 | 图例 | 见下 | 见下 | 居中 | 段前 225pt |

## 3. 图例

- 段落实例：
  - `w:pBdr`：top / bottom，`w:val="single"`，`w:color="D9D9D9"`，`w:sz="4"`，`w:space="6"`。
  - `w:shd`：`w:fill="FAFAFA"`。
  - `w:spacing`：`w:before="4500"`（225pt），`w:after="0"`，`w:line="240"`，`w:lineRule="auto"`。
  - `w:ind`：left/right 各 120 twips（6pt）。
  - `w:jc`：center。
- 第一行：
  - `图例`：8.5pt 加粗 `#404040`。
  - `　　`：8pt。
  - `■ 蓝色：术语`：方块 8.5pt `#1F4E79`，文字 8pt `#595959`。
  - `■ 浅红：语法／难句`：方块 `#C00000`。
  - `■ 浅绿：词汇`：方块 `#2E7D32`。
  - `■ 深红：[1] 脚注`：方块 `#8B1A1A`。
- 第二行：`术语、语法、词汇均在对应段落后以同色块解释；脚注为页底中文译文。`，7.5pt `#808080`。

## 4. 正文

### 4.1 英文段

- 字号 11pt，Times New Roman，颜色 `#555555`。
- 对齐 `w:jc="both"`；行距 `w:line="312"`、`lineRule="auto"`（1.3）；段前 120 twips（6pt）、段后 40 twips（2pt）。
- 段首：`¶  N　`，8pt 加粗 `#9A9A9A`；`¶` 与数字之间两个空格，数字后一个全角空格。
- 英文原文不加下划线；术语关键词只在首次解释处加粗；不逐段写“判决原文”引注；不保留 `[26]`–`[40]` 页码。
- 段中脚注数字：保留原脚注号（裸上标或纯文本），但中文译文用真实脚注。

### 4.2 中文段

- 字号 11pt，宋体，黑色。
- 对齐 `w:jc="both"`；首行缩进 440 twips（22pt）；行距 1.3；段前 0、段后 160 twips（8pt）。
- 术语首次解释处：加粗 + 蓝色上标 ①，8pt 加粗 `#1F4E79`。
- 重复术语：不再加粗、不再加上标。
- 中文段不重复 ¶ 号。

## 5. 三色块

块顺序：**绿→蓝→红**；同一段先绿块，再蓝块，再红块。

### 5.1 蓝色术语块

```xml
<w:pBdr>
  <w:left w:val="single" w:color="2E74B5" w:sz="18" w:space="6"/>
</w:pBdr>
<w:shd w:val="clear" w:fill="EAF1F8"/>
<w:spacing w:before="20" w:after="120" w:line="276" w:lineRule="auto"/>
<w:ind w:left="0" w:right="170"/>
<w:jc w:val="left"/>
```

- 标签（`① 死罪（capital offense）：`）：8.5pt 加粗 `#1F4E79`。
- 解释正文：8.5pt `#1F3864`。
- 每个序号另起一行；不写“术语讲解”标题；不写“参见本案……”。
- 只收两个及以上单词的术语；单字词归绿块。
- 同段多术语按英文中首次出现的位置编号；重排时同步英文段与中文段的上标。
- 标签词形与原文一致（capital crime / capital offense、amici curiae、effective assistance 等）。

### 5.2 浅红语法块

```xml
<w:pBdr>
  <w:left w:val="single" w:color="C00000" w:sz="18" w:space="6"/>
</w:pBdr>
<w:shd w:val="clear" w:fill="FBE9E7"/>
<w:spacing w:before="20" w:after="120" w:line="276" w:lineRule="auto"/>
<w:ind w:left="0" w:right="170"/>
<w:jc w:val="left"/>
```

- 文字 8.5pt `#7B1E1E`。
- `①难句：` + `“` + 完整英文句子 + `”` + 语法分析。
- 完整句子不截断、不用省略号；原文和引文都不加下划线。
- 不写术语释义；不出现“词义辨析”；不收判例引注片段。

### 5.3 浅绿词汇块

```xml
<w:pBdr>
  <w:left w:val="single" w:color="2E7D32" w:sz="18" w:space="6"/>
</w:pBdr>
<w:shd w:val="clear" w:fill="E8F5E9"/>
<w:spacing w:before="20" w:after="120" w:line="276" w:lineRule="auto"/>
<w:ind w:left="0" w:right="170"/>
<w:jc w:val="left"/>
```

- 标题 `词汇`：8.5pt 加粗 `#1B5E20`。
- 条目：8.5pt `#1B5E20`；`①` 加粗；每个条目用 `<w:br/>` 另起一行（不要用文本 `\n`）。
- 格式：`word /IPA/ 词性. 法律义；用法：原文搭配 + 地道译法；语境：该词在本句的程序功能或裁判作用。`
- 不写日常义；不写（¶N）出处；首次出现才列；同一词后文不重复。
- **每条必须在本段英文中有对应词形**（原形或屈折形式）；找不到就移到该词首次出现的段落。反例：counterproductive、arid 属 ¶25，不能挂在 ¶15。
- **每个出现段落都要有本段条目**：只要本段英文出现该词（含 entered、entering、entry 等形态），本段绿块就必须有一条以该词开头的语境条目；不能因前文已解释而跳过。enter 家族由 `check_docx.py` 逐段检查。
- **条目顺序 = 本段英文中首次出现的位置**，先出现先列；不得按字母、词性、难度或补写顺序排列。
- 蓝色术语标签与原文词形一致：capital crime / capital offense、amici curiae（复数）、effective assistance of counsel 等，不能只写另一个同义词或反义词。
- **法律义偏离日常义的词一律入绿块**（不限于 enter），并做“法律英语 + 判决语境 + 裁判思路”三层解释。
  - 触发：日常义代入句子读不通或别扭；程序性动词/名词；固定法律搭配；一词多义；拉丁语/制度名；裁判思路关键词。例：enter、file、hold、find、finding、provide for、represent、affirm、reverse、vacate、remand、waive、bar、commit、sentence、conviction、judgment、record、brief、offer、observe、conclude、indicated、damaging evidence、took the stand、in light of、habeas corpus、nolo contendere、amicus curiae、dictum、panel、duress。
  - 同一词在文中出现多个法律用法时：首次条目汇总主要搭配（如 enter a plea / entered under the statutes / would not have been entered / entry of judgment）；后文出现新的法律义或裁判思路关键用法时，在该段绿块加“语境条目”，不能只解释一处就算覆盖。
  - 名词形式（entry、conviction、judgment）在首次名词出现处单列，不与动词条目混写。
  - 只有日常义会造成误读时，用一句“注意：此处不是……”点明；不设“日常义”栏。
- 位置：该段中文之后、蓝块之前（绿→蓝→红）、下一段之前；不要锚到“下一个 ¶ 前最后一个非空段”。

### 5.4 注释密度

- 以带 ¶ 的英文正文段为分母；同一段多块只计一次。
- 最低：绿色词汇块 ≥40%，蓝色术语块 ≥15%，红色语法块 ≥8%。
- 目标：绿色 ≥60%，蓝色 ≥25%，红色 ≥10%。
- 后文不得空白；不得只在开头几段密集注释。

## 6. 脚注

- 真实 Word 脚注：`word/footnotes.xml`；正文 `w:footnoteReference w:id="N"`。
- 正文标记：`[` + `footnoteReference` + `]`；7.5pt 上标 `#8B1A1A`。
- 页底：`FootnoteText` 样式；9pt；段落 `w:spacing w:after="40" w:line="240"`；`w:ind w:firstLine="0"`；`w:jc="both"`。
- 首段：`[` + `w:footnoteRef` + `]` + 中文译文。
- 多段脚注：多个 `FootnoteText` 段落。
- 脚注 id 按现有文档；避免与 `settings.xml` 的 `w:footnote w:id="0"/"1"` 冲突。
- 本样张 14 条；PDF 逐页核对。

## 7. 附录

### 7.1 附录标题

- 15pt 加粗 `#1A1A1A`；段前 2pt、段后 8pt。
- `w:pBdr/w:bottom`：`w:val="single"`、`w:color="1F3864"`、`w:sz="10"`、`w:space="1"`。
- 附录一可加 `w:pageBreakBefore`；附录二、三按流排版。
- 编号连续；删除中间附录后重排。

### 7.2 附录一 刑事诉讼术语对照表

- 5 列：序号 / 英文术语 / 中文译名 / 释义 / 依据。
- 表头：底 `#1F3864`，7.5pt 加粗，浅色字。
- 71 行（含表头）。
- 不加“说明：……”行。

### 7.3 附录二 翻译节点说明与自检

- 五个小节：假朋友/法系差异、情态动词强度、长句逻辑、通俗化自检、待核事项。
- 通俗化自检为 4 列表格：位置 / 原文句法负担 / 调整 / 精确性未受损的理由。
- 不写“翻译思路”“语言赏析”。

### 7.4 附录三 长难句汇总（完整句）

- ≤20 句；先按难度选出最难 20 句，再按英文原文 ¶ 顺序排列。
- 10pt；左缩进 1.45cm、首行 −1.45cm；段后 4pt；行距 1.15；左对齐。
- `NN　` 加粗 `#1B5E20`；`¶N` 8.5pt `#808080`；制表符；完整句子 10pt `#1A1A1A`。
- 引言：`共 N 句，按英文原文段落顺序排列；序号后 ¶ 为英文原文段号。`

## 8. 分段

- 触发：英文段 >250 词。
- 按句界拆成两段，尽量均分；例：412 → 201 + 216。
- 中文译文对应拆分；顺序：E1、C1、E2、C2。
- 按拆分后的段落分开写：第一部分中文后放第一部分的绿/蓝/红块；第二部分中文后放第二部分的块；每部分内部绿→蓝→红。
- 续段英文不加 ¶ 号（当前样张）；中文续段不加标记。
- 逐字比对：E1+E2 等于原英文；C1+C2 等于原中文。

## 9. 双文件命名

```
# 原件/翻译资料（保留原格式）
判例_{案名}, {引注} 判决书（{法院}）.{ext}
翻译资料_{标题}（{类型}）.{ext}

# 翻译笔记
{案名}, {卷号} U.S. {起始页} ({年份}) 判决文书英汉对照翻译.docx
```

例：

```
判例_North Carolina v. Alford, 400 U.S. 25 (1970) 判决书（美国最高法院判决书）.pdf
North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx
```

原件保持上传格式；URL/纯文本另存为 `.txt`。不再附加（英汉对照·术语精简·词汇音标·修订版N）等括号说明。

## 10. 校验

```bash
python scripts/check_docx.py "North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx"
```

应输出：

- 页数 26 左右、无空白页；
- 14 条脚注；
- 0 下划线、0 `[G#]`；
- 附录一/二/三，附录三 20 句按 ¶ 非降序；
- 19 个绿色词汇块；
- 绿块无“日常义”、无 ¶ 出处；
- 蓝块无单字术语；
- 英文段无 >250 词；
- brief 绿块在意见声明之前；
- 原件与译文两个文件均已按第 9 节命名。
