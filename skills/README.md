# skills/ · 技能收录夹

产品「可选技能库」（LIBRARY 层）的唯一来源。这里的每个子目录是一个技能包，
`SKILL.md` 经 `npm run skills:sync` 生成 `apps/web/src/server/modules/agent/library-skills.ts`
（**自动生成文件，勿手改**），服务端 seed 到 `skill_configs`（`kind='LIBRARY'`）。

## 三层技能，各在哪

| 层 | 存哪里 | 谁管理 | 进对话目录的条件 |
| :--- | :--- | :--- | :--- |
| 内置（AGENT） | `apps/web/src/server/modules/agent/seed-skills.ts`（代码内） | 产品；`/admin` 可微调 | 默认启用，全员公用 |
| 可选技能库（LIBRARY） | **本目录** → `library-skills.ts` | 产品；用户自行安装 | 用户安装并启用后（成为 USER 行） |
| 个人（USER） | 数据库 `skill_configs`（按 owner 隔离） | 用户本人 | 本人启用后 |

用户在「设置 › 技能 › 可选技能库」里安装、启停、卸载；未安装的库技能不会进入
任何对话目录，也不会占用上下文。

## 目录结构

```text
skills/
  <skill-name>/            目录名必须与 SKILL.md frontmatter 的 name 一致
    SKILL.md               必需：--- name / description / tools? --- 加 Markdown 正文
    VERSION                可选：JSON {"version": "1.0.3"} 或纯文本；决定库里版本号
    references/*.md        技能引用的规范与资料（产品暂不按需读取，留给离线使用）
    scripts/*              离线脚本（产品不执行任何脚本；仅随包存档）
    assets/*               模板
```

## 新增或修改一个可选技能

1. 在 `skills/` 下建目录，写 `SKILL.md`：
   - `name`：小写字母、数字与连字符，≤64 字符，且与目录名一致；
   - `description`：写清 **做什么 + 何时用 + 关键词**（≤1024 字，agent 靠它选中技能）；
   - `tools`（可选）：只能是共享六只只读工具（`search_materials`、`read_document`、
     `my_progress`、`due_reviews`、`my_vocab`、`lookup_term`），不写 = 不打限制声明；
   - 正文 ≤20000 字。
2. 改了已有技能就在 `VERSION` 里升版本（如 `1.0.3` → `1.0.4`）。库里的版本号变大后，
   seed 会覆盖系统行；**用户已安装的副本不自动升级**——卸载重装即得新版。
3. 运行 `npm run skills:sync` 重新生成 `library-skills.ts` 并一并提交。
   `node tooling/scripts/sync-skill-library.mjs --check` 只比对不写文件（`npm test` 会跑）。
4. `npm run typecheck && npm test`，然后照常提交。

## 数据纪律

- 只收**文本层**（SKILL.md、references、scripts、assets）。语料（`data/`、`sources/` 下的
  词库与法律文本）、二进制样张（docx/pdf）**不进仓库**——版权与体积都不合适；
- 完整安装包（zip 原件）在 `materials/skill安装包/`（本机，不入库）；
- 正文里引用 `scripts/…`、`references/…` 的路径以技能包自身目录为准；产品端只加载
  SKILL.md 的 frontmatter 与正文，不执行脚本、不读取引用文件（P2 起再支持按需读取）。

## 现有技能

| 目录 | 来源 | 说明 |
| :--- | :--- | :--- |
| `legal-case-bilingual-notes/` | 判例研读技能套件 v1.0.11 | 判例英汉对照 DOCX 流水线：源文件闸门、术语锁定、一段一译、三色注释块、真脚注、三份附录、生成后自检 |
| `legal-case-sourcing/` | 判例研读技能套件 v1.5.0 | 判例检索与跨源取证：多源下载、五指标交叉核验、底本判定、四档交付 |
| `legal-translation/` | 用户自有技能包 | 法律英汉互译：分级来源、译前锁定术语、逻辑骨架、显式自检 |
| `sentence-structure-diagram/` | 判例研读技能套件 v1.8.0 | 长难句结构图解：纯黑白线稿拆分图、PNG／矢量 PDF／SVG、统一 A4 底板、批量合集 |