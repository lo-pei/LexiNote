# LexiNote API 接入手册

状态：**v1.0 · 2026-12-05 · P1 随代码交付**
对应代码：`apps/web/src/app/api/**/route.ts` —— **61 个路由文件、83 个方法**
适用读者：任课教师、学校 IT、二次开发者

---

## 0. 一页结论

| 你想做什么 | 用哪些接口 |
| --- | --- |
| 脚本登录、拉数据 | `POST /api/auth/login` 拿会话 → 带 cookie 调其余接口 |
| 学生批量注册 / 加入班级 | `POST /api/auth/register`（可带班级码）或 `POST /api/classes/join` |
| 接自己的 AI 服务商 | `POST /api/ai/config`（教师/管理员） |
| 给首页 agent 加自定义技能 | `POST /api/skills/import`（个人技能，默认不启用） |
| 定时备份 | `POST /api/admin/backup` + `GET /api/admin/backups` |
| 导出学生学情 / 生词本 | `GET /api/analytics/{courseId}`、`GET /api/wordbooks/{id}/export` |
| 把对话记录交给学校存档 | `GET /api/chat/export` |

**调用前提**：LexiNote 是**单机自托管**应用，接口只在部署机本机可达（桌面版固定监听 `127.0.0.1:3311`）。接口**没有开放 CORS**，面向同源页面与同一台机器上的脚本。

---

## 1. 接入约定

### 1.1 基地址与运行时

| 形态 | Base URL |
| --- | --- |
| 桌面版（Electron 壳） | `http://127.0.0.1:3311` |
| 源码开发 | `http://127.0.0.1:3000` |
| 自行部署（`npm run start`） | 由部署者决定 |

- 所有接口挂在 `/api` 下，Next.js App Router Route Handler，Node.js 运行时；
- 请求与响应均为 **JSON（UTF-8）**，时间字段为 ISO 8601 字符串；
- 除两个文件下载接口外，响应一律带统一信封（见 1.2）；
- 接口全部 `dynamic = 'force-dynamic'`，不进入 Next 的静态缓存。

### 1.2 响应信封

所有 JSON 接口统一返回：

```json
{
  "data": { },
  "error": null,
  "meta": {}
}
```

失败时 HTTP 状态码非 2xx，`data` 为 `null`：

```json
{
  "data": null,
  "error": {
    "code": "BAD_REQUEST",
    "message": "班级名称至少 2 个字。",
    "field": "name"
  },
  "meta": {}
}
```

- `field` 只在请求体校验失败时出现，是 zod 的字段路径（如 `chat.verbosity`），可直接定位到表单控件；
- `meta` 预留分页信息，当前绝大多数接口为空对象；
- **两个例外**（不套信封，直接返回文件）：
  - `GET /api/admin/backups/{文件名}` —— `application/octet-stream` 附件；
  - `GET /api/wordbooks/{id}/export` —— xlsx / docx 二进制附件，或 `pdf` 格式下的可打印 HTML。

### 1.3 认证与会话

登录成功后服务端通过 `Set-Cookie` 下发 **`ln_session`**（JWT，HS256）：

| 属性 | 值 |
| --- | --- |
| httpOnly | 是（前端脚本读不到，防 XSS 窃取） |
| SameSite | `Lax` |
| Secure | 生产环境默认开启；桌面版经 `LN_COOKIE_INSECURE=1` 豁免（只监听回环地址） |
| 有效期 | 勾选「记住登录」30 天；否则为浏览器会话 cookie，JWT 兜底 12 小时 |

客户端只需像浏览器一样**保存并回传 cookie**，没有 Bearer token 方案。

- 绝大多数接口要求登录，未登录返回 `401 UNAUTHENTICATED`；
- 例外（无需登录）：`POST /api/auth/login`、`POST /api/auth/register`、`GET /api/auth/me`（未登录返回 `data: null` 而非 401）、`GET /api/classes/invites/{token}`（邀请预览）；
- **改密即收回旧会话**：口令变更时间晚于 token 签发时间 1 秒以上的会话一律失效；
- 账号被教师重置口令后，`SessionUser.mustChangePassword = true`，界面会引导改密；权限边界始终在服务端。

### 1.4 角色与权限

三种角色：`ADMIN`（管理员）、`TEACHER`（教师）、`STUDENT`（学生）。

| 能力 | STUDENT | TEACHER | ADMIN |
| --- | --- | --- | --- |
| 首页问答 / 会话 / 附件 / 导出自己的对话 | ✓ | ✓ | ✓ |
| 个人技能（导入、启停、编辑、删除） | ✓ | ✓ | ✓ |
| 个人偏好（`/api/prefs`） | ✓ | ✓ | ✓ |
| 生词本（自己的） | ✓ | ✓ | ✓ |
| 创建班级 / 课程 | ✗ | ✓（自己的） | ✓ |
| 选课 / 加入班级 | ✓ | ✗ | ✓（加入） |
| 创建课件、发布、侧栏分级 | ✗ | ✓（自己的课程） | 部分 ✓ |
| 学情总览 / 学情诊断 | ✗ | ✓（自己的课程） | ✓ |
| 译文/术语 AI 草稿审校 | ✗ | ✓ | ✓ |
| 论坛发作业、标参考答案、批注 | ✗ | ✓（自己的课程） | ✗ |
| AI 接口配置（`POST /api/ai/config`） | ✗ | ✓ | ✓ |
| 账号列表 / 重置口令 / 备份 | ✗ | ✓（仅自己班学生） | ✓ |

> 前端隐藏按钮不构成安全边界；所有权限在服务端模块内二次校验，越权返回 `403 FORBIDDEN`。

### 1.5 状态码与错误码

| HTTP | code | 含义 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 请求体/参数校验失败（带 `field`） |
| 401 | `UNAUTHENTICATED` | 未登录或会话失效 |
| 403 | `FORBIDDEN` | 已登录但无权操作（角色不符、不是课程/班级所有者、不在可见范围） |
| 404 | `NOT_FOUND` | 对象不存在或已删除 |
| 412 | `AI_NOT_CONFIGURED` | 未配置 AI 接口，`/api/chat` 拒绝执行 |
| 429 | `RATE_LIMITED` | 触发频率限制（登录、提问） |
| 500 | `INTERNAL` | 未预期错误；导出失败的专用码为 `EXPORT_FAILED` |

### 1.6 PowerShell 调用示例（Windows 5.1+）

```powershell
# 1) 登录并保存会话
$session = $null
$body = @{ account = '20230001'; password = '你的口令'; remember = $true } | ConvertTo-Json
$me = Invoke-RestMethod -Uri 'http://127.0.0.1:3311/api/auth/login' -Method Post `
  -ContentType 'application/json' -Body $body -SessionVariable session

# 2) 带会话调接口（Invoke-RestMethod 会自动回传 cookie）
$prefs = Invoke-RestMethod -Uri 'http://127.0.0.1:3311/api/prefs' -WebSession $session
$prefs.data.prefs
```

`curl` 等价写法：

```bash
curl -c cookies.txt -H "content-type: application/json" \
  -d '{"account":"20230001","password":"你的口令"}' \
  http://127.0.0.1:3311/api/auth/login
curl -b cookies.txt http://127.0.0.1:3311/api/prefs
```

---

## 2. 端点总览

| 域 | 文件数 | 路径前缀 | 章节 |
| --- | --- | --- | --- |
| 认证与账号 | 5 | `/api/auth/*` | §3 |
| 对话与附件 | 5 | `/api/chat/*` | §4 |
| AI 接口 | 2 | `/api/ai/*` | §5 |
| 技能 | 4 | `/api/skills/*` | §6 |
| 偏好 | 1 | `/api/prefs` | §7 |
| 班级 | 8 | `/api/classes/*` | §8 |
| 课程 | 3 | `/api/courses/*` | §9 |
| 文档与快照 | 7 | `/api/documents/*` | §10 |
| 侧栏分级 | 1 | `/api/sidebar/*` | §11 |
| 生词本 | 5 | `/api/wordbooks/*`、`/api/wordbook-items/*` | §12 |
| 论坛与批注 | 4 | `/api/forum/*`、`/api/posts/*`、`/api/annotations` | §13 |
| 翻译与术语 | 7 | `/api/translation/*`、`/api/terms/*` | §14 |
| 检索 | 1 | `/api/search` | §15 |
| 学情 | 2 | `/api/analytics/*` | §16 |
| 事件与开发日志 | 2 | `/api/events`、`/api/devlog` | §17 |
| 管理后台 | 5 | `/api/admin/*` | §18 |

---

## 3. 认证与账号

### POST `/api/auth/login` —— 登录

- 权限：公开
- 请求：

```json
{
  "account": "20230001",
  "password": "……",
  "remember": true
}
```

| 字段 | 说明 |
| --- | --- |
| `account` / `loginNo` / `email` | 三选一，学工号或邮箱 |
| `password` | 口令 |
| `remember` | 可选，默认 `true`；勾选后 30 天免登录 |

- 响应：`SessionUser`（`id / name / role / loginNo / email / initials / mustChangePassword?`），并下发 `ln_session` cookie
- 错误：`401 BAD_CREDENTIALS`（账号或口令不对）；`429 RATE_LIMITED`（错误次数过多，响应里带 `retryMinutes`）

### POST `/api/auth/logout` —— 退出

- 权限：登录用户（未登录也安全返回）
- 请求：无
- 响应：`{ "signedOut": true }`，同时清除 `ln_session`

### GET `/api/auth/me` —— 当前用户

- 权限：公开（未登录返回 `null`）
- 响应：`SessionUser | null`
- 用途：页面首屏判断登录态，不会抛 401

### POST `/api/auth/register` —— 注册

- 权限：公开
- 请求：

```json
{
  "loginNo": "20230666",
  "name": "张三",
  "password": "至少八位",
  "classCode": "可选，班级码",
  "inviteToken": "可选，邀请链接 token",
  "agreeTerms": true
}
```

| 字段 | 约束 |
| --- | --- |
| `loginNo` | 4–20 位 |
| `name` | 2–24 字 |
| `password` | 8–64 位 |
| `classCode` / `inviteToken` | 二选一，可都不传；班级码 4–12 位 |
| `agreeTerms` | 必须为 `true`，表示已阅读并同意《隐私政策》与《使用条款》；脚本批量注册时由调用方先行取得同意 |

- 响应：`{ "user": SessionUser, "join": 加入结果 | null, "joinWarning": string | null, "classId": string | null }`，并下发会话 cookie
- 错误：`400`（未传 `agreeTerms` 或不为 `true`，提示先同意条款）
- 备注：班级码/邀请无效时不阻断注册，`joinWarning` 说明原因

### POST `/api/auth/password` —— 修改口令

- 权限：登录用户
- 请求：`{ "currentPassword": "……", "newPassword": "……" }`（新口令 8–64 位）
- 响应：`{ "ok": true }`，按原会话时长**重签** cookie；其他设备上的旧会话全部失效
- 错误：`401`（当前口令不对）

---

## 4. 对话与附件（首页 agent）

### POST `/api/chat` —— 提问（核心接口）

- 权限：登录用户
- 请求：

```json
{
  "threadId": "可选；不传则服务端新建会话并带回 id",
  "question": "不得超过 1000 字",
  "attachmentIds": ["可选，最多 3 个已上传附件 id"]
}
```

- 响应：

```json
{
  "thread": { "id": "…", "title": "根据首问自动生成" },
  "reply": {
    "scope": "on | off",
    "retrieved": true,
    "engine": "model | offline | local",
    "answer": "带 [n] 角标的回答",
    "sources": ["ChatSource[]"],
    "trace": { "…本次经过：轮次、协议、技能、工具、耗时…" }
  },
  "userMessage": "落库后的用户消息",
  "assistantMessage": "落库后的助手消息（含 sources / trace）"
}
```

字段说明：

| 字段 | 含义 |
| --- | --- |
| `scope` | `off` = 与法律英语学习无关，已礼貌回绝，不检索 |
| `retrieved` | 本轮是否拿到站内证据（决定界面是否显示「出处」） |
| `engine` | `model` 模型作答；`offline` 模型失败降级为站内检索结果；`local` 未调模型（预筛/空提问） |
| `sources` | 证据台账 `[n]`，最多 6 条，按文档去重 |
| `trace` | 「本次经过」：闸门判断、工具调用、引用校验结果；随 `chat_messages.trace` 落库 |

- 错误：
  - `412 AI_NOT_CONFIGURED` —— 未配置 AI 接口（页面照常可访问，只有发送动作不可用；这是服务端防御）
  - `429 RATE_LIMITED` —— 每人每分钟最多 10 次提问
  - `404 NOT_FOUND` —— `threadId` 不存在或不属于本人
  - `400 BAD_REQUEST` —— 问题与附件都为空
- 备注：历史上下文**从数据库读**，不接受前端回传；单次请求服务端预算 60 秒（闸门 1 次 + 工具循环最多 4 次模型调用）

### GET / POST / DELETE `/api/chat/threads` —— 会话列表

- GET：响应 `{ "threads": ChatThreadSummary[] }`（自己的会话，新→旧）
- POST：请求 `{ "title": "可选" }`；响应 `{ "thread": ChatThreadSummary }`
- DELETE：**必须带 `?all=1`**，清空本人全部对话；响应 `{ "deleted": number }`
- 权限：登录用户，仅本人数据

### GET / PATCH / DELETE `/api/chat/threads/{id}` —— 单会话

- GET：响应 `{ "thread": ChatThreadSummary, "messages": StoredMessage[] }`
- PATCH：请求 `{ "title": "1–60 字" }`，响应 `{ "ok": true }`
- DELETE：删除该会话及其消息，响应 `{ "ok": true }`
- 错误：`404`（不存在或不属于本人）

### POST `/api/chat/attachments` —— 上传附件

- 权限：登录用户
- 请求：`multipart/form-data`，字段名 **`files`**，一次最多 3 个
- 响应：

```json
{
  "attachments": [
    { "id": "…", "name": "contract.docx", "ext": "docx", "size": 12345,
      "chars": 8000, "preview": "前若干字…" }
  ]
}
```

- 备注：只保存**解析后的纯文本**（不存原文件）；把返回的 `id` 放进 `/api/chat` 的 `attachmentIds` 即可随提问发送

### GET `/api/chat/export` —— 导出全部对话

- 权限：登录用户
- 响应：

```json
{
  "exportedAt": "ISO 时间",
  "user": { "id": "…", "name": "…" },
  "threads": [
    { "…会话摘要…": "…", "messages": ["…含角色、正文、出处、经过…"] }
  ]
}
```

- 用途：设置页「数据与隐私 › 导出对话」；前端存成 `lexinote-chat-YYYY-MM-DD.json`

---

## 5. AI 接口

### GET `/api/ai/status` —— 是否可用

- 权限：登录用户
- 响应：`{ "enabled": boolean, "model": string | null, "source": "stored" | "env" | null }`
- 备注：页面据此决定问答入口是否可用；未配置时仅依赖模型的入口显示不可用

### GET `/api/ai/config` —— 读取配置

- 权限：登录用户（学生也能读，但读不到密钥）
- 响应：

```json
{
  "status": { "enabled": true, "model": "deepseek-chat", "source": "stored" },
  "config": { "baseUrl": "https://api.deepseek.com/v1", "model": "deepseek-chat", "keyMask": "sk-…abcd" },
  "defaults": { "baseUrl": "…", "model": "…" },
  "presets": [ { "id": "deepseek", "label": "DeepSeek", "baseUrl": "…", "model": "…", "hint": "…" } ],
  "activeModel": "deepseek-chat"
}
```

- `keyMask` 只是掩码，明文密钥永不返回

### POST `/api/ai/config` —— 保存 / 测试 / 清除

- 权限：**TEACHER / ADMIN**
- 请求：

```json
{
  "baseUrl": "https://api.deepseek.com/v1",
  "model": "deepseek-chat",
  "apiKey": "可选；留空表示沿用已保存的密钥",
  "test": true,
  "clear": false
}
```

- 响应：
  - 保存：`{ "saved": true, "status": {...}, "config": {...} }`（保存后立即生效，无需重启）
  - 测试：`{ "probe": { "ok": boolean, "message": "人话结论（401=密钥、404=地址、超时=网络）" } }`
  - 清除：清除库内配置；若部署机设置了 `AI_API_KEY` 环境变量，会回到环境变量那套配置
- 备注：兼容任何 OpenAI 格式服务（DeepSeek / 通义 / 智谱 / Ollama 等）；密钥以明文存在本机 `data/lexinote.db`，不上传

---

## 6. 技能

技能分三层：**内置技能**（AGENT，随应用发布、全员共用、只读）、**可选技能库**（LIBRARY，产品附带、默认不进对话目录，用户安装到自己名下后成为个人技能）与**个人技能**（USER，本人导入/自建，仅本人可见）。个人与库技能是纯提示词，不执行代码，只能声明六只共享只读工具：

`search_materials` / `read_document` / `my_progress` / `due_reviews` / `my_vocab` / `lookup_term`

### GET `/api/skills` —— 技能目录

- 权限：登录用户
- 响应：

```json
{
  "skills": ["SkillView[]：内置全部 + 本人的个人技能（含从技能库安装的）"],
  "library": ["LibrarySkillView[]：可选技能库目录 + 本人安装状态"],
  "tools": ["SHARED_TOOL_NAMES"],
  "limits": { "maxPerUser": 20, "maxFileBytes": 65536, "maxBodyChars": 20000,
              "maxDescriptionChars": 1024, "maxNameChars": 64 }
}
```

- `SkillView`：`{ name, description, body, tools, kind: 'AGENT'|'USER', enabled, source: 'SEED'|'IMPORT'|'MANUAL'|'LIBRARY', version, ownerId? }`
- `LibrarySkillView`：`{ name, description, body, tools, version, installed, enabled, installedVersion }`——`installed` 指本人是否已安装；已安装行的启停与卸载走 `/api/skills/{name}` 的 `PATCH` / `DELETE`

### POST `/api/skills/library/{name}` —— 安装可选技能

- 权限：登录用户
- 响应：`{ "skill": SkillView }`（`kind='USER'`、`source='LIBRARY'`、**默认未启用**）
- 备注：安装计入每人 20 个技能上限；重复安装返回 `409 SKILL_INSTALLED`；卸载即
  `DELETE /api/skills/{name}`，库里的原件不受影响；已安装副本不随技能库版本自动覆盖。

### POST `/api/skills` —— 新建个人技能

- 权限：登录用户
- 请求：`{ "name": "…", "description": "…", "body": "…", "tools": ["可选"], "enabled": false }`
- 响应：`{ "skill": SkillView }`
- 校验（生效上限以 `limits` 为准）：每人最多 20 个（含从技能库安装的）；技能名 ≤64 字符，只允许字母/数字/汉字/连字符，不能以连字符开头；描述 ≤1024 字；正文 ≤20000 字；`tools` 只能是上面六只共享工具
- 备注：默认不启用

### POST `/api/skills/import` —— 导入 SKILL.md / YAML

- 权限：登录用户
- 请求：

```json
{ "filename": "my-skill.md", "content": "SKILL.md 全文（含 YAML frontmatter）" }
```

- 响应：`{ "skill": SkillView }`
- 限制：文件 ≤64KB；解析失败返回 `400` 并说明格式问题；导入后**默认不启用**
- 备注：zip 在前端解压取包内 `SKILL.md` 后再以本接口提交，服务端只收文本

### GET / PUT / PATCH / DELETE `/api/skills/{name}` —— 单技能

- `GET`（登录用户）：返回内容生产配置（`kind='CONFIG'`）的 YAML，供旧编辑器读取
- `PUT`（登录用户）：请求 `{ "yaml": "…" }`，更新 `kind='CONFIG'` 配置
- `PATCH`（登录用户）：请求 `{ "description"?, "body"?, "tools"?, "enabled"? }`，修改**本人的个人技能**或启停；响应 `{ "skill": SkillView }`；版本号 +1
- `DELETE`（登录用户）：删除本人的个人技能，响应 `{ "ok": true }`
- 错误：`403/404` —— 内置技能只读，不可改、不可删；不能操作他人的个人技能

---

## 7. 偏好（设置 › 对话与学习）

### GET `/api/prefs` —— 读取偏好

- 权限：登录用户
- 响应：

```json
{
  "prefs": {
    "version": 1,
    "chat": { "verbosity": "brief | standard | detailed", "showTrace": true },
    "study": { "dailyReviewCap": 20 }
  },
  "customized": false
}
```

| 字段 | 默认 | 生效点 |
| --- | --- | --- |
| `chat.verbosity` | `standard` | 回答系统提示 + maxTokens（600 / 1200 / 4000） |
| `chat.showTrace` | `true` | 首页是否显示「本次经过」面板 |
| `study.dailyReviewCap` | `20` | `due_reviews` 工具的每日复习上限；`0` = 不限，其余 5–100 |

- 备注：主题（明暗）与回车发送只存本机，不在本接口

### PATCH `/api/prefs` —— 局部更新

- 权限：登录用户
- 请求（只传要改的字段，深合并一层）：

```json
{ "chat": { "verbosity": "detailed" }, "study": { "dailyReviewCap": 40 } }
```

- 响应：`{ "prefs": UserPrefs }`（合并后的完整偏好）
- 校验：`dailyReviewCap` 只接受 `0` 或 5–100 的整数；`verbosity` 三选一

---

## 8. 班级

### GET / POST `/api/classes`

- GET（登录用户）：响应 `ClassSummary[]` —— 学生看到自己加入的班，教师看到自己建的班，管理员看到全部
- POST（**TEACHER / ADMIN**）：请求 `{ "name": "2–48 字", "term"?: "≤60 字", "description"?: "≤400 字" }`；响应新建的班级

### GET / PATCH / DELETE `/api/classes/{id}`

- GET（班级成员/建班教师/管理员）：班级详情（成员、课程、邀请等）
- PATCH（**仅建班教师**）：`{ "name"?, "term"?（可传 null）, "description"?（可传 null）, "joinOpen"? }`
- DELETE（**仅建班教师**）：解散班级——课程解绑保留，成员与邀请清空
- 错误：`403`（不是建班教师 / 不在班里）

### POST `/api/classes/{id}/code` —— 重置班级码

- 权限：仅建班教师
- 请求：无
- 响应：新的班级码信息（旧码立即失效）

### POST `/api/classes/{id}/invites` —— 生成邀请链接

- 权限：仅建班教师
- 请求：

```json
{ "note": "可选，≤80 字", "maxUses": 0, "expiresInDays": 7 }
```

| 字段 | 说明 |
| --- | --- |
| `maxUses` | 0–500，`0` = 不限次数 |
| `expiresInDays` | 0–180，`null` = 不过期 |

- 响应：邀请记录（含 token，拼成 `/join/{token}` 链接）

### DELETE `/api/classes/{id}/members/{userId}` —— 移除成员

- 权限：仅建班教师
- 响应：`{ ... }` 操作结果

### POST `/api/classes/{id}/leave` —— 退出班级

- 权限：班级成员（学生）
- 请求：无

### POST `/api/classes/join` —— 用班级码加入

- 权限：STUDENT（管理员也可加入）
- 请求：`{ "code": "4–12 位班级码" }`
- 错误：`403`（教师账号不能以学生身份加入；班级暂不接受新成员）

### GET / POST `/api/classes/invites/{token}` —— 邀请链接

- GET：**无需登录**，返回邀请预览（班级名、教师、是否仍有效），供 `/join/{token}` 页展示
- POST：登录后接受邀请并加入班级
- 错误：`403/404`（链接停用、过期或次数用尽）

---

## 9. 课程

### GET / POST `/api/courses`

- GET（登录用户）：响应 `CourseDetail[]` —— 学生看到已选课程，教师看到自己教的课
- POST（**TEACHER / ADMIN**）—— 四栏建课：

```json
{
  "title": "2–80 字",
  "description": "可选，≤400 字",
  "term": "可选，≤60 字",
  "classId": "可选：挂到自己的某个班级下",
  "className": "可选：授课班级名（未选已有班级时）",
  "joinCode": "可选：≤8 位，用它新建教学班"
}
```

- 错误：`403`（不是教师；把课程挂到别人的班级下）

### GET `/api/courses/{id}`

- 权限：课程可见范围内用户
- 响应：课程详情（含侧栏、文档列表、选课状态等）

### POST `/api/courses/{id}/enroll` —— 选课

- 权限：**仅 STUDENT**
- 请求：无
- 错误：`403`（教师不能选课；课程属于教学班时须先加入班级）

---

## 10. 文档与快照

### GET / POST `/api/documents`

- GET（登录用户）：响应 `LibraryEntry[]` —— 当前用户可见的文档库
- POST（**仅 TEACHER**）：`{ "title": "≤120 字", "kind": "COURSEWARE | NOTE", "courseId"?: "可选" }`
- 错误：`403`（只能在自己的课程下创建课件）

### GET / PATCH `/api/documents/{id}`

- GET：文档正文（Tiptap JSON）；不可见时 `403`
- PATCH（**仅文档所有者**）：`{ "title"?: "≤160 字", "content"?: Tiptap JSON, "status"?: "DRAFT | PUBLISHED" }`
- 错误：`403`（教材 TEXTBOOK 与法条 LAW 正文只读；非所有者不能保存）

### POST `/api/documents/{id}/publish` —— 发布课件

- 权限：文档所有者；`kind` 必须是 `COURSEWARE`
- 响应：`{ "published": true }`

### POST `/api/documents/{id}/clone` —— 克隆文档

- 权限：文档所有者或有权限的教师
- 响应：克隆出的新文档

### GET `/api/documents/{id}/snapshots` —— 快照列表

- 权限：所有者或有权限的教师
- 响应：快照列表（发布时自动生成）

### GET `/api/documents/{id}/diff?from={snapshotId}&to={snapshotId}` —— 版本对比

- 权限：**TEACHER / ADMIN**
- 响应：两版差异

### POST `/api/documents/import` —— 导入 Word 文档

- 权限：**仅 TEACHER**
- 请求：

```json
{
  "filename": "unit-3.docx",
  "title": "可选，缺省用文件名",
  "text": "纯文本方式导入时使用",
  "file": "base64 编码的 docx（与 text 二选一）",
  "courseId": "可选"
}
```

- 响应：`{ "id": "…", "title": "…", "words": 1234 }`

---

## 11. 侧栏分级

### PATCH `/api/sidebar/{id}` —— 必读 / 选读

- 权限：**仅 TEACHER**，且只能改自己课程下的侧栏项
- 请求：`{ "title"?: "≤120 字", "level"?: "REQUIRED | OPTIONAL" }`
- 响应：`{ "updated": true }`

---

## 12. 生词本

### GET / POST `/api/wordbooks`

- GET：响应 `Wordbook[]` —— `{ id, userId, name, kind, description, itemCount }`，`CUSTOM` 在前
- POST：`{ "name": "≤60 字", "description"?: "≤200 字" }`，响应新建的词表

### DELETE `/api/wordbooks/{id}`

- 权限：词表所有者
- 响应：`{ "ok": true }`

### GET / POST `/api/wordbooks/{id}/items`

- GET：响应 `WordbookItem[]`
- POST：新增一条生词记录：

```json
{
  "term": "≤120 字",
  "definitionZh": "≤400 字",
  "phonetic": "可选，≤80 字",
  "sourceType": "COURSE | DOCUMENT | FORUM | MANUAL",
  "sourceDocId": "可选",
  "sourceContext": "可选，≤400 字",
  "courseId": "可选"
}
```

### PATCH / DELETE `/api/wordbook-items/{id}`

- PATCH：`{ "masteryLevel": 0 | 1 | 2 | 3 }`（掌握度）
- DELETE：响应 `{ "removed": true }`

### GET `/api/wordbooks/{id}/export?format=xlsx|docx|pdf`

- 权限：词表所有者
- 响应：**文件附件**（不套信封）
  - `xlsx` / `docx`：二进制附件，文件名 `${词表名}-生词本.xlsx`
  - `pdf`：返回 `text/html` 可打印页面，由浏览器「打印为 PDF」
  - `format` 缺省为 `xlsx`

---

## 13. 论坛与批注

### GET / POST `/api/forum/topics`

- GET：`?courseId=` 可选；响应 `ForumTopic[]`
- POST：发主题

```json
{
  "courseId": "必填",
  "type": "QUESTION | ASSIGNMENT",
  "title": "2–160 字",
  "body": "≤4000 字",
  "dueAt": "可选，ISO 时间"
}
```

- 权限：课程可见成员；`ASSIGNMENT` 仅教师可发
- 错误：`403`（不在该课程中；学生发作业）

### GET / POST `/api/forum/topics/{id}`

- GET：主题详情与回复
- POST：回复 `{ "body": "≤4000 字", "parentPostId"?: "楼中楼" }`
- 错误：`403`（你在该主题下没有回复权限）

### POST `/api/posts/{id}/answer` —— 标参考答案 / 批改

- 权限：**仅教师**，且只能批改自己课程下的作业
- 请求：`{ "isAnswer": boolean, "score"?: 0–100 | null }`
- 响应：`{ "updated": true }`

### POST `/api/annotations` —— 添加批注

- 权限：**仅教师**
- 请求：

```json
{
  "targetType": "POST | DOCUMENT_SNAPSHOT",
  "targetId": "…",
  "content": "1–1000 字",
  "isPrivate": false
}
```

- 响应：新建的批注

---

## 14. 翻译与术语（AI 草稿 + 教师审校）

### POST `/api/translation/draft` —— 句级译文 AI 草稿

- 权限：登录用户
- 请求：`{ "text": "1–600 字原句" }`
- 响应：
  - 已有记录直接返回（`cached: true`），不产生模型调用；
  - 未配置模型时返回 `status: 'UNAVAILABLE'`（前端保持「暂无预置译文」）。
- 备注：草稿只进审校队列，教师通过前不进入正式译文库

### GET `/api/translation/pending` —— 待审译文

- 权限：**TEACHER / ADMIN**
- 响应：`{ "total": number, "items": PendingDraft[] }`（最多 80 条）

### POST `/api/translation/review` —— 审校译文

- 权限：**TEACHER / ADMIN**
- 请求：`{ "id": "…", "action": "approve | reject", "edited"?: "≤4000 字" }`
- `approve` 时可用 `edited` 直接改写译文（最常见的用法）；`reject` 后该句不再调模型
- 错误：`404`（不存在或已被处理）

### POST `/api/translation/match` —— 句子查表

- 权限：登录用户
- 请求：`{ "texts": ["1–24 句，每句 ≤600 字"], "courseId"?: "可选" }`
- 响应：`SentenceMatch[]` —— 每句 `{ text, hash, matched, translation, status: 'APPROVED' | 'AI_DRAFT' | 'NONE' }`
- 备注：哈希由服务端计算；被驳回的句子按未命中处理；命中率只统计人工审校通过的译文

### POST `/api/terms/suggest` —— 术语语境释义

- 权限：登录用户
- 请求：`{ "term": "1–80 字", "sentence": "1–600 字" }`
- 响应：AI 草稿（教师采纳后进正式词库）

### GET `/api/terms/pending` —— 待审术语

- 权限：**TEACHER / ADMIN**
- 响应：`{ "total": number, "items": PendingTermSuggestion[] }`（最多 40 条）

### POST `/api/terms/review` —— 审校术语

- 权限：**TEACHER / ADMIN**
- 请求：`{ "id": "…", "action": "approve | reject", "edited"?: "≤200 字" }`
- 采纳即迁入正式词库 `vocabulary_entries`；`edited` 改写后的文本才是入库版本
- 错误：`404`（不存在或已被处理）

---

## 15. 检索

### GET `/api/search?q=&kind=` —— 全文检索

- 权限：登录用户（结果按可见范围过滤）
- 参数：

| 参数 | 说明 |
| --- | --- |
| `q` | 查询串，最长 200 字 |
| `kind` | 可选：`COURSEWARE` / `NOTE` / `TEXTBOOK` / `LAW` / `DOCUMENT`；非法值按不筛选处理 |

- 响应：

```json
{
  "hits": [
    { "docId": "…", "title": "…", "kind": "COURSEWARE",
      "courseTitle": "…", "snippet": "命中片段（关键词以 \\u0001…\\u0002 包裹）", "matched": 2 }
  ],
  "terms": ["分词后的关键词"],
  "mode": "fts | like",
  "tookMs": 12,
  "truncated": false
}
```

- 备注：`fts` 为索引检索，短词退化为 `like`；结果上限触发时 `truncated: true`

---

## 16. 学情

### GET `/api/analytics/{courseId}` —— 课程学情总览

- 权限：**TEACHER / ADMIN**，且只能看自己的课程（管理员不限）
- 响应：

```json
{
  "courseId": "…",
  "courseTitle": "…",
  "studentCount": 32,
  "coursewareCount": 8,
  "translationHitRate": 0.73,
  "translationChecks": 210,
  "totalWordsAdded": 456,
  "unmasteredWords": 123,
  "students": ["StudentMetric[]：逐人笔记、术语点击、加词、回帖等"],
  "termHeat": ["TermHeat[]：术语点击热度"],
  "weekly": ["按周的笔记保存 / 术语点击"]
}
```

### POST `/api/analytics/{courseId}/digest` —— 生成学情诊断

- 权限：**TEACHER / ADMIN**（自己的课程）
- 请求：无
- 响应：今日诊断文本（同一天重复调用读取缓存，不再产生模型调用）
- 备注：教师点了才生成，不自动跑

---

## 17. 事件与开发日志

### POST `/api/events` —— 记录学习事件

- 权限：登录用户
- 请求：

```json
{
  "eventType": "TERM_CLICK | TRANSLATION_HIT | WORD_ADDED | NOTE_SAVE | DOC_OPEN | PRESENT_OPEN",
  "payload": { "任意 JSON": "…" }
}
```

- 响应：`{ "recorded": true }`
- 备注：`payload` 默认 `{}`；事件用于学情统计

### GET `/api/devlog` —— 技能开发日志

- 权限：登录用户
- 响应：`DevLogEntry[]`（只读维护信息）

---

## 18. 管理后台

### GET `/api/admin/accounts?q=` —— 账号列表

- 权限：**TEACHER / ADMIN**
- 备注：教师只拿到自己班里的学生；管理员拿到全部。不做分页，上限 100 条，`q` 按姓名/学号检索
- 响应：`{ "accounts": AccountSummary[] }`

### POST `/api/admin/accounts/reset-password` —— 重置口令

- 权限：**TEACHER / ADMIN**
- 请求：`{ "userId": "…" }`
- 响应：重置结果，**临时口令明文只返回这一次**（库里只存散列）
- 备注：被重置者旧会话立即失效，下次登录会被引导改密

### POST `/api/admin/backup` —— 立即备份

- 权限：**TEACHER / ADMIN**
- 请求：无
- 响应：新备份文件信息（文件名、大小、时间）
- 备注：Node 原生 SQLite 在线备份，不阻塞读写

### GET `/api/admin/backups` —— 备份列表

- 权限：**TEACHER / ADMIN**
- 响应：`{ "backups": BackupFile[] }`（新→旧）

### GET `/api/admin/backups/{name}` —— 下载备份

- 权限：**TEACHER / ADMIN**
- 响应：`application/octet-stream` 附件（**唯一不走信封的接口**）
- 备注：文件名先过白名单正则再拼路径；错误时仍返回 JSON 信封

---

## 19. 集成场景

### 19.1 学生批量开通（注册 + 班级码）

1. 教师 `POST /api/classes` 建班，`POST /api/classes/{id}/code` 取班级码；
2. 学生侧逐个 `POST /api/auth/register`，带 `classCode` 与 `agreeTerms: true`（须先向学生展示并取得对《隐私政策》《使用条款》的同意）；
3. 教师 `GET /api/classes/{id}` 核对成员；漏掉的可用 `POST /api/classes/{id}/invites` 发邀请链接。

### 19.2 每日自动备份（Windows 计划任务）

```powershell
# 计划任务中的脚本：先登录，再触发备份
$s = $null
Invoke-RestMethod -Uri 'http://127.0.0.1:3311/api/auth/login' -Method Post `
  -ContentType 'application/json' `
  -Body (@{ account = 'teacher01'; password = '口令' } | ConvertTo-Json) -SessionVariable s | Out-Null
Invoke-RestMethod -Uri 'http://127.0.0.1:3311/api/admin/backup' -Method Post -WebSession $s
Invoke-RestMethod -Uri 'http://127.0.0.1:3311/api/admin/backups' -WebSession $s
```

> 更稳妥的做法：账号口令写在脚本之外的受保护文件里，且计划任务只在本机运行。

### 19.3 成绩 / 学情报表

`GET /api/analytics/{courseId}` 拿逐人统计，配合 `GET /api/forum/topics?courseId=` 的作业主题，可拼出「作业提交 + 学习行为」报表；导出附件走 `GET /api/wordbooks/{id}/export`。

### 19.4 接自己的 AI 服务商

`POST /api/ai/config`（教师/管理员）填 `baseUrl` + `model` + `apiKey`，先 `test: true` 验证，再保存；任何 OpenAI 兼容服务（含本机 Ollama）都能接。

---

## 20. 限制与配额

| 项 | 限制 | 触发结果 |
| --- | --- | --- |
| 提问频率 | 10 次/分钟/人（进程内计数，重启清零） | `429 RATE_LIMITED` |
| 单次提问时长 | 服务端预算 60 秒；工具循环最多 4 次模型调用 | 超时降级为 `engine: offline` |
| 提问长度 | 1000 字 | `400` |
| 附件 | 单次最多 3 个 | `400` |
| 未配置 AI | `/api/chat` 直接拒绝 | `412 AI_NOT_CONFIGURED` |
| 个人技能 | 每人 ≤20 个（含技能库安装）；文件 ≤64KB；正文 ≤20000 字；描述 ≤1024 字 | `400`（带字段名） |
| 技能可用工具 | 仅六只共享只读工具 | 声明其它工具直接 `400` |
| 登录失败 | 频率限制 | `429`（带 `retryMinutes`） |
| 账号列表 | 上限 100 条 | 结果截断 |
| 待审列表 | 译文 80 条 / 术语 40 条 | 结果截断 |
| 检索 | 查询串 ≤200 字；结果上限触发 `truncated` | — |
| 导出 | 生词本 xlsx/docx 二进制；pdf 为可打印 HTML | — |

---

## 21. 版本与兼容

- 本手册对应 **v1.0.0**（`apps/web/package.json`）；接口随应用一起发布，单机自托管，无独立网关；
- 信封 `{ data, error, meta }` 与错误码保持稳定；新增字段向后兼容，不删字段；
- P1 新增接口：`/api/skills`、`/api/skills/import`、`/api/skills/{name}`（个人技能部分）、`/api/prefs`、`/api/chat/export`；
- 2026-12-17 新增：`POST /api/skills/library/{name}`（安装可选技能）；`GET /api/skills` 响应增加 `library` 字段，`source` 取值增加 `LIBRARY`；
- 变更记录见 `docs/Agent与Skill体系方案.md` 与仓库提交历史。