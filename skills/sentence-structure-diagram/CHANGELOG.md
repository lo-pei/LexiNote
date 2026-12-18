# 版本记录（CHANGELOG）

> 本文件是 sentence-structure-diagram 的**唯一人类可读版本历史**，格式遵循套件《版本记录规范》（`skill-package/版本记录规范.md`）。
> 机器状态在 `VERSION.json`（`version` / `updated_at` / `files` 签名 / `history[]`）。`scripts/make_diagram.py` 每次运行自动核对文件签名并递增版本（改 `SKILL.md`/`references/` → minor；仅改 `scripts/`、`assets/` → patch；改 `name` → major），**同一次操作须把同一条摘要补进本文件对应版本节**——不要手改版本号。

## v1.8.0 — 2026-12-18

### 修正

- `scripts/make_diagram.py`：`VERSION_SKIP_FILES` 加入 `CHANGELOG.md`（不参与内容签名）—— 补写人类可读 CHANGELOG 时不再被误判为 skill 变更而再次递增（机器记录原因为「删除 1 个文件」，即 CHANGELOG 退出签名集）。

## v1.7.0 — 2026-12-18

### 变更

- 统一版本记录规范：新增 `CHANGELOG.md`（`## vX.Y.Z — YYYY-MM-DD` 倒序、「改了什么——为什么」条目模板）；SKILL「版本核对与追溯」与目录树补 `CHANGELOG.md`/`VERSION.json` 说明并指向套件《版本记录规范》—— 对齐三个子技能的版本记录方式。

## v1.6.0 — 2026-12-17

### 新增

- `scripts/normalize_canvas.py` **幂等化与 `refresh_manifest()`**：统一底板后同步 `manifest.csv` 的尺寸/倍率（「A4统一底板」）并重写 `index.md`；已是目标底板时跳过缩放仅重导出 —— 避免重复运行二次缩小，清单与实物一致。

## v1.5.0 — 2026-12-17

### 新增

- **「生成后自检」7 步**（交付前必须执行，未通过不得交付）：出图五查、统一底板一致、矢量自检（SVG 无 `<image>`）、合集一致、命名序号、抽检回读、自检记录 —— 把验收固化为门禁。

## v1.4.0 — 2026-12-17

### 新增

- `scripts/normalize_canvas.py`：**统一 A4 横向底板**（297×210mm、内容等比缩放居中、8mm 边距），PNG（300DPI）与 SVG 由底板重导出，合集在底板之后 `--merge-only` 重建；SKILL 增「统一底板（A4，交付前必做）」节 —— 多图底板一致，可在 A4 纸内合理布局。

### 变更

- SKILL 增补交付前 token 消耗估算（单句约 2–4k、三句批量约 6–12k）—— 与套件对话流程对齐。

## v1.3.0 — 2026-12-17

### 变更

- 按考核要求把 `SKILL.md` 重排为七项定义结构（原「何时用/产出规格/三步工作流/…」全部内容原位保留并归位）—— 章节合规、不改变实质。

### 新增

- 成品示例 `examples/alford-batch/`（`batch.json` ＋ 三句产出 PNG/SVG/PDF 与合集）—— 以最终成品充当配套示例。

## v1.2.0 — 2026-11-16

### 修正

- `references/layout-rules.md`：版面规则更新（机器记录：改动说明书/规范）。

## v1.1.1 — 2026-11-16

### 修正

- `scripts/make_diagram.py`：仅实现层修正（机器记录：仅改动实现文件）。

## v1.1.0 — 2026-11-16

### 变更

- `SKILL.md`、`references/layout-rules.md`：规范更新（机器记录：改动说明书/规范）。

## v1.0.0 — 2026-11-16

### 新增

- 首次建立版本基线（9 个文件：`SKILL.md`、`assets/`、`examples/`、`references/`、`scripts/make_diagram.py`、`requirements.txt`）。