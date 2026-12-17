# CLAUDE.md · LexiNote 维护指南

面向后续 Claude Code 会话（以及接手的人）。项目事实来源是 `README.md`（功能、设计底线、
验收口径都在那里）；本文件只写「动工前必须知道」的事。

## 项目一句话

法律英语交互式学习平台：Next.js 14 App Router + `node:sqlite` 单文件库 + Electron 桌面包；
monorepo（`apps/web` + `packages/*` + `tooling/*`），约 2.4 万行 TypeScript。

## 常用命令（仓库根执行）

| 命令 | 用途 |
| :--- | :--- |
| `npm run dev` | 开发服务器：**用 127.0.0.1:3100**（不要用 localhost，系统代理会 502） |
| `npm run typecheck` / `npm run lint` / `npm test` | 质量三件套，提交前必须全绿 |
| `npm run db:seed` | 重建 SQLite 并灌演示数据（**会清空 `data/lexinote.db`**） |
| `npm run skills:sync` | 技能收录夹 `skills/` → `library-skills.ts`（`-- --check` 只比对） |
| `npm run laws:import` / `textbook:import` / `search:index` | 内容导入与检索索引（详见 README §6.4 常用脚本） |
| `npm run desktop:build` / `desktop:dist` | 桌面壳组装 / 打 NSIS 安装包（产物在 build/、dist/，不入库） |

环境注意：

- **git 不在 PATH**：完整路径 `D:\BBB\03-开发\Git\cmd\git.exe`（Windows PowerShell 5.1，
  不支持 `&&`）；
- Node ≥ 22.5（依赖内置 `node:sqlite`，不要引入需要原生编译的依赖）；
- 测试的数据库一律用临时副本（`LN_DB_PATH` 指向临时文件），绝不触碰 `data/lexinote.db`，
  参照 `tooling/tests/db-migrate.test.mts`。

## 目录地图

```text
apps/web                 Next.js 应用（src/app 页面与 API、src/server 服务端模块、src/components）
packages/db              schema.sql（SQLite 实际结构）
packages/editor·types·utils
tooling/                 seed、导入、桌面打包（scripts/）、Electron 壳、单元测试
skills/                  技能收录夹：可选技能库（LIBRARY）的唯一来源，见 skills/README.md
docs/                    设计文档与手册；数据契约 docs/schema.prisma；整理记录 docs/整理记录-2026-12-17.md
```

**本地专用、绝不提交**（已 gitignore）：`data/`（数据库与校本数据）、`materials/`
（工作材料，仅 README 例外）、`sources/`（语料）、`提交包/`（交付物）、`build/` `dist/`
`release/`、`.trae/`、`.shots/`、`.workbuddy/`、`apps/web/.next/`。

## 关键约定

1. **提交信息用中文**，`feat: / fix: / chore:` 前缀 + 一段中文正文（见 git log）。
2. **样式纪律**：颜色只在 `apps/web/src/app/tokens.css` 出现，`globals.css` 里只用 `var(...)`；
   字号/间距走既有 token，不加新色值。
3. **技能三层**（`apps/web/src/server/modules/agent/skills.ts`）：
   - 内置 `AGENT`：`seed-skills.ts`，**改内容必须升 `version`**，否则老库拿不到新版本；
   - 可选库 `LIBRARY`：改 `skills/` 下的 SKILL.md → 升 `VERSION` → `npm run skills:sync`，
     `library-skills.ts` 是生成文件勿手改；库技能不安装不进对话目录；
   - 个人 `USER`：按 owner 隔离；用户安装库技能 = 克隆成 USER 行（source='LIBRARY'）。
   技能是纯提示词：不执行脚本、不新增工具，工具钳在六只共享只读工具内。
4. **数据边界**：AI 只产草稿、人工审后才入库；学生身份信息不外发；`.env.example` 之外的
   env 文件不入库；API Key 存本机 `data/lexinote.db`。
5. **不要删除或重置 `data/`**：内含真实课程数据；需要干净库时用 `LN_DB_PATH` 指到副本。
6. 改动接口时同步更新 `docs/API接入手册.md`；改技能体系同步 `docs/Agent与Skill体系方案.md`。
7. 可再生产物（`build/`、`dist/`、`.next`、`*.tsbuildinfo`）不提交；重新生成即可。