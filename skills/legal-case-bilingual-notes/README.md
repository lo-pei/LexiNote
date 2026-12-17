# legal-case-bilingual-notes

判例英汉对照 DOCX 与通用法律翻译一体化 skill。整合了原先的 `legal-translation` 与 `legal-case-bilingual-notes`。

## 目录

```
legal-case-bilingual-notes/
  SKILL.md                     # 主 skill（先读这个）
  README.md
  VERSION                      # 当前版本与最后更新时间（脚本维护）
  VERSION_HISTORY.md           # 版本递增历史
  references/
    case-notes-spec.md         # DOCX 逐项参数与 XML
    requirements-matrix.md     # 用户要求 → 落点 → 状态
    final-review.md            # 当前样张审阅记录
    false-friends.md           # 通用法律翻译参考
    modality-and-structure.md
    plain-language.md
    sources.md
  assets/
    output-template.md         # 通用翻译四模块模板
    termbase.template.csv
  scripts/
    intake_source.py           # PDF/DOCX/TXT/MD/URL 提取全文
    version_check.py           # 核对 skill 最后更新时间，变化则自动递增版本号
    check_docx.py              # DOCX 结构审计
    export_pdf.ps1             # WPS 导出 PDF
    build_green_block.py       # 按段生成绿色词汇块
    split_paragraphs.py        # 超 250 词英文段均分拆分
    rebuild_long_appendix.py   # 选定 20 句后按 ¶ 顺序重建长难句附录
    unbold_repeats.py          # 重复术语去粗
    termbase.mjs               # 通用术语抽取/查询/一致性检查
    fetch-hk-doj.mjs
    fetch-unterm.mjs
    import-npc-zh.mjs
    align-npc-zh-en.mjs
    extract-pdf.py
  data/                        # 香港律政司词库、UNTERM、中国法律、对齐条文、美国法词库
  sources/                     # 人大英文法律库
  sample/
    North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx
```

## 安装

把整个 `legal-case-bilingual-notes` 文件夹放到项目的：

```
<project>/.trae/skills/legal-case-bilingual-notes/
```

或在 TRAE 的 skill 设置中导入本目录。

## 依赖

- Python 3.10+
  - `python-docx`
  - `pymupdf`（PDF 提取/目检）
  - `requests`、`beautifulsoup4`（仅 URL 提取需要）
- Node.js 18+（仅通用法律翻译的 `termbase.mjs` 需要）
- Windows + WPS Office（`export_pdf.ps1` 使用 `KWps.Application` COM）

安装 Python 依赖：

```bash
pip install python-docx pymupdf
```

## 版本与更新时间

每次使用前先运行：

```bash
python scripts/version_check.py
```

脚本读取 `VERSION`，比较 skill 源码文件（`SKILL.md`、`README.md`、`references/*.md`、`scripts/*`、`assets/**`）的最大修改时间：

- 时间未变：版本号不变，只更新 `last_checked_at`。
- 时间变化：patch 版本自动 +1，写入 `VERSION`，并向 `VERSION_HISTORY.md` 追加一行历史记录。

输出示例：

```text
skill version 1.0.1 | skill last update 2026-11-16 12:00:00 | checked 2026-11-16 12:05:00 | bumped 1.0.0 -> 1.0.1
```

## 快速使用

0. 先收源：PDF、DOCX、TXT、MD、HTML、URL，或直接粘贴文本。没有源时回复
   `无法翻译：请上传源文件（PDF/DOCX/TXT/MD）、提供网页 URL，或直接粘贴文本内容。`
   提取全文：

```bash
python scripts/intake_source.py 666.pdf --out source/case.txt
python scripts/intake_source.py https://example.com/case.html --out source/case.txt
```

1. 读 `SKILL.md`，按第 4 节流程执行。
2. 生成/修改 DOCX 后运行：

```bash
python scripts/check_docx.py "North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx"
```

3. 导出 PDF 目检：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/export_pdf.ps1 `
  -Docx "North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx" `
  -Pdf "North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.pdf"
```

4. 双文件命名：

```
# 原件/翻译资料（保留原格式）
判例_{案名}, {引注} 判决书（{法院}）.{ext}
翻译资料_{标题}（{类型}）.{ext}

# 翻译笔记
{案名}, {卷号} U.S. {起始页} ({年份}) 判决文书英汉对照翻译.docx
```

例：`判例_North Carolina v. Alford, 400 U.S. 25 (1970) 判决书（美国最高法院判决书）.pdf` 与 `North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx`。不再附加“（英汉对照·术语精简·词汇音标·修订版N）”。

## 样张

`sample/` 内含双文件示例：

- 原件：`判例_North Carolina v. Alford, 400 U.S. 25 (1970) 判决书（美国最高法院判决书）.txt`
- 译文：`North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx`

译文规格：

- 26 页、无空白页、14 条页底脚注；
- 蓝色术语块只收多词术语；
- 浅红语法块为完整难句；
- 浅绿词汇块按段就近放置，只写法律义；每段块顺序为绿→蓝→红。
- 绿块每条必须在本段英文中有对应词形，序号按段内首次出现位置排列；跨段的词移到首次出现段。
- 蓝块序号同样按术语在本段英文中首次出现的位置排列；重排时同步中英文上标。
- 注释密度：最低绿色 40%、蓝色 15%、红色 8%；目标 60%/25%/10%，后文不得空白。
- 法律义偏离日常义的词（不限于 enter）在绿块按“法律英语 + 判决语境 + 裁判思路”解释；同词多个法律用法逐段核对。
- 附录一/二/三连续，附录三 20 句先选最难、再按 ¶ 顺序排列。

## 通用法律翻译

`data/` 与 `sources/` 已包含：

- 香港律政司《法律词汇合并版》英汉/汉英；
- UNTERM 常用国际法术语缓存；
- 中国法律中文原本 375 部；
- 中英对照条文 2,352 条；
- 美国法词库 2,208 条；
- 人大英文法律库 154 份。

离线即可查词、抽术语、跑一致性检查。字段与抓取说明见 `references/sources.md`。

## 注意

- 本 skill 不替代律师意见；正式签署译本仍需律师复核。
- 付费词典（Black's、元照）不内置；查不到写“待核”，不要编造来源。
- 修改用户稿时先备份；WPS 占用文件时复制到临时路径再改，最后另存规范文件名。
