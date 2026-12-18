---
name: sentence-structure-diagram
version: 1.8.0
description: 把任意长度的英文长难句（尤其法律、判例、合同文本）拆成教科书式的「语法结构拆分图」，并导出高分辨率 PNG、矢量单页 PDF 或可无限缩放的 SVG。输出为纯黑白线稿：原句总览 + 逐层拆解，每个成分用下划线标出并在其下挂小圆角标签（主语/谓语/宾语/宾补/定语/状语/同位语/从属连词），从句用编号与缩进竖线表示从属层级，不含译文、配色和逻辑链。触发词：语法结构拆分、句子结构图、长难句拆分图、成分划分、句子成分分析图、把这句话拆开讲、structure diagram of a sentence、图不清楚/像素不够/要矢量图。适用场景：英语精读教学、法律英语长句讲解、备课讲义、把一段判决书引文讲清楚。默认 3 倍图（1240 CSS px × 3 = 3720 px 宽，A4 横向约 318 DPI）；`--format pdf`/`svg` 出矢量件，清晰度无上限。**用户抱怨像素不够时一律给 SVG 或 PDF，不要靠调大 `--scale`。** 交付前必须问用户两件事：①导出格式（png / svg / pdf，**默认推荐 svg**）②导出方式（分别多个文件 / 合并成一份 / 两者都要，**多句时默认推荐合并**）。
agent_created: true
---

# 句子结构拆分图 · sentence-structure-diagram

把一句话拆成**只讲结构**的图：谁修饰谁、每层是什么成分。产出固定为黑白线稿，
不含译文、不含配色、不含因果链——这是与「信息图海报」的根本区别，不要往回加。

> **交付前必问两件事**（顺序固定，不可合并成一问、不可跳过）：
>
> 1. **要什么格式？** PNG / SVG / PDF —— **默认推荐 SVG**（矢量、可二次编辑、放大不糊）。
> 2. **怎么导出？** 分别导出为多个文件 / 合并成一份 / 两者都要 ——
>    **多句时默认推荐「合并成一份」**，单句时只有「分别导出」可选。
>
> 两问都要把**选项与默认推荐值讲明白**，用户直接回车即取默认。
> 命令行用 `--ask` 打印这两问的完整确认卡（交互终端里会真的读入回答）。
> 不要默认只给 PNG、也不要自己替用户决定要不要合集。

## 一、适用范围

### 何时用

- 用户给出一句成分复杂的英文（法律判决、合同条款、学术长句），要求"拆开讲""分析结构""画个结构图"
- 英语精读、法律英语、考研长难句备课
- 已有译文或逻辑图，但仍需要一张**语法层面**的分解图

不适用：需要中英对照、需要色彩分区、需要论证链条 → 那属于信息图，不走本 skill。

## 二、输入材料要求

- 输入是**英文长句文本**：单句一份，或一次多句；句子须逐字可用（脚本按 `text` 原样排印，含标点）。
- 单句输入：一份符合内容模型的 JSON（字段全表与切分约定见 `references/content-model.md`，最小骨架见 §三步工作流第 2 步）。
- 批量输入（两种，见「批量模式」的两种输入）：
  **A. 一个批次文件**（推荐，`items` 数组顺序即出图顺序）：

  ```json
  {
    "name": "long-sentences-demo",
    "items": [ { 完整 doc 1 }, { 完整 doc 2 }, { 完整 doc 3 } ]
  }
  ```

  **B. 一个目录，一文件一句**：按文件名**自然序**读取（`1.json` < `2.json` < `10.json`，
  不是字典序 `1 < 10 < 2`）。

- 每个片段必须能在原文中被一条下划线连续覆盖；断行只断在成分边界（见 `references/content-model.md` 四条硬规矩）。

## 三、标准执行步骤

### 三步工作流

#### 第 1 步：断句分层（唯一的智力活）

按下面的顺序读句子，得到"一层一条 line"的骨架：

1. **找连词定层数**：`which / that / who / because / although / if / when` 等，出现一个就下沉一层。
   层数 = 从句数 + 1（主句）。
2. **剥出主干**：删掉全部从句与状语，剩下的主谓宾就是第 1 层。
3. **逐层回到原文**：每层标出该层的「主语—谓语—宾语—宾补—定语—状语」。
   遇到以下结构单独切一段：
   - 介词短语（`of ...` / `for ...` / `by ...` / `in ...`）→ 后置定语或状语
   - 非谓语（`to do` / `doing` / `done`）→ 宾补、定语或状语
   - 同位语、插入语、判例引证（`390 U.S. 570 (1968)`）
4. **标注从属关系**：每个从句写明它修饰**哪个词**（这是全图最有价值的信息）。

#### 第 2 步：写成 JSON

照 `examples/example-01.json` 改写。最小骨架：

```json
{
  "header": {"title": "长难句结构拆分", "subtitle": "· 主句 + 三层从句"},
  "overview": "<span class=\"mk\">1</span>...原句，从句首用 mk 标号...",
  "tree": [
    {"label": "句首状语", "note": "介词短语，修饰整个主句",
     "lines": [[{"text": "In reaching its conclusion,", "label": "时间状语"}]]},
    {"no": "1", "label": "主句", "note": "全句骨架：主语·谓语·宾语",
     "lines": [[{"text": "the Court of Appeals", "label": "主语"},
                {"text": "relied heavily on", "label": "谓语"}]],
     "children": [ {"no": "2", "label": "定语从句", "note": "修饰 Jackson", "lines": [[...]]} ]}
  ],
  "notes": [{"k": "读　法", "v": "..."}]
}
```

字段全表与切分约定见 `references/content-model.md`。

#### 第 3 步：出图并验收

```bash
python scripts/make_diagram.py content.json -o out.png --scale 3
```

脚本会先量页面高度再按该高度截图，最后打印画布尺寸、输出像素、等效 DPI 与文件体积。
**每次出图后必须看一眼**，重点查五件事：

1. 有没有英文行被折成两行（折行＝该行太长，拆成两条 `lines` 或删掉一个标签）
2. 标签之间是否重叠（正常情况脚本会自动错层；仍重叠见 FAQ）
3. 标签是否压住左侧层级竖线（给段落加 `"lft": true`）
4. 最后一个标签离页脚是否太近（调 `assets/style.css` 的 `.ln{padding-bottom}`）
5. 树最右端到右框线是否还空着一大片（加 `--fit-width`，见下节）

验收通过后先**统一底板**（见「统一底板」一节，交付前必做），再做**交付前两问**（格式 / 导出方式），见「导出格式与导出方式」一节。

### 批量模式（一次交付多句）

用户一次给出多句时**不要循环调用单句命令**，直接用批量模式：命名、序号、清单由脚本统一处理，
人不会记错顺序。

#### 命令

```bash
# 批次文件
python scripts/make_diagram.py --batch batch.json --outdir out/ --prefix 长难句

# 目录（一文件一句）
python scripts/make_diagram.py --dir content/ --outdir out/ --prefix 长难句

# 接着上一批继续编号
python scripts/make_diagram.py --dir content/ --outdir out/ --prefix 长难句 --start 5
```

#### 失败处理

单句失败不中断整批：该行状态写「失败：原因」，其余照常按序号产出，进程退出码为 1。
补跑时用 `--start` 接续，或用同名前缀重跑（同名文件会被覆盖，序号保持不变）。

## 四、工具或资源调用机制

### 目录

```
sentence-structure-diagram/
├── SKILL.md                     本文件：工作流、批量、约定
├── CHANGELOG.md                 人类可读版本历史（遵循《版本记录规范》）
├── VERSION.json                 机器状态：版本 / 文件签名 / history
├── requirements.txt
├── assets/
│   ├── style.css                版面样式（改版只改这里）
│   └── autolayout.js            标签自动错层、越界修正、量高
├── scripts/
│   ├── make_diagram.py          JSON → HTML → PNG / PDF / 多页合集；单句与批量同一个入口
│   └── normalize_canvas.py      统一底板（A4 横向/纵向）：PDF 重建 + PNG/SVG 重导出
├── references/
│   ├── content-model.md         JSON 字段全表、断句规范、批次格式
│   └── layout-rules.md          版面参数、自动排布算法、五个坑
└── examples/
    ├── example-01.json          单句示例（四层嵌套）
    ├── example-01.png           对应产出（3720×3015，0.61 MB）
    ├── batch-demo.json          批量示例：3 句，层级 4→3→2
    ├── alford-batch/
    │   ├── batch.json           **最终成品示例**：Alford 判例 3 句批次（2026-12-17 实测）
    │   └── out/                 对应产出（PNG/SVG/PDF + 带书签合集 + manifest/index）
    └── batch-out/               批量产出
        ├── sentence-01.png      3720×3015
        ├── sentence-02.png      3720×1992
        ├── sentence-03.png      3720×1500
        ├── manifest.csv         序号 / 文件 / 尺寸 / 状态 / 句子
        └── index.md             同上，表格版
```

**成品示例**：`examples/alford-batch/` 为最终成品示例（North Carolina v. Alford 的 ¶1/¶24/¶31 三句，
含逐字引证层的处理范式）；作者后续修订版如替换，以该目录最新文件为准。

### 命令速查

```bash
# 交付前两问：打印选项与默认推荐（TTY 下真的读入回答）
python scripts/make_diagram.py --batch batch.json --outdir out/ --ask

# 版本：查看／只记录不递增／强制升位
python scripts/make_diagram.py --show-version
python scripts/make_diagram.py --batch batch.json --outdir out/ --version-bump none
python scripts/make_diagram.py --batch batch.json --outdir out/ --version-bump major

# 标准出图（3 倍）
python scripts/make_diagram.py content.json -o out.png

# 批量出图（顺序即数组顺序）
python scripts/make_diagram.py --batch batch.json --outdir out/ --prefix 长难句

# 矢量 PDF（扩展名自动识别格式）
python scripts/make_diagram.py content.json -o out.pdf
python scripts/make_diagram.py --batch batch.json --outdir out/ --prefix 长难句 --format pdf

# 矢量 SVG（交付默认推荐；只留 SVG，中间 PDF 自动清掉）
python scripts/make_diagram.py content.json -o out.svg
python scripts/make_diagram.py --batch batch.json --outdir out/ --prefix 长难句 --format svg --deliver files

# 合集：只要一份（单张清掉）／单张与合集都要
python scripts/make_diagram.py --batch batch.json --outdir out/ --format svg --deliver merged --merge
python scripts/make_diagram.py --batch batch.json --outdir out/ --format pdf --deliver both --merge

# 统一底板（交付前必做，A4 横向）；随后重建合集（各页同为 A4）
python scripts/normalize_canvas.py out/
python scripts/make_diagram.py --merge-only out/ --prefix 长难句

# 已有单页 PDF，只补一份合集（不重新渲染）
python scripts/make_diagram.py --merge-only out/ --prefix 长难句
python scripts/make_diagram.py --merge-only out/ --merge-out 全部-合集.pdf

# 两种格式都要
python scripts/make_diagram.py content.json -o out.png --format both

# 右侧空白太大 → 画布按内容收窄、树适度放大（逐句自适应）
python scripts/make_diagram.py content.json -o out.png --fit-width
python scripts/make_diagram.py --dir content/ --outdir out/ --prefix 长难句 --format all --fit-width

# 收窄后左右余量（默认 12 px）
python scripts/make_diagram.py content.json -o out.png --fit-width --fit-pad 20

# 4 倍，用于印刷或大幅面投屏
python scripts/make_diagram.py content.json -o out.png --scale 4

# 2 倍，用于即时通讯里发图（体积更小）
python scripts/make_diagram.py content.json -o out.png --scale 2

# 只出 HTML，不改图
python scripts/make_diagram.py content.json --print-html > preview.html

# 排错：保留 HTML 并给标签盒描红
python scripts/make_diagram.py content.json -o out.png --html debug.html --debug
```

### 环境依赖

- Python 3.9+（只用标准库）
- 本机 Chrome / Edge / Chromium 任一（脚本自动探测，也可用 `CHROME_PATH` 指定）
- 可选：Pillow（PNG 无损重压，减小体积；PDF 不依赖它）
- 可选：PyMuPDF（**`--merge` / `--merge-only` 合成多页合集、以及 `normalize_canvas.py` 统一底板时需要**；纯 PNG 与单页 PDF 不依赖）
- 字体：Windows 用「微软雅黑 + Georgia」，macOS 用「PingFang SC + Georgia」，CSS 已同时声明

### 版本核对与追溯（每次运行自动执行）

脚本**每次运行都会读一遍 skill 的文件状态并记进 `VERSION.json`**，不需要人触发：
取值是 skill 内容文件的最后修改时间（`YYYY-MM-DD HH:MM:SS`，精确到秒），
并给每个文件记一份 sha256 前缀——只靠时间戳会把 `touch`、恢复备份这类无实质变化误判成改版，
加哈希才能区分「真的改了内容」和「只是时间戳被碰了一下」。

**一旦检测到内容或文件集变化，自动递增版本号并同步三处**：`VERSION.json` 的 `version`、
`SKILL.md` frontmatter 的 `version:`、以及产出 `index.md` 的页首标注。递增规则：

| 改动类型 | 递增位 | 例子 |
| --- | --- | --- |
| 改 `SKILL.md` 或 `references/` 下任何文件 | **minor**（次版本） | 改说明书、改版式规范 |
| 新增或删除文件 | **minor** | 加一个参考文档、删掉废弃脚本 |
| 只改 `scripts/`、`assets/` 等实现文件 | **patch**（修订号） | 修 bug、调参数 |
| skill 的 `name` 改了 | **major**（主版本） | 换名属破坏性变更 |

`--version-bump` 可覆盖自动判断：`none` 只记录基线不递增（批量小改时用）、
`patch`/`minor`/`major` 强制升到指定位。`--no-version-check` 本次完全不读不写（排错用）。

**运行输出**第一行固定是版本行，据此可判断本次跑的是哪一版：

```
版本 v1.0.0 · skill 最后更新 2026-11-16 12:20:35
      首次建立版本基线（记录 9 个文件），后续改动自动递增
版本 v1.0.1 · skill 最后更新 2026-11-16 12:20:09
      检测到变更 → v1.0.1（patch：仅改动实现文件：scripts/make_diagram.py）
版本 v1.0.1 · skill 最后更新 2026-11-16 12:20:19（内容未变更）
```

查历史：`python scripts/make_diagram.py --show-version` 打印当前版本、最后更新时间、
上次核对时间与最近 5 条记录（含每次改了哪些文件、为什么升这一位）。
完整历史保留在 `VERSION.json` 的 `history` 数组里，最多 60 条。**人类可读的版本历史见 `CHANGELOG.md`**（`## vX.Y.Z — YYYY-MM-DD`，条目按「改了什么——为什么」书写，遵循套件《版本记录规范》`skill-package/版本记录规范.md`）；每次自动递增后，在同一次操作中把同一条摘要补进 `CHANGELOG.md` 对应版本节。

## 五、输出格式规范

### 产出规格

| 项 | 默认值 | 说明 |
| --- | --- | --- |
| 画布 | 1240 CSS px 宽 | 改宽度必须同步改 `assets/style.css` 的 `body{width}` 与脚本里的 `CANVAS_W`；加 `--fit-width` 后按内容逐句收窄（780–1240 px） |
| 倍率 | `--scale 3` | 输出 3720 px 宽；A4 横向打印 ≈ 318 DPI（超过 300 DPI 印刷线） |
| 正文字号 | 20px Georgia | 3 倍图下等效 60px，笔画为矢量渲染 |
| 体积 | PNG 约 0.6 MB / PDF 约 0.13 MB | `--scale 2` 约 0.4 MB，`--scale 4` 约 0.9 MB |
| 高度 | 按内容自适应 | 单句与批量都逐图量高，不留底部白边 |
| PDF 页面 | 328 mm × 自适应高度，单页 | 页面尺寸精确等于内容，页边距 0，文字与线条为矢量 |

清晰度靠三件事共同保证，不要只调其中一个：**整数倍率**（3x，非整数会产生半像素模糊）、
**`--disable-lcd-text`**（灰度抗锯齿，避免彩边）、**`--font-render-hinting=none`**（高倍图关字形微调，轮廓更干净）。
PDF 走矢量路径，不受倍率限制，上述参数同样生效。

### 统一底板（A4，交付前必做）

多张图的底板尺寸必须一致，才能在讲义/文档中整齐排版。渲染完成后统一底板：

```bash
python scripts/normalize_canvas.py out/              # 默认 A4 横向 297×210mm、边距 8mm、PNG 300DPI
python scripts/normalize_canvas.py out/ --size a4p   # 需要 A4 纵向时
```

- 每个单页 PDF 重建为**固定底板**：原内容等比缩放后**居中**放置，四周留 `--margin`（默认 8mm）；
- PNG（默认 300DPI）与 SVG（文字转轮廓）由统一底板**重新导出**，三者版式一致；
- **合集必须在统一底板之后生成**：`python scripts/make_diagram.py --merge-only out/ --prefix <前缀>`——各页同为 A4，合集版面统一；
- **幂等**：对已是目标底板的 PDF 重复运行不会二次缩放（仅重导出 PNG/SVG）；
- **清单同步**：目录中有 `manifest.csv` 时自动更新其「尺寸/倍率」列并重写 `index.md`（倍率写「A4统一底板」）；
- 默认交付一律使用统一底板（A4 横向）；尺寸在页脚说明里写成「A4 横向 · 统一底板」。

### 右侧大片空白：`--fit-width`（用户嫌「右边空」时用）

默认画布固定 1240 px，而树的每行是**硬断的片段序列**，宽度由内容决定、不随画布变。
短句因此右侧空一大块，偏偏页眉框线、章节分隔线、页脚线都是通栏——只有树不过线，
视觉上就像排版失误。实测 20 句法学长难句，树只占画布 49%–81%，平均右侧空白 35%，最窄一句 50%。

```bash
# 单句
python scripts/make_diagram.py content.json -o out.png --fit-width

# 批量（推荐）
python scripts/make_diagram.py --dir content/ --outdir out/ --prefix 长难句 --format all --merge --fit-width
```

原理是**画布随内容收窄 + 树适度放大**双管齐下，解一次闭式方程即可，不反复试探：

```
z = min(FIT_MAX_ZOOM, (CANVAS_W − pad_x − pad) / tw0)     # 树能放大的上限
W = max(tw0·z, hw + 2·pad_x) + pad_x + pad                # 画布只需这么宽
```

- `tw0` 是全宽下树的右边界，`hw` 是页眉「标题块 + 右侧案名」并排所需宽度。
  注意 `.hd` 是 `space-between`，**页眉常常才是真正的下限**——第 19、20 句树能放大到 1.3，
  但页眉要 860 px，画布就不能再窄。
- 画布下限 `FIT_MIN_W=780`，放大上限 `FIT_MAX_ZOOM=1.30`（再大与总览 14 px 字号失衡）。
- **批量时 zoom 取全批最小值**，画布仍逐句自适应。否则同批字号忽大忽小，讲义里看着散。
- 输出会打印实测值，例如 `画布 934–1240 px（逐句自适应）· 树统一放大 ×1.20`。

效果：同批 20 句填充率由 61.8% 升到 87.8%（+26 pp），剩余空白全部落在页眉宽度这一硬约束上。

三个坑：

1. **不要只拉长横线**。横线跟着画布走，但树不跟，只会让版面更空。
2. **`.tree{zoom:N}` 会挤扁节点标签名**（`.tab` 是 flex，`<em>` 说明占位更多），
   所以 `.tab b` 必须 `flex:none;white-space:nowrap`。这条已写进 `assets/style.css`。
3. **越界修正要除以 zoom**。`getBoundingClientRect()` 给的是放大后的屏幕坐标，
   而 `margin-left` 是子树内 CSS px；`autolayout.js` 里 `shift = shift / z` 少这一步，
   标签会被推远 N 倍。放大倍数从 `:root{--tree-zoom}` 传给 JS（`treeZoom()`）。

### 导出格式与导出方式（交付前必问两件事）

出图完成后，先问清楚这两件事再执行。**两问的顺序固定，都要把选项与默认推荐写出来。**

#### 问 1／需要导出什么格式？

| 选项 | 参数 | 适用场景 | |
| --- | --- | --- | --- |
| **SVG** | `--format svg` | 网页嵌入、无损放大、交给别人二次编辑；文字已转轮廓，换机器打开也不跑版 | **默认推荐** |
| PDF | `--format pdf` | 打印、归档、放进讲义；矢量单页，A4 横向 328 mm | |
| PNG | `--format png` | 微信 / Word / PPT 直接贴图；3 倍位图 3720 px 宽，约 318 DPI | |
| PNG + PDF | `--format both` | 既要贴图又要打印件 | |
| 三种都要 | `--format all` | 不确定用途，一次备齐 | |

**为什么默认推荐 SVG**：矢量件放大到任意倍率都不糊，文字转轮廓后不依赖对方机器装了什么字体；
体积还比 PNG 小一半。用户说「像素不够」时，正确答案也是 SVG 或 PDF，不是把 `--scale` 调大。

#### 问 2／导出方式是哪种？

| 选项 | 参数 | 结果 | |
| --- | --- | --- | --- |
| 分别导出为多个文件 | `--deliver files` | 每句一套独立文件，按序号命名（`前缀-01.svg` …） | 单句唯一可选 |
| 合并成一份导出 | `--deliver merged` + `--merge` | 一份多页 PDF 合集，每句一页、带书签；单张 PDF 合成后清掉 | **多句默认推荐** |
| 两者都要 | `--deliver both` + `--merge` | 单张文件全留，另加一份可直接翻阅的合集 | |

**为什么多句默认推荐合并**：一次交 20 句分散在 20 个文件里，用户得自己拼；一份带书签的
合集可以直接翻、直接打印、直接发出去。仍需要单张取用时选「两者都要」。

注意：**合集只能是 PDF**。若用户选了 SVG 又要合并，SVG 仍逐句输出，合集那一份是矢量 PDF，
脚本会自动提示这一点。

#### 让脚本把这两问问出来

```bash
# 打印两问的完整确认卡（交互终端里会真的读入回答并直接生效）
python scripts/make_diagram.py --batch batch.json --outdir out/ --ask

# 非交互环境（脚本、CI）只打印卡片后退出，不猜用户的选择；
# 把答案写成参数重跑即可：
python scripts/make_diagram.py --batch batch.json --outdir out/ \
  --format svg --deliver merged --merge --fit-width
```

- `--ask` 在 TTY 下逐项提问，回车取默认（格式 `svg`、方式 `merged`）。
- 非 TTY 时**不自行继续渲染**，只输出选项卡与重跑命令，避免静默出一套用户没点名的文件。
- `--deliver merged` 会在合成合集后删掉单张 PDF；`--deliver both` 全部保留。
- 老用法 `--merge` 仍然有效：等价于 `--deliver both`（单张 + 合集都留）。

```bash
# 单句：扩展名即可决定格式，不必写 --format
python scripts/make_diagram.py content.json -o out.svg          # 只留 SVG，中间 PDF 自动清掉
python scripts/make_diagram.py content.json -o out.pdf
python scripts/make_diagram.py content.json -o out.png --format all
```

#### SVG 方案：以矢量 PDF 为源转出（`--format svg` / `all`）

**用户说「PNG 像素不够」时，正确回答是 SVG 或 PDF，而不是把 `--scale` 调到 4、5。**
放大倍率只是提高位图上限，文件体积按平方增长，屏幕放大到一定倍数照样出锯齿；
PDF/SVG 是矢量的，清晰度没有上限。

实现方式（脚本已封装，`pdf_to_svg()`）：先走 `render_pdf_one()` 印出矢量 PDF，
再用 PyMuPDF 的 `page.get_svg_image()` 换一层容器。**不重新排版、不重新截图**，
所以 SVG 与 PDF 逐像素等价，也绝不会出现「两种格式版式对不上」的问题。

- 默认 `text_as_path=True`，**文字转成轮廓路径**：任何机器打开都一样，不依赖字体。
  体积约 370–600 KB/张（同一张 PNG 是 0.98–1.58 MB）。
- 加 `--svg-text` 则保留 `<text>` 元素：体积降到几十 KB，但打开者机器上若没有
  微软雅黑 / Georgia，会回退成别字体导致宽度溢出、标签错位。**只在确定对方有字体时用。**
- 根标签的 `width/height` 写成 **mm**（与 PDF 物理尺寸一致），`viewBox` 仍是 pt 坐标，
  于是浏览器、Illustrator、Inkscape 打开都是原尺寸，且任意缩放都重新光栅化。
- 生成后自检：`<image>` 元素数必须为 **0**。出现 `<image>` 说明混进了位图，等于白转。

#### PDF 方案：Chrome `--print-to-pdf`（矢量单页）

**为什么不是"PNG 再拼成 PDF"**：那样只是把位图塞进 PDF 壳，放大到 400% 就出锯齿，
清晰度上限仍是 3 倍图。本 skill 走的是**直接打印同一份 HTML**，文字保留为嵌入字体、
下划线与引线保留为矢量路径，任意放大都不发虚——这是清晰度的实际上限。

流程（脚本已封装，`render_pdf_one()`）：

1. 先按 PNG 的老办法量出内容高度（`data-h`）；
2. 把 `@page{size:1240px Npx; margin:0}` 注入 HTML，页面尺寸**精确等于内容**；
3. `--print-to-pdf` 打印，加 `--no-pdf-header-footer` 去掉日期/URL/页码；
4. 读回 PDF 的 `MediaBox` 与页数做自检，>1 页会告警。

几个必须守住的点：

- **不能清 `body` 的 padding**。`@page{margin:0}` 只去掉浏览器页边距；若顺手把
  `body{padding}` 也清零，内容会上移左移、高度变矮、页底留白——这是最容易踩的坑。
- **必须保留标签白底**（`print-color-adjust: exact` + `.s .l{background:#fff}`）。
  否则标签变透明，下划线与引线会直接穿过标签文字。
- 页高比内容多 1 CSS px（`PAGE_EPS`），纯为吸收 0.xx px 的舍入溢出，避免莫名多一页。
- PDF 与同参数 PNG **版式完全一致**（同一份 HTML、同一个量高结果），只是不做位图化。
  实测同句灰度差 >40 的像素仅约 3.5%，全部来自抗锯齿。

PDF 交付时说明：宽 328 mm、高度随句长自适应、单页、矢量（等效 326 DPI 且无倍率上限）。

#### 合成一份多页 PDF（问 2 选了「合并」或「两者都要」时）

批量出图时，除了 N 份单页 PDF，通常还要一份**装订好的合集**，否则用户得自己拼接。

```bash
# 只要一份合集（单张 PDF 合成后清掉）—— 对应问 2 的默认推荐
python scripts/make_diagram.py --batch batch.json --outdir out/ --prefix 长难句 \
  --format svg --deliver merged --merge

# 单张 + 合集都要
python scripts/make_diagram.py --batch batch.json --outdir out/ --prefix 长难句 \
  --format pdf --deliver both --merge

# 已有单页 PDF，只补一份合集（不重新渲染，秒出）
python scripts/make_diagram.py --merge-only out/ --prefix 长难句

# 指定合集路径
python scripts/make_diagram.py --merge-only out/ --merge-out 长难句-20句合集.pdf
```

- 默认文件名 `<前缀>-合集.pdf`，落在同一输出目录；`--merge-only` 会自动跳过已有的「-合集」文件，不会自我叠加。
- `--deliver merged` 合成后删掉单张 PDF，只留合集；`--deliver both` 全部保留。
  清单与 `index.md` 会同步反映实际留下的文件，不会指向已删除的单页。
- `--merge` 只在有 PDF 时生效；若 `--format png` 又要求合并，会明确报错提示改用 `pdf`/`svg`。
- 合并后 `index.md` 末尾会多一段「合集」说明，便于讲义引用。

**合并的技术要点**：绝不能把 PDF 字节直接串接——各文件的内部对象编号、xref 偏移、
字体资源都彼此独立，串接后轻则打不开、重则文字错乱。本 skill 用 PyMuPDF 的
`insert_pdf()` 逐份插入，由它统一重编号；每页**保留自己的 MediaBox**，
所以各页高度可以不同（长句页高、短句页矮），不会被统一拉伸成同一尺寸。
每句写一条一级书签（`长难句-01-lynch` 这类），20 页的合集可直接在侧栏跳转。

PyMuPDF 只是合并时才需要；纯 PNG / 单页 PDF 仍不依赖任何第三方库。

### 批量命名规则（固定，不可自定义顺序）

```
{前缀}-{序号}.png        例：长难句-01.png、长难句-02.png、长难句-03.png
{前缀}-{序号}.pdf        --format pdf / both 时同名前缀，只换扩展名
{前缀}-{序号}.svg        --format svg / all 时同名前缀，只换扩展名
```

- **三种格式的主干名完全一致**，只换扩展名，因此 `01.png / 01.pdf / 01.svg` 一眼可配，
  不会出现「PNG 是第 1 句、PDF 是第 2 句」这类错配。
- **序号从 `--start` 起连续递增**，位宽自动：≤99 句用两位（01…99），≥100 句用三位。
- **前缀默认取批次名**（`--batch` 的 `name`，或 `--dir` 的目录名），可用 `--prefix` 覆盖。
- 单条需要可读性时给它一个 `"slug"`，该张变成 `前缀-02-eighth-amendment.png`；
  **序号始终在前**，所以加不加 slug 都不影响排序。
- 文件名里的非法字符（`<>:"/\|?*`）自动剔除，空格转成 `-`。

### 清单：顺序的可核对凭证

每批都会写两份：

- `manifest.csv`（UTF-8 带 BOM，Excel 直接打开不乱码）：序号 / 文件名 / 尺寸 / 倍率 / 体积 / 状态 / 句子
  （`--format both` 时「文件名」列写 `xxx.png + xxx.pdf`，「尺寸」列写 `3720×3477 / 328×307mm/1页`）
- `index.md`：同一份内容的表格版，便于贴进讲义

交付时把清单一起给用户，**顺序对不对一眼可查**，不依赖记忆。

## 六、质量复核清单

**每张图出炉后五查**（即三步工作流第 3 步的验收项）：

1. [ ] 有没有英文行被折成两行（折行＝该行太长，拆成两条 `lines` 或删掉一个标签）
2. [ ] 标签之间是否重叠（正常情况脚本会自动错层；仍重叠见 FAQ）
3. [ ] 标签是否压住左侧层级竖线（给段落加 `"lft": true`）
4. [ ] 最后一个标签离页脚是否太近（调 `assets/style.css` 的 `.ln{padding-bottom}`）
5. [ ] 树最右端到右框线是否还空着一大片（加 `--fit-width`）

**批量验收**：

1. [ ] 目录里文件数与句子数相等，序号从 `01` 连续到 `0N`，无缺号
2. [ ] 打开 `manifest.csv`，逐行核对「句子」列与文件序号是否对应
3. [ ] 抽查首、中、末三张，确认内容完整、底部无白边、无折行

**交付前**：两问（格式/导出方式）已问且答案落地，不得静默替用户选择。

### 生成后自检（交付前必须执行，未通过不得交付）

每次渲染/导出后，按下列顺序自检；**任一项不过 → 修复 → 重新渲染 → 重新自检，直至全部通过**。

1. **出图五查**（见上）：无折行、无标签重叠、未压竖线、末标签不贴页脚、右侧无大片空白。
2. **统一底板**：`normalize_canvas.py` 之后所有单页 PDF 尺寸一致（如 297×210mm）、PNG 尺寸一致（如 3508×2481）；`--size` 与用户要求一致。
3. **矢量自检**：SVG 中 `<image>` 元素数 = 0；每份单页 PDF 页数 = 1、文字可选。
4. **合集一致**：合集页数 = 句子数；每句一条书签；各页同为统一底板；`manifest.csv` / `index.md` 的文件、序号、句子一一对应。
5. **命名与序号**：序号从 01 连续、前缀一致、无缺号；有失败项已列出并修复。
6. **抽检回读**：首、中、末各抽 1 张目检（核对原句总览圈码与拆解层一一对应）。
7. **自检记录**：交付说明写明"生成后自检通过"及关键计数（页数/尺寸/文件数）；有修复的写明修前/修后。

## 七、风险控制边界

### 设计约定（改动前先读）

- **只用黑白灰**。层级用缩进 + 竖线表达，不用颜色、不用色块。加颜色就不是这个 skill 了。
- **标签只写成分名**，括号里补充关键信息（`宾语（指 Jackson）`、`后置定语（修饰 invalidation）`）。
- **从句标号是唯一的"连线"**：`Jackson` 后标 ②、`invalidation` 后标 ③、`the promise` 后标 ④，
  与每层 tab 的编号圈对应。四级嵌套画连线必然交叉成网，标号是更优解。
- **默认页面宽度与字号都不变**，只调内容。版式稳定性优先于单张图的紧凑度；
  确实嫌右侧空，用 `--fit-width` 显式开启，不要手改 `CANVAS_W` 与 `style.css`。

详细版面参数、自动排布算法与常见坑见 `references/layout-rules.md`。

### 改版本机制本身时必须守住的两点

（改错会每跑一次自动涨版本，或者永远不涨）

1. **回写 `SKILL.md` 前先算、写完重扫。** 把版本号写进 frontmatter 会改动 `SKILL.md`，
   若不在同一次运行内重扫并只刷新它的签名，下一轮就会判成「`SKILL.md` 变了」，
   版本号每次运行都涨一格。`_sync_skill_md_version()` 返回真时立刻重取该文件签名。
2. **产出目录不进基线。** `examples/batch-out`、`out`、`__pycache__` 等在 `VERSION_SKIP_DIRS` 里，
   否则跑一次示例就会因为多出 PNG 而判成「新增文件」。图片、`.pdf`、`.xlsx` 等非内容扩展名也不扫。

详细参数、判定流程与调试方法见 `references/layout-rules.md` 第十一节。

## 附录 A：FAQ

**标签重叠**：脚本按从左到右贪心放置，相撞则下移一档（`--d` 0→1）。仍重叠说明该行标签过密，
把该行拆成两条 `lines`，或把一个标签合并进括号说明。

**英文行被折行**：图内文字不会自动换行——一旦超宽就会断行、破坏版式。该行太长时，
在**成分边界**处拆成两条 `lines`（不要从词组中间断开）。

**标签压住层级竖线**：给该段加 `"lft": true`，标签改为左对齐到单词起点，不再向两侧溢出。

**量高失败 / 报 data-h 缺失**：浏览器没找到或版本过旧。设 `CHROME_PATH` 指向可执行文件。

**PDF 变成两页**：内容有溢出。先看是不是把 `body` 的 padding 清掉了（见「导出格式」）；
其次确认没有手动改 `PAGE_EPS`。脚本会在收尾打印「N 页」，>1 页即告警。

**PDF 里标签底下有线条穿过文字**：标签白底没保住。检查 `PRINT_RULE` 里的
`print-color-adjust: exact` 与 `.s .l{background:#fff !important}` 是否还在。

**PDF 里文字选不中 / 是图片**：说明走了"PNG 转 PDF"的错误路径。本 skill 直接打印 HTML，
产出必然是矢量；若选不中，是浏览器版本过旧不支持 `--print-to-pdf`。

**合集页高不一致 / 页面被拉伸**：这是正常且刻意的——每句保留自己的 MediaBox，
长句页高、短句页矮，不统一成同一尺寸。若被拉伸，说明用的是外部工具的「统一页面」选项，
不是本 skill 的 `--merge`。

**`--merge` 没生成合集**：三种原因——① 当次没出 PDF（`--format png`），加 `--format pdf|both`；
② 有句子渲染失败（失败时不会合并半成品，先修失败项）；③ 缺 PyMuPDF，`pip install pymupdf`。

**合集重复合并导致页数翻倍**：`--merge-only` 已自动跳过文件名含「-合集」的 PDF。
若手工改过合集名字，把它移出该目录再合并。

**中文字体发虚**：确认没有把 PNG 再缩放一次。请直接使用导出的原图（或改用 PDF）。