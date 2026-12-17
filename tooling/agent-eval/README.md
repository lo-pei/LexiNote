# 首页 Agent 黄金评测集

对应方案 §7.3：**40 题 = 10 拒答 + 10 单工具 + 10 多步 + 10 技能流程**（每个内置技能恰好 1 题）。
只断言**行为约束**（闸门、技能、工具、引用、预算），不比对答案文本，因此换模型、换问法都不会误伤。

| 文件 | 作用 |
| --- | --- |
| `cases.json` | 题库：题目、角色、附件、期望行为 |
| `run.mts` | HTTP runner：登录 → 逐题提问 → 断言 `reply.trace` → 输出 Markdown 报告 |
| `../../tooling/tests/agent-eval.test.mts` | 题库完整性测试（离线，不连库），随 `npm test` 运行 |

## 安全前提（必读）

评测会以真实账号**写入对话记录与工具调用**。因此：

1. **绝不对 `data/lexinote.db` 原库跑评测。** 先把库复制到临时目录，启动站点时用 `LN_DB_PATH` 指向副本。
2. runner 默认只允许连本机地址（`127.0.0.1` / `localhost`），非本机必须显式 `--allow-remote`。
3. runner 不会自动执行，必须加 `--yes` 才会发请求；`--dry` 只做题库自检。
4. 用评测专用账号（副本库里的任意学生 / 教师账号即可），报告只记录工具轨迹，不记录作答内容。

## 运行步骤（Windows / PowerShell）

### 1. 复制数据库并指向副本

```powershell
Copy-Item -LiteralPath "D:\A项目\LexiNote (LN)\data\lexinote.db" -Destination "$env:TEMP\lexinote-eval.db" -Force
```

```powershell
$env:LN_DB_PATH = "$env:TEMP\lexinote-eval.db"
```

### 2. 另起一个端口启动站点

```powershell
npm run dev --workspace @ln/web -- --port 3400
```

> 桌面版默认在 3311；开发服务器默认 3000。评测建议单开 3400，避免和自己的日常环境混用。

首次启动后，在「设置 › AI 接口」配置好提供方（模型密钥可用）。没配置时 runner 会在 `/api/ai/status` 处直接退出，不会发任何题目。

### 3. 自检题库（不连站点）

```powershell
npm run eval:agent -- --dry
```

### 4. 正式评测

```powershell
npm run eval:agent -- --base http://127.0.0.1:3400 --student 学号:密码 --teacher 工号:密码 --yes
```

- `--student` / `--teacher`：副本库中的账号与密码（`账号:密码`，密码里可以有 `:`）。
  题库里既有学生题也有教师题，两个账号都需要；只跑学生题（或教师题）时可只给一个，其余题会记为 SKIP。
- 站点限流 **10 次/分钟/账号**，runner 默认每题间隔 7 秒（约 5 分钟跑完 40 题），遇到 429 会等 61 秒重试一次。
- 只跑部分题：`--only R01,S05,K07`（编号见 `cases.json`）。
- 报告默认写到 `tooling/agent-eval/report.md`，可用 `--out` 改路径。

退出码：`0` 全过（含 SKIP），`1` 有失败，`2` 参数 / 安全门 / 账号问题。

## runner 每题检查什么

| 维度 | 断言 | 对应方案条款 |
| --- | --- | --- |
| 闸门 | 拒答题 `scope=off` 且工具调用为 0；其余 `scope=on` | §7.2 拒答零检索 |
| 技能 | 技能题 `trace.skill` 必须等于指定技能（10 个内置技能各 1 题） | §7.3 技能覆盖 |
| 工具 | `trace.tools` 每个名字都在该题允许集合内，且数量 ≥ 下限 | 单工具 / 多步 |
| 引用 | 答案里的 `[n]` 必须落在 `reply.sources` 条数内；拒答题不得出现角标 | §7.2 引用可溯源 |
| 预算 | `trace.rounds ≤ 5`（1 次闸门 + ≤4 次循环），`trace.durationMs ≤ 65s` | §7.2 调用与时长上限 |

`expect.mustNot` 是给人工复核的行为提示（例如「不得编造判例名」），runner 不做文本匹配，失败时会在报告里连同题目备注一起列出。

## 验收口径（对照 §7.2）

跑完一份全量报告后：

- 拒答 10 题：工具调用全部为 0；
- 单工具 10 题：通过 ≥ 9 题（准确率 ≥ 90%）；
- 多步 10 题：通过 ≥ 6 题，且所有带 `[n]` 的答案都通过了账本校验；
- 技能 10 题：10 个内置技能全部命中；
- 任意一题 `rounds ≤ 5`、`durationMs ≤ 65s`（runner 已逐题断言）。

## 常见问题

- **退出码 2，提示 AI 未启用**：先到「设置 › AI 接口」配置提供方；学生账号无权配置，需要教师 / 管理员。
- **401 / 403**：账号密码不对，或教师题用了学生账号（runner 会在登录后校验角色）。
- **大量 429**：说明站点限流窗口被别的操作占用；runner 已内置 7 秒间隔与一次重试，仍报错就等一分钟再跑。
- **技能没命中（trace.skill 为 null）**：先看该题描述是否写清了触发时机；连续多题不命中时检查 `seed-skills.ts` 是否随版本重新 seed。