# 内容模型 · notes-content.json（build_notes_docx.py 的输入）

`scripts/build_notes_docx.py content.json -o out.docx` 一键生成笔记 DOCX（实现 SKILL §3 全部机械规则）。
完整样例：`examples/alford-content.json`（Alford 案，与 `sample/` 实测生成 DOCX 同源）。

## 顶层字段

| 字段 | 必填 | 说明 |
| :--- | :--- | :--- |
| `meta.header_text` | 是 | 页眉（左对齐），如 `NORTH CAROLINA v. ALFORD · 400 U.S. 25 (1970)　|　英汉对照 · 刑诉术语详注` |
| `meta.cover` | 是 | 封面：`eyebrow`（卷号小字）、`title_en`、`title_zh`、`citation_line`、`tagline`（副标）、`source_line`、`note_line`、`date`（放在首页页脚、图例之上） |
| `meta.legend` | 是 | `title`（"图例"）、`items`（4 组 `[文字, 颜色]`）、`caption`（说明行）——整体渲染在**首页页脚**（固定首页底部） |
| `items` | 是 | 正文段落数组，**顺序即文档顺序**（见下） |
| `footnotes` | 否 | `{"1": "脚注中文…", ...}`，键为正文 `⟦Nn⟧` 中的数字 |
| `appendix1.terms` | 是 | 术语表行：`[[英文术语, 中文译名, 释义, 依据], ...]`（序号自动） |
| `appendix2` | 是 | `false_friends`、`modality`、`long_logic`、`plain_check`（4 列行数组）、`pending` 五个字符串数组 |
| `appendix3.long_sentences` | 是 | `[[序号"01", "¶1", 完整句], ...]`，≤20 条、按 ¶ 序 |

## items[] 元素

| 字段 | 说明 |
| :--- | :--- |
| `en` | 英文段原文。带 ¶ 编号的段落以 `¶  12　` 开头（全角空格）；**分部声明句**（`MR. JUSTICE …` 等）不带 ¶ 编号 → 自动识别为分部标题：段前分页 + 中英居中 |
| `zh` | 中文译文；支持行内标记：`**加粗**`、`⟦S3⟧`（蓝色上标③，指蓝块第 3 条）、`⟦N1⟧`（脚注占位，自动渲染为 `[n]` 上标并在页底生成真脚注）。拆分段英文用 `（续）` 不加标记 |
| `green` | 绿块词条数组（每条形如 `① word / IPA/ v. …`），整块一个段落、`<w:br/>` 换行、左对齐、固定行距 12 磅 |
| `blue` | 蓝块术语数组（`① 中文名（English term）：释义`）。**编号顺序 = 圈码编号**；建成器自动据英文词形重排英文段圈码、加粗对应英文术语；无对应条目的圈码删除 |
| `red` | 红块难句数组（`①难句：“…” 语法：…`） |
| `para` / `part` | 仅**拆分段**使用：`para`=段号字符串（如 `"14"`），`part`=1/2/3…（生成 `¶  14（1）`、`¶  14（2）` 小号子序号；`en` 仍为该部分原文文字，不加字） |

## 生成器固定实现（无需在 JSON 里写）

封面版式、首页页脚（日期＋图例）、页眉左对齐、页脚 `— N / M —`、正文/段落间距（英文 10/4pt、中文段后 10pt、三色块 4/8pt）、
三色块视觉（底色/边框/字号/颜色）、分部标题段前分页与双居中、英文圈码重排与术语加粗、
脚注注入（`word/footnotes.xml` + `w:footnoteReference`）、三份附录版式与附录一列对齐。

## 自检

生成后必须：`python scripts/check_docx.py out.docx` 全项 PASS；并转 PDF 做 SKILL §六「生成后自检」的页面项（空白页、分部标题、附录二单页等）。