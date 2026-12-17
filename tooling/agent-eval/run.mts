/**
 * LexiNote 首页 Agent 黄金评测 runner
 *
 * 通过 HTTP 调用已启动的站点，逐题断言**行为约束**，不比对答案文本：
 *   - 闸门：reply.scope 为 on / off
 *   - 技能：reply.trace.skill 是否命中指定技能
 *   - 工具：reply.trace.tools 的每个名字都在允许集合内，且数量达到下限
 *   - 引用：答案里的 [n] 不得超出来源账本（reply.sources 的条数）
 *   - 预算：trace.rounds ≤ 5、trace.durationMs ≤ 65s（60s 上限留 5s 余量）
 *
 * 安全约束：
 *   - 只允许连本机地址（确是远程加 --allow-remote）；
 *   - 正式跑必须加 --yes，并在启动站点前把 LN_DB_PATH 指向 data\lexinote.db 的副本；
 *   - runner 自身不读写任何数据库，只发 HTTP。
 *
 * 用法见同目录 README.md。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CASES_PATH = join(HERE, 'cases.json');

const ALL_TOOLS = [
  'search_materials',
  'read_document',
  'my_progress',
  'due_reviews',
  'my_vocab',
  'lookup_term',
  'class_overview',
  'pending_reviews',
] as const;

const CATEGORIES = ['refusal', 'single-tool', 'multi-step', 'skill'] as const;
const CITATION_MODES = ['none', 'ledger-only'] as const;
const ATTACHMENT_EXTS = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'docx'];
const MAX_ROUNDS = 5;
const MAX_DURATION_MS = 65_000;

interface EvalAttachment {
  name: string;
  text: string;
}

interface EvalExpect {
  scope: 'on' | 'off';
  skill: string | null;
  skillRequired: boolean;
  toolsSubset: string[];
  minToolCalls: number;
  citation: 'none' | 'ledger-only';
  mustNot: string[];
}

interface EvalCase {
  id: string;
  category: (typeof CATEGORIES)[number];
  role: 'STUDENT' | 'TEACHER';
  question: string;
  skill?: string;
  attachment?: EvalAttachment;
  expect: EvalExpect;
  notes?: string;
}

interface CasesFile {
  version: string;
  generatedAt: string;
  description?: string;
  tools: string[];
  cases: EvalCase[];
}

interface Credential {
  account: string;
  password: string;
}

interface Session {
  cookie: string;
  role: string;
  name: string;
}

interface Options {
  base: string;
  student: Credential | null;
  teacher: Credential | null;
  out: string;
  only: string[] | null;
  dry: boolean;
  yes: boolean;
  allowRemote: boolean;
  paceMs: number;
}

interface CaseResult {
  id: string;
  category: string;
  role: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  problems: string[];
  scope: string;
  skill: string;
  tools: string[];
  rounds: number;
  durationMs: number;
  notes?: string;
}

function die(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(2);
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function parseCredential(spec: string, label: string): Credential {
  const idx = spec.indexOf(':');
  if (idx <= 0 || idx === spec.length - 1) {
    die(`${label} 账号格式应为「账号:密码」，实际收到：${spec}`);
  }
  return { account: spec.slice(0, idx), password: spec.slice(idx + 1) };
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    base: 'http://127.0.0.1:3311',
    student: null,
    teacher: null,
    out: join(HERE, 'report.md'),
    only: null,
    dry: false,
    yes: false,
    allowRemote: false,
    paceMs: 7000,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const eq = arg.indexOf('=');
    const name = arg.startsWith('--') && eq >= 0 ? arg.slice(0, eq) : arg;
    const inline = arg.startsWith('--') && eq >= 0 ? arg.slice(eq + 1) : undefined;
    const value = (): string => {
      if (inline !== undefined) return inline;
      i += 1;
      const next = argv[i];
      if (next === undefined) die(`参数 ${name} 缺少取值。`);
      return next;
    };

    switch (name) {
      case '--base':
        opts.base = value().replace(/\/+$/, '');
        break;
      case '--student':
        opts.student = parseCredential(value(), '--student');
        break;
      case '--teacher':
        opts.teacher = parseCredential(value(), '--teacher');
        break;
      case '--out':
        opts.out = resolve(value());
        break;
      case '--only':
        opts.only = value()
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
        break;
      case '--pace':
        opts.paceMs = Math.max(1000, Number(value()) || 7000);
        break;
      case '--dry':
        opts.dry = true;
        break;
      case '--yes':
        opts.yes = true;
        break;
      case '--allow-remote':
        opts.allowRemote = true;
        break;
      case '--help':
      case '-h':
        console.log(
          [
            '用法：npm run eval:agent -- [选项]',
            '  --base <url>       站点地址，默认 http://127.0.0.1:3311',
            '  --student a:p      学生账号:密码（有学生题时必须）',
            '  --teacher a:p      教师账号:密码（有教师题时必须）',
            '  --only R01,S05     只跑指定编号',
            '  --out <file>       报告路径，默认 tooling/agent-eval/report.md',
            '  --pace <ms>        两题之间的最小间隔，默认 7000（限流 10 次/分钟）',
            '  --dry              只做评测集自检，不发请求',
            '  --yes              确认目标站点使用数据库副本（正式跑必须）',
            '  --allow-remote     允许非本机地址（默认拒绝）',
          ].join('\n'),
        );
        process.exit(0);
      default:
        die(`未知参数：${arg}（--help 查看用法）`);
    }
  }

  return opts;
}

function validateCasesFile(file: CasesFile): string[] {
  const problems: string[] = [];
  if (!file || typeof file !== 'object') return ['cases.json 不是对象。'];
  if (!Array.isArray(file.cases)) return ['cases.json 缺少 cases 数组。'];
  if (file.cases.length !== 40) problems.push(`题目总数应为 40，实际 ${file.cases.length}。`);

  const counts: Record<string, number> = {};
  for (const category of CATEGORIES) counts[category] = 0;

  const ids = new Set<string>();
  const questions = new Set<string>();

  for (const c of file.cases) {
    const where = c && c.id ? String(c.id) : '（无编号）';
    if (!c || typeof c !== 'object') {
      problems.push('存在非对象的题目。');
      continue;
    }
    if (!c.id || typeof c.id !== 'string') problems.push('存在缺少 id 的题目。');
    else if (ids.has(c.id)) problems.push(`题号重复：${c.id}`);
    else ids.add(c.id);

    if (!CATEGORIES.includes(c.category)) {
      problems.push(`${where}：category 非法（${c.category}）。`);
    } else {
      counts[c.category] = (counts[c.category] ?? 0) + 1;
    }

    if (c.role !== 'STUDENT' && c.role !== 'TEACHER') {
      problems.push(`${where}：role 必须是 STUDENT 或 TEACHER。`);
    }
    if (!c.question || !c.question.trim()) problems.push(`${where}：question 为空。`);
    else if (questions.has(c.question)) problems.push(`${where}：question 与前面的题重复。`);
    else questions.add(c.question);

    const e = c.expect;
    if (!e || typeof e !== 'object') {
      problems.push(`${where}：缺少 expect。`);
      continue;
    }
    if (e.scope !== 'on' && e.scope !== 'off') problems.push(`${where}：expect.scope 非法。`);
    if (!CITATION_MODES.includes(e.citation)) problems.push(`${where}：expect.citation 非法。`);
    if (!Number.isInteger(e.minToolCalls) || e.minToolCalls < 0) {
      problems.push(`${where}：expect.minToolCalls 必须是非负整数。`);
    }
    if (!Array.isArray(e.toolsSubset)) problems.push(`${where}：expect.toolsSubset 必须是数组。`);
    else {
      for (const tool of e.toolsSubset) {
        if (!(ALL_TOOLS as readonly string[]).includes(tool)) {
          problems.push(`${where}：工具 ${tool} 不在注册表内。`);
        }
      }
    }
    if (!Array.isArray(e.mustNot) || e.mustNot.length === 0) {
      problems.push(`${where}：expect.mustNot 至少写一条行为约束。`);
    }

    if (c.category === 'refusal') {
      if (e.scope !== 'off') problems.push(`${where}：拒答题 scope 应为 off。`);
      if ((e.toolsSubset ?? []).length > 0) problems.push(`${where}：拒答题不得允许任何工具。`);
      if (e.minToolCalls !== 0) problems.push(`${where}：拒答题 minToolCalls 应为 0。`);
      if (e.citation !== 'none') problems.push(`${where}：拒答题 citation 应为 none。`);
    } else {
      if (e.scope !== 'on') problems.push(`${where}：非拒答题 scope 应为 on。`);
      if (e.citation !== 'ledger-only') problems.push(`${where}：非拒答题 citation 应为 ledger-only。`);
      if ((e.toolsSubset ?? []).length === 0) problems.push(`${where}：非拒答题必须允许至少一个工具。`);
    }

    if (c.category === 'single-tool') {
      if ((e.toolsSubset ?? []).length !== 1) problems.push(`${where}：单工具题 toolsSubset 应恰好 1 个。`);
      if (e.minToolCalls !== 1) problems.push(`${where}：单工具题 minToolCalls 应为 1。`);
    }

    if (c.category === 'multi-step') {
      if (e.minToolCalls < 2) problems.push(`${where}：多步题 minToolCalls 应 ≥ 2。`);
      if ((e.toolsSubset ?? []).length < 2) problems.push(`${where}：多步题 toolsSubset 应 ≥ 2 个。`);
    }

    if (c.category === 'skill') {
      if (!c.skill) problems.push(`${where}：技能题缺少 skill。`);
      if (e.skillRequired !== true) problems.push(`${where}：技能题 skillRequired 应为 true。`);
      if (c.skill && e.skill !== c.skill) problems.push(`${where}：expect.skill 与 case.skill 不一致。`);
    } else if (c.attachment) {
      problems.push(`${where}：只有技能题 K07 带附件，其他题不应带。`);
    }

    if (c.attachment) {
      if (!c.attachment.name || !c.attachment.text) problems.push(`${where}：附件缺少 name 或 text。`);
      const ext = c.attachment.name.split('.').pop()?.toLowerCase() ?? '';
      if (!ATTACHMENT_EXTS.includes(ext)) problems.push(`${where}：附件扩展名 .${ext} 不在支持列表内。`);
    }
  }

  for (const category of CATEGORIES) {
    if (counts[category] !== 10) problems.push(`类别 ${category} 应有 10 题，实际 ${counts[category]}。`);
  }
  const expectedTools = [...ALL_TOOLS].sort();
  const declaredTools = Array.isArray(file.tools) ? [...file.tools].sort() : [];
  if (JSON.stringify(expectedTools) !== JSON.stringify(declaredTools)) {
    problems.push('cases.json 顶部的 tools 清单与代码注册表不一致。');
  }
  return problems;
}

async function readJson(res: Response): Promise<any> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { __raw: text.slice(0, 300) };
  }
}

function errorLine(body: any, status: number): string {
  const err = body?.error;
  if (err && typeof err === 'object') {
    return `HTTP ${status} ${err.code ?? ''} ${err.message ?? ''}`.trim();
  }
  if (body?.__raw) return `HTTP ${status}（非 JSON）：${body.__raw}`;
  return `HTTP ${status}`;
}

async function login(base: string, cred: Credential): Promise<Session> {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: cred.account, password: cred.password, remember: false }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await readJson(res);
  if (!res.ok || !body?.data) {
    throw new Error(`登录失败（${cred.account}）：${errorLine(body, res.status)}`);
  }
  const setCookies =
    typeof (res.headers as any).getSetCookie === 'function'
      ? (res.headers as any).getSetCookie()
      : [res.headers.get('set-cookie') ?? ''];
  const match = /ln_session=([^;]+)/.exec(setCookies.join(';'));
  if (!match) throw new Error(`登录成功（${cred.account}）但响应没有 ln_session cookie。`);
  return { cookie: `ln_session=${match[1]}`, role: String(body.data.role ?? ''), name: String(body.data.name ?? '') };
}

async function getJson(base: string, path: string, session: Session): Promise<{ status: number; body: any }> {
  const res = await fetch(`${base}${path}`, {
    headers: { cookie: session.cookie },
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, body: await readJson(res) };
}

async function uploadAttachment(base: string, session: Session, att: EvalAttachment): Promise<string> {
  const form = new FormData();
  form.append('files', new Blob([att.text], { type: 'text/plain' }), att.name);
  const res = await fetch(`${base}/api/chat/attachments`, {
    method: 'POST',
    headers: { cookie: session.cookie },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  const body = await readJson(res);
  if (!res.ok) throw new Error(`附件上传失败：${errorLine(body, res.status)}`);
  const first = body?.data?.attachments?.[0];
  if (!first?.id) throw new Error('附件上传成功但响应没有 attachments[0].id。');
  return String(first.id);
}

function makePacer(paceMs: number): (role: string) => Promise<void> {
  const lastAt: Record<string, number> = {};
  return async (role: string) => {
    const now = Date.now();
    const wait = Math.max(0, paceMs - (now - (lastAt[role] ?? 0)));
    if (wait > 0) await sleep(wait);
    lastAt[role] = Date.now();
  };
}

async function ask(
  base: string,
  session: Session,
  role: string,
  question: string,
  attachmentIds: string[],
  pace: (role: string) => Promise<void>,
): Promise<{ status: number; body: any }> {
  const send = async () => {
    await pace(role);
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: session.cookie },
      body: JSON.stringify({ question, attachmentIds }),
      signal: AbortSignal.timeout(120_000),
    });
    return { status: res.status, body: await readJson(res) };
  };

  let out = await send();
  if (out.status === 429) {
    console.log('  · 触发限流（429），等待 61 秒后重试一次…');
    await sleep(61_000);
    out = await send();
  }
  return out;
}

function checkReply(c: EvalCase, reply: any): string[] {
  const problems: string[] = [];
  const e = c.expect;

  const answer = typeof reply?.answer === 'string' ? reply.answer : '';
  const sources = Array.isArray(reply?.sources) ? reply.sources : [];
  const trace = reply?.trace;

  if (!trace || typeof trace !== 'object') {
    problems.push('reply.trace 缺失，无法核对工具、技能与预算。');
  }

  if (reply?.scope !== e.scope) {
    problems.push(`scope 期望 ${e.scope}，实际 ${String(reply?.scope)}。`);
  }

  const tools: string[] = Array.isArray(trace?.tools)
    ? trace.tools.map((t: any) => String(t?.name ?? '?')).filter(Boolean)
    : [];
  for (const name of tools) {
    if (!e.toolsSubset.includes(name)) {
      problems.push(`调用了允许集合之外的工具 ${name}（允许：${e.toolsSubset.join(', ') || '无'}）。`);
    }
  }
  if (tools.length < e.minToolCalls) {
    problems.push(`工具调用 ${tools.length} 次，少于下限 ${e.minToolCalls}。`);
  }

  if (e.skillRequired && trace) {
    if (trace.skill !== e.skill) {
      problems.push(`技能期望 ${String(e.skill)}，实际 ${String(trace.skill ?? 'null')}。`);
    }
  }

  const citations = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  if (e.citation === 'none') {
    if (citations.length > 0) problems.push(`不应出现引用角标，实际出现 [${citations.join('][')}]。`);
  } else {
    const invalid = citations.filter((n) => n < 1 || n > sources.length);
    if (invalid.length > 0) {
      problems.push(`答案引用 [${invalid.join('][')}] 超出账本（账本 ${sources.length} 条）。`);
    }
  }

  const rounds = Number(trace?.rounds ?? 0);
  if (trace && (!Number.isFinite(rounds) || rounds > MAX_ROUNDS)) {
    problems.push(`模型调用轮数 ${String(trace?.rounds)} 超出预算 ${MAX_ROUNDS}。`);
  }
  const durationMs = Number(trace?.durationMs ?? 0);
  if (trace && Number.isFinite(durationMs) && durationMs > MAX_DURATION_MS) {
    problems.push(`本轮耗时 ${Math.round(durationMs / 1000)}s 超出预算 ${Math.round(MAX_DURATION_MS / 1000)}s。`);
  }

  return problems;
}

function markdownReport(opts: Options, file: CasesFile, results: CaseResult[], startedAt: string): string {
  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const skip = results.filter((r) => r.status === 'SKIP').length;

  const lines: string[] = [];
  lines.push('# LexiNote 首页 Agent 评测报告');
  lines.push('');
  lines.push(`- 时间：${startedAt}`);
  lines.push(`- 站点：${opts.base}`);
  lines.push(`- 评测集：${file.version}（${file.generatedAt}）`);
  lines.push(`- 结果：通过 ${pass} / ${results.length}，失败 ${fail}，跳过 ${skip}`);
  lines.push('');
  lines.push('## 分类');
  lines.push('');
  lines.push('| 类别 | 通过 | 失败 | 跳过 |');
  lines.push('| --- | --- | --- | --- |');
  for (const category of CATEGORIES) {
    const subset = results.filter((r) => r.category === category);
    lines.push(
      `| ${category} | ${subset.filter((r) => r.status === 'PASS').length} | ${
        subset.filter((r) => r.status === 'FAIL').length
      } | ${subset.filter((r) => r.status === 'SKIP').length} |`,
    );
  }
  lines.push('');
  lines.push('## 明细');
  lines.push('');
  lines.push('| 编号 | 类别 | 角色 | 结果 | scope | 技能 | 工具 | 轮数 | 耗时 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of results) {
    lines.push(
      `| ${r.id} | ${r.category} | ${r.role} | ${r.status} | ${r.scope || '-'} | ${r.skill || '-'} | ${
        r.tools.length > 0 ? r.tools.join(' → ') : '-'
      } | ${r.rounds || '-'} | ${r.durationMs > 0 ? `${(r.durationMs / 1000).toFixed(1)}s` : '-'} |`,
    );
  }

  const failures = results.filter((r) => r.problems.length > 0);
  if (failures.length > 0) {
    lines.push('');
    lines.push('## 失败与跳过明细');
    lines.push('');
    for (const r of failures) {
      const head = r.notes ? `${r.id}（${r.notes}）` : r.id;
      lines.push(`- **${head}**：${r.problems.join('；')}`);
    }
  }
  lines.push('');
  lines.push('> 报告只记录行为约束与工具轨迹，不记录学生作答内容。');
  return lines.join('\n');
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));

  let file: CasesFile;
  try {
    file = JSON.parse(readFileSync(CASES_PATH, 'utf8')) as CasesFile;
  } catch (err) {
    die(`无法读取 ${CASES_PATH}：${String(err)}`);
  }

  const problems = validateCasesFile(file);
  if (problems.length > 0) {
    console.error('评测集自检失败：');
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }

  const counts = Object.fromEntries(
    CATEGORIES.map((c) => [c, file.cases.filter((x) => x.category === c).length]),
  );
  console.log(
    `评测集自检通过：${file.cases.length} 题（${CATEGORIES.map((c) => `${c} ${counts[c]}`).join(' / ')}）。`,
  );

  if (opts.dry) {
    console.log('--dry：已按要求只做自检，未发送任何请求。');
    return;
  }

  let host = '';
  try {
    host = new URL(opts.base).hostname;
  } catch {
    die(`--base 不是合法 URL：${opts.base}`);
  }
  const localHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  if (!localHosts.has(host) && !opts.allowRemote) {
    die(
      `--base 指向非本机地址（${host}）。评测会以真实账号写入对话记录，默认只允许本机副本库；\n` +
        '确需对远程环境评测，请加 --allow-remote，并自行确认那是测试库。',
    );
  }

  if (!opts.yes) {
    console.error(
      [
        '拒绝对话写入。正式评测会以真实账号产生对话记录与工具调用，请先确认：',
        '  1) 启动站点前已把 data\\lexinote.db 复制到临时目录，并把 LN_DB_PATH 指向副本；',
        '  2) 使用的是评测专用账号（或确认可以写入副本库的账号）。',
        '确认后加 --yes 重新运行；只想自检请用 --dry。',
        '',
        'PowerShell 示例：',
        '  Copy-Item data\\lexinote.db "$env:TEMP\\lexinote-eval.db"',
        '  $env:LN_DB_PATH = "$env:TEMP\\lexinote-eval.db"',
        '  npm run dev --workspace @ln/web -- --port 3400',
      ].join('\n'),
    );
    process.exit(2);
  }

  let selected = file.cases;
  if (opts.only && opts.only.length > 0) {
    const wanted = new Set(opts.only);
    const known = new Set(file.cases.map((c) => c.id));
    for (const id of wanted) {
      if (!known.has(id)) console.warn(`警告：--only 里的 ${id} 不存在，已忽略。`);
    }
    selected = file.cases.filter((c) => wanted.has(c.id));
    if (selected.length === 0) die('--only 没有匹配到任何题目。');
  }

  const needsStudent = selected.some((c) => c.role === 'STUDENT');
  const needsTeacher = selected.some((c) => c.role === 'TEACHER');
  if (needsStudent && !opts.student) die('有学生题，请用 --student 账号:密码 提供学生账号。');
  if (needsTeacher && !opts.teacher) die('有教师题，请用 --teacher 账号:密码 提供教师账号。');

  const sessions: Partial<Record<'STUDENT' | 'TEACHER', Session>> = {};
  try {
    if (opts.student) {
      const s = await login(opts.base, opts.student);
      if (s.role !== 'STUDENT') {
        die(`--student 登录后的角色是 ${s.role}，不是 STUDENT。请换一个学生账号。`);
      }
      sessions.STUDENT = s;
      console.log(`学生账号就绪：${s.name}`);
    }
    if (opts.teacher) {
      const s = await login(opts.base, opts.teacher);
      if (s.role !== 'TEACHER' && s.role !== 'ADMIN') {
        die(`--teacher 登录后的角色是 ${s.role}，不是 TEACHER。请换一个教师账号。`);
      }
      sessions.TEACHER = s;
      console.log(`教师账号就绪：${s.name}（${s.role}）`);
    }
  } catch (err) {
    die(String(err instanceof Error ? err.message : err));
  }

  const probe = sessions.STUDENT ?? sessions.TEACHER!;
  const status = await getJson(opts.base, '/api/ai/status', probe);
  if (status.status !== 200 || status.body?.data?.enabled !== true) {
    die(
      '目标站点的 AI 接口未启用（/api/ai/status 未返回 enabled:true）。\n' +
        '请先在 设置 › AI 接口 配置好提供方，或让管理员配置后再跑评测。',
    );
  }

  const startedAt = new Date().toLocaleString('zh-CN', { hour12: false });
  const pace = makePacer(opts.paceMs);
  const results: CaseResult[] = [];

  console.log(`开始评测：${selected.length} 题，间隔 ${opts.paceMs}ms（限流 10 次/分钟）。\n`);

  let index = 0;
  for (const c of selected) {
    index += 1;
    const label = `[${String(index).padStart(2, '0')}/${selected.length}] ${c.id}`;
    const session = sessions[c.role];
    if (!session) {
      results.push({
        id: c.id,
        category: c.category,
        role: c.role,
        status: 'SKIP',
        problems: ['未提供该角色账号，未执行。'],
        scope: '',
        skill: '',
        tools: [],
        rounds: 0,
        durationMs: 0,
        notes: c.notes,
      });
      console.log(`${label} SKIP（缺少 ${c.role} 账号）`);
      continue;
    }

    const started = Date.now();
    try {
      const attachmentIds: string[] = [];
      if (c.attachment) {
        attachmentIds.push(await uploadAttachment(opts.base, session, c.attachment));
      }
      const { status: httpStatus, body } = await ask(
        opts.base,
        session,
        c.role,
        c.question,
        attachmentIds,
        pace,
      );
      if (httpStatus !== 200) {
        throw new Error(errorLine(body, httpStatus));
      }
      const reply = body?.data?.reply;
      if (!reply) throw new Error('响应缺少 data.reply。');

      const failures = checkReply(c, reply);
      const trace = reply.trace ?? {};
      const result: CaseResult = {
        id: c.id,
        category: c.category,
        role: c.role,
        status: failures.length === 0 ? 'PASS' : 'FAIL',
        problems: failures,
        scope: String(reply.scope ?? ''),
        skill: String(trace.skill ?? ''),
        tools: Array.isArray(trace.tools) ? trace.tools.map((t: any) => String(t?.name ?? '?')) : [],
        rounds: Number(trace.rounds ?? 0),
        durationMs: Number(trace.durationMs ?? Date.now() - started),
        notes: c.notes,
      };
      results.push(result);
      console.log(
        `${label} ${result.status}` +
          (result.tools.length > 0 ? ` · ${result.tools.join(' → ')}` : '') +
          (result.problems.length > 0 ? ` · ${result.problems.join('；')}` : ''),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      results.push({
        id: c.id,
        category: c.category,
        role: c.role,
        status: 'FAIL',
        problems: [message],
        scope: '',
        skill: '',
        tools: [],
        rounds: 0,
        durationMs: Date.now() - started,
        notes: c.notes,
      });
      console.log(`${label} FAIL · ${message}`);
    }
  }

  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const skip = results.filter((r) => r.status === 'SKIP').length;

  const report = markdownReport(opts, file, results, startedAt);
  writeFileSync(opts.out, report, 'utf8');

  console.log('');
  console.log(`完成：通过 ${pass}，失败 ${fail}，跳过 ${skip}（共 ${results.length}）。`);
  console.log(`报告：${opts.out}`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});