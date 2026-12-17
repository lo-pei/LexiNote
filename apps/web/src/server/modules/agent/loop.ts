import type { SessionUser } from '@ln/types';
import { checkCitations, needsCitationNotice, screenQuestion } from '@ln/utils';
import { parseSkillMentions, skillLabel } from '@/lib/skill-mentions';
import { getDb, nowIso } from '../../db';
import { getProvider, logEvent, parseJsonLoose, type ChatMessage } from '../ai/provider';
import {
  agentGateMessages,
  agentRewriteMessages,
  agentSystemPrompt,
  qaSystemPrompt,
  type SkillUsePrompt,
} from '../ai/prompts';
import { historyTurns, readPrefs, verbosityBudget, type ThinkingLevel, type UserPrefs } from '../prefs';
import { listChatSkills, loadChatSkill, type ChatSkill } from './skills';
import { canUseTool, executeTool, renderToolCatalog, SourceLedger, toolSpecsFor } from './tools';
import type { AgentTrace, ChatSource } from './types';

/**
 * 有界工具循环（方案 §3.1–3.3）。
 *
 * 一次提问的顺序（自主模式）：
 *   ① 闸门：一次廉价调用，判相关性、选技能、给首轮工具与检索词；
 *   ② 循环：模型 ⇄ 只读工具，模型调用次数随思考强度 2–6 次，墙钟 60s，最后一跳禁用工具；
 *   ③ 终答校验：越界 [n] 重写一次，仍失败就去角标并在文末说明；
 *   ④ 回传答案、来源与轨迹，由路由落库。
 *
 * 「仅问答」模式走另一条路：不进闸门、不调工具、不标角标，单轮直答——
 * 这是用户在输入区明确选的模式，不是降级。
 *
 * 预算写在代码里，不靠提示词自觉：
 * - 最后一轮不传 tools（原生协议）或在提示里禁止 action=tool（JSON 协议）；
 * - 单轮工具调用最多 3 只，超出部分丢弃；
 * - 协议探测失败（TOOLS_UNSUPPORTED）当场切 JSON 回退，并记住这台部署的选择。
 *
 * 降级三态沿用旧契约：model = 模型作答；offline = 模型失败但有本地证据可给；
 * local = 没调模型（预筛、空提问）。页面与日志都依赖这三个值。
 */

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentResult {
  scope: 'on' | 'off';
  retrieved: boolean;
  engine: 'model' | 'offline' | 'local';
  answer: string;
  sources: ChatSource[];
  trace: AgentTrace;
}

/** 一条消息最多带多少字，避免把整篇课文贴进来 */
const MAX_QUESTION = 1_000;
/** 单份附件进上下文的上限 */
const ATTACHMENT_CHARS = 6_000;
/** 墙钟软顶：超过后本轮改为最后一跳，不再给工具 */
const SOFT_BUDGET_MS = 45_000;
/** 墙钟硬顶：超过后不再发起新的模型调用，用已有证据降级 */
const HARD_BUDGET_MS = 55_000;
/** 单轮最多执行几只工具 */
const MAX_TOOLS_PER_ROUND = 3;

/**
 * 思考强度：轮数、单步 token、输出预算与温度一起调。
 * 只调其中一项会失衡——加轮数却不加单步 token，模型会在半截处被迫收尾。
 */
interface ThinkingProfile {
  temperature: number;
  maxLoopCalls: number;
  stepMaxTokens: number;
  budgetScale: number;
}

const THINKING_PROFILES: Record<ThinkingLevel, ThinkingProfile> = {
  low: { temperature: 0.1, maxLoopCalls: 2, stepMaxTokens: 600, budgetScale: 0.75 },
  standard: { temperature: 0.2, maxLoopCalls: 4, stepMaxTokens: 800, budgetScale: 1 },
  high: { temperature: 0.3, maxLoopCalls: 6, stepMaxTokens: 1_000, budgetScale: 1.35 },
};

/** 一条 @ 技能标签解析出来的指令：技能正文 + 它划定的文字 */
interface SkillDirective {
  skill: ChatSkill;
  targets: string[];
}

/* ── 协议选择（app_settings 一项，管理员可强制）──────────────── */

const PROTOCOL_KEY = 'agent.tool_protocol';

function readProtocol(): 'native' | 'json' {
  try {
    const row = getDb().get<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', PROTOCOL_KEY);
    return row?.value === 'json' ? 'json' : 'native';
  } catch {
    return 'native';
  }
}

function rememberProtocol(protocol: 'native' | 'json'): void {
  try {
    getDb().run(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      PROTOCOL_KEY,
      protocol,
      nowIso(),
    );
  } catch (error) {
    // 记不住就下次再探一次，不影响本轮
    console.warn('[agent] 协议选择写入失败', error);
  }
}

/* ── 失败话术 ───────────────────────────────────────────────── */

/** 401 让人重填密钥，429 让人等一分钟，TIMEOUT 让人查网络——三者不能都说「去点测试连接」 */
export function planFailureText(code: string): string {
  if (code === 'HTTP_401' || code === 'HTTP_403') {
    return '模型拒绝了这次请求，通常是密钥失效或没有该模型的权限。到「设置 › AI 接口」重新填一次密钥即可。';
  }
  if (code === 'HTTP_404') {
    return '模型地址不对：接口返回 404。到「设置 › AI 接口」核对 Base URL 与模型名是否匹配。';
  }
  if (code === 'HTTP_429') {
    return '调用太频繁，供应商限流了。等一分钟再发一次即可。';
  }
  if (code.startsWith('HTTP_5')) {
    return '模型服务方暂时不可用（服务端错误）。过几分钟再试，不用改配置。';
  }
  if (code === 'TIMEOUT') {
    return '模型 15 秒内没有返回。可能是网络或代理问题，稍后再发一次；连续出现就检查部署机的出网情况。';
  }
  if (code === 'BUSY') {
    return '同时提问的人有点多，这次没排上队。等十几秒再发一次。';
  }
  if (code === 'NETWORK') {
    return '连不上模型服务，检查部署机的网络与代理设置。';
  }
  if (code === 'EMPTY') {
    return '模型返回了空内容。稍后再发一次；如果反复出现，换一个模型名试试。';
  }
  return '模型这次没有响应。请到设置页的「AI 接口」点一次「测试连接」，确认密钥与 Base URL 是否可用。';
}

/** 终答失败时的降级：手上有多少本机证据就交多少，绝不只回一句「出错了」 */
function offlineAnswer(sources: ChatSource[], error: string): string {
  const blocks: string[] = [`模型这次没有响应（${error || 'UNKNOWN'}）。`];
  if (sources.length) {
    const lines = sources.slice(0, 4).map((item, index) => `${index + 1}. ${item.title}（${item.label}）`);
    blocks.push(
      [`站内找到 ${sources.length} 份可能相关的材料：`, ...lines, '点下面的出处可以直接打开正文。'].join('\n'),
    );
  } else {
    blocks.push('稍后再发一次；也可以在右下角用全局搜索直接查课件、笔记、教材与英文法律。');
  }
  return blocks.join('\n\n');
}

/* ── 消息组装 ───────────────────────────────────────────────── */

interface Prepared {
  question: string;
  history: ChatTurn[];
  attachments: { name: string; text: string }[];
  user: SessionUser;
  threadId?: string;
  prefs: UserPrefs;
}

function initialMessages(
  system: string,
  input: Prepared,
): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: 'system', content: system }];
  for (const turn of input.history) {
    if (turn.content.trim()) messages.push({ role: turn.role, content: turn.content });
  }
  const parts: string[] = [];
  if (input.attachments.length) {
    parts.push(
      input.attachments.map((item) => `【上传的材料】《${item.name}》\n${item.text}`).join('\n\n'),
    );
  }
  parts.push(`用户问题：${input.question || '（只有附件，没有提问）'}`);
  messages.push({ role: 'user', content: parts.join('\n\n') });
  return messages;
}

function parseArgs(raw: string): Record<string, unknown> {
  const parsed = parseJsonLoose<Record<string, unknown>>(raw);
  if (parsed && typeof parsed === 'object') return parsed;
  try {
    const direct = JSON.parse(raw) as unknown;
    return direct && typeof direct === 'object' ? (direct as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const summarize = (value: string, max = 80): string => value.replace(/\s+/g, ' ').trim().slice(0, max);

/* ── 主流程 ───────────────────────────────────────────────── */

export async function runAgent(input: {
  question: string;
  history: ChatTurn[];
  user: SessionUser;
  attachments?: { name: string; text: string }[];
  threadId?: string;
  /** 旧版整条点选（一个技能管整条消息）；新界面改用正文里的 @标签，这里仅作兼容 */
  skill?: string;
}): Promise<AgentResult> {
  const startedAt = Date.now();
  const prefs = readPrefs(input.user.id);
  const thinking = THINKING_PROFILES[prefs.chat.thinking];
  const budget = prefs.chat.verbosity;
  // 与系统提示共用同一处定义（prefs.verbosityBudget），避免预算与提示各说各话
  const outputBudget = Math.round(verbosityBudget(budget).maxTokens * thinking.budgetScale);

  // @标签：每个技能只作用于它划定的文字；标签摘掉后的正文才是「用户问题」。
  // 解析放在服务端做：正文里可能引用了用户自己的技能名，目录以服务端为准。
  const directory = listChatSkills(input.user);
  const rawQuestion = input.question.trim().slice(0, MAX_QUESTION);
  const mention = parseSkillMentions(rawQuestion, directory);
  const prepared: Prepared = {
    question: mention.cleaned,
    history: input.history.slice(-historyTurns(prefs)),
    attachments: (input.attachments ?? []).map((item) => ({
      name: item.name,
      text: item.text.slice(0, ATTACHMENT_CHARS),
    })),
    user: input.user,
    threadId: input.threadId,
    prefs,
  };
  const hasAttachments = prepared.attachments.length > 0;

  const skillUses: SkillDirective[] = [];
  for (const name of mention.used) {
    const loaded = loadChatSkill(input.user, name);
    if (!loaded) continue;
    const targets = mention.segments
      .filter((segment) => segment.skill === name && segment.text)
      .map((segment) => segment.text);
    skillUses.push({ skill: loaded, targets });
  }
  if (!skillUses.length && input.skill?.trim()) {
    const legacy = loadChatSkill(input.user, input.skill.trim());
    if (legacy) skillUses.push({ skill: legacy, targets: [] });
  }

  const trace: AgentTrace = {
    rounds: 0,
    protocol: readProtocol(),
    skill: skillUses.length ? skillUses.map((use) => skillLabel(use.skill.name)).join(' + ') : null,
    queries: [],
    tools: [],
    durationMs: 0,
    mode: prefs.chat.mode,
  };

  const finish = (result: Omit<AgentResult, 'trace'>): AgentResult => {
    trace.durationMs = Date.now() - startedAt;
    return { ...result, trace };
  };

  /* ① 空提问与零信息量预筛：一次模型调用都不花 */
  if (!prepared.question && !hasAttachments) {
    return finish({
      scope: 'on',
      retrieved: false,
      engine: 'local',
      answer: '想问点什么？比如「马伯里诉麦迪逊案确立了什么原则」，或者「合同法里的 consideration 怎么理解」。',
      sources: [],
    });
  }

  if (!hasAttachments) {
    const screen = screenQuestion(prepared.question);
    if (screen.blocked) {
      logEvent({
        task: 'CHAT_SCREEN',
        userId: prepared.user.id,
        refId: prepared.threadId,
        detail: { kind: screen.kind, chars: prepared.question.length, attachments: 0 },
      });
      return finish({ scope: 'on', retrieved: false, engine: 'local', answer: screen.reply, sources: [] });
    }
  }

  const provider = getProvider();
  if (!provider) throw new Error('AI_NOT_CONFIGURED');

  /* ② 仅问答：用户明确选了「只回答、不执行」。单轮直答，不闸门、不工具、不角标。
     这是偏好里的显式选择，不是能力降级；所以照常落库、照常算失败话术。 */
  if (prefs.chat.mode === 'qa') {
    let qaError = '';
    const answer = await provider.complete(
      initialMessages(
        qaSystemPrompt({
          role: prepared.user.role,
          verbosity: budget,
          thinking: prefs.chat.thinking,
          attachments: hasAttachments,
          skills: skillUses.map((use) => ({
            name: skillLabel(use.skill.name),
            body: use.skill.body,
            targets: use.targets,
          })),
        }),
        prepared,
      ),
      {
        task: 'CHAT_ANSWER',
        userId: prepared.user.id,
        refId: prepared.threadId,
        temperature: thinking.temperature,
        maxTokens: outputBudget,
        onError: (code) => {
          qaError = code;
        },
        detail: { mode: 'qa', thinking: prefs.chat.thinking, skills: skillUses.length },
      },
    );
    trace.rounds += 1;
    const trimmed = answer?.trim() ?? '';
    return finish({
      scope: 'on',
      retrieved: false,
      engine: trimmed ? 'model' : 'offline',
      answer: trimmed || planFailureText(qaError),
      sources: [],
    });
  }

  /* ③ 闸门：判相关性、补技能、给首轮提示。
     正文里已用 @ 标了技能的：闸门只在标出的范围里判相关性与工具，不替用户换技能；
     没标过才让闸门从整份目录里挑一个（沿用旧行为）。 */
  let gateError = '';
  const gateSkills = skillUses.length ? skillUses.map((use) => use.skill) : directory;
  const availableTools = toolSpecsFor(prepared.user, { attachments: hasAttachments }).map((spec) => spec.function.name);
  const rawGate = await provider.complete(
    agentGateMessages({
      question: prepared.question || '（只有附件，没有提问）',
      history: prepared.history,
      attachments: prepared.attachments.map((item) => ({ name: item.name, chars: item.text.length })),
      skills: gateSkills.map((skill) => ({ name: skill.name, description: skill.description })),
      tools: availableTools,
    }),
    {
      task: 'CHAT_PLAN',
      userId: prepared.user.id,
      refId: prepared.threadId,
      temperature: 0,
      maxTokens: 400,
      json: true,
      onError: (code) => {
        gateError = code;
      },
      detail: { hop: 'gate', skills: gateSkills.length, tools: availableTools.length, attachments: prepared.attachments.length },
    },
  );
  trace.rounds += 1;

  const plan = parseJsonLoose<{
    scope?: string;
    reason?: string;
    refuse?: string;
    skill?: unknown;
    tools?: unknown;
    queries?: unknown;
  }>(rawGate);
  if (!plan) {
    return finish({
      scope: 'on',
      retrieved: false,
      engine: 'offline',
      answer: planFailureText(gateError),
      sources: [],
    });
  }

  const scope: 'on' | 'off' = plan.scope === 'off' ? 'off' : 'on';
  trace.gateReason = typeof plan.reason === 'string' ? plan.reason.slice(0, 80) : '';

  /* ④ 无关：到此为止，不碰数据库，也不执行任何工具 */
  if (scope === 'off') {
    const refuse = typeof plan.refuse === 'string' ? plan.refuse.trim() : '';
    logEvent({
      task: 'CHAT_REFUSE',
      userId: prepared.user.id,
      refId: prepared.threadId,
      detail: { gateReason: trace.gateReason, history: prepared.history.length },
    });
    return finish({
      scope: 'off',
      retrieved: false,
      engine: 'model',
      answer:
        refuse ||
        '这个问题不在法律英语学习的范围里，我帮不上忙。你可以问我课文、术语、判例、法条，或者怎么安排精读与复习。',
      sources: [],
    });
  }

  /* 服务端白名单：@ 标出的技能与闸门补选的技能都必须来自已启用目录。
     用户标过的优先；闸门只在用户一个都没标时才补选一个。 */
  const chosen: SkillDirective[] = [...skillUses];
  if (!chosen.length && typeof plan.skill === 'string' && plan.skill.trim()) {
    const auto = loadChatSkill(prepared.user, plan.skill.trim());
    if (auto) chosen.push({ skill: auto, targets: [] });
  }
  trace.skill = chosen.length ? chosen.map((use) => skillLabel(use.skill.name)).join(' + ') : null;

  // 用户技能只能用它自己声明的共享工具；多个 @ 技能取并集；没声明工具时不额外收窄。
  // 这一层在提示（目录/tools 声明）、闸门筛选与执行三处同时生效，缺任何一处都能被绕过。
  const userSkills = chosen.filter((use) => use.skill.kind === 'USER');
  const skillOnly =
    userSkills.length > 0 &&
    userSkills.length === chosen.length &&
    userSkills.every((use) => use.skill.tools.length > 0)
      ? [...new Set(userSkills.flatMap((use) => use.skill.tools))].filter((name) => canUseTool(name, prepared.user))
      : undefined;
  const gateTools = Array.isArray(plan.tools)
    ? plan.tools
        .filter((item): item is string => typeof item === 'string')
        .filter((name) => availableTools.includes(name) && canUseTool(name, prepared.user, skillOnly))
        .slice(0, 3)
    : [];
  const gateQueries = !hasAttachments && Array.isArray(plan.queries)
    ? plan.queries
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 60))
        .slice(0, 3)
    : [];
  trace.queries = gateQueries;

  const ledger = new SourceLedger();
  const toolContext = {
    user: prepared.user,
    ledger,
    attachments: hasAttachments,
    dailyReviewCap: prepared.prefs.study.dailyReviewCap,
    only: skillOnly,
  };
  const toolCatalog = renderToolCatalog(prepared.user, { attachments: hasAttachments, only: skillOnly });
  const skillPrompts = (): SkillUsePrompt[] =>
    chosen.map((use) => ({ name: skillLabel(use.skill.name), body: use.skill.body, targets: use.targets }));

  const systemFor = (finalStep: boolean): string =>
    agentSystemPrompt({
      role: prepared.user.role,
      skills: skillPrompts(),
      verbosity: budget,
      thinking: prefs.chat.thinking,
      attachments: hasAttachments,
      protocol: trace.protocol,
      toolCatalog,
      gateTools,
      gateQueries,
      finalStep,
    });

  let messages = initialMessages(systemFor(false), prepared);
  let finalAnswer = '';
  let lastError = '';
  let usedCalls = 0;
  let rebuiltForJson = false;

  /* ⑤ 工具循环 */
  while (usedCalls < thinking.maxLoopCalls) {
    if (Date.now() - startedAt >= HARD_BUDGET_MS) break;

    const finalStep = usedCalls === thinking.maxLoopCalls - 1 || Date.now() - startedAt >= SOFT_BUDGET_MS;
    // 最后一跳重新组装系统提示，并在原生协议下不传 tools
    messages[0] = { role: 'system', content: systemFor(finalStep) };

    usedCalls += 1;
    trace.rounds += 1;
    const callStarted = Date.now();

    if (trace.protocol === 'native') {
      const res = await provider.chat(messages, {
        task: 'CHAT_STEP',
        userId: prepared.user.id,
        refId: prepared.threadId,
        temperature: thinking.temperature,
        maxTokens: finalStep ? outputBudget : thinking.stepMaxTokens,
        tools: finalStep
          ? undefined
          : toolSpecsFor(prepared.user, { attachments: hasAttachments, only: skillOnly }),
        onError: (code) => {
          lastError = code;
        },
        detail: {
          hop: 'loop',
          round: usedCalls,
          protocol: 'native',
          final: finalStep,
          tools: trace.tools.length,
        },
      });

      if (!res) {
        // 首次探测到上游不认原生 tools：切 JSON 回退，重建上下文继续
        if (lastError === 'TOOLS_UNSUPPORTED' && !finalStep && !rebuiltForJson) {
          trace.protocol = 'json';
          rememberProtocol('json');
          messages = initialMessages(systemFor(false), prepared);
          rebuiltForJson = true;
          continue;
        }
        break;
      }

      if (res.toolCalls.length && !finalStep) {
        const calls = res.toolCalls.slice(0, MAX_TOOLS_PER_ROUND);
        messages.push({ role: 'assistant', content: res.content, tool_calls: calls });
        for (const call of calls) {
          const toolStarted = Date.now();
          const args = parseArgs(call.function.arguments);
          const outcome = executeTool(call.function.name, args, toolContext);
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            name: call.function.name,
            content: outcome.ok ? outcome.text : `工具调用失败：${outcome.text}`,
          });
          trace.tools.push({
            name: call.function.name,
            args: summarize(call.function.arguments),
            ms: Date.now() - toolStarted,
            ok: outcome.ok,
            note: summarize(outcome.text),
            round: usedCalls,
          });
        }
        continue;
      }

      finalAnswer = res.content.trim();
      break;
    }

    /* JSON 回退协议：每轮一个动作对象，工具结果以 user 消息送回 */
    const res = await provider.chat(messages, {
      task: 'CHAT_STEP',
      userId: prepared.user.id,
      refId: prepared.threadId,
      temperature: thinking.temperature,
      maxTokens: finalStep ? outputBudget : thinking.stepMaxTokens,
      onError: (code) => {
        lastError = code;
      },
      detail: {
        hop: 'loop',
        round: usedCalls,
        protocol: 'json',
        final: finalStep,
        tools: trace.tools.length,
      },
    });
    if (!res) break;

    const action = parseJsonLoose<{ action?: string; tool?: string; args?: unknown; answer?: string }>(res.content);
    const wantsTool =
      !finalStep && action?.action === 'tool' && typeof action.tool === 'string' && action.tool.trim().length > 0;

    if (wantsTool) {
      const toolName = action!.tool!.trim();
      messages.push({ role: 'assistant', content: res.content });
      const toolStarted = Date.now();
      const outcome = executeTool(toolName, action!.args, toolContext);
      messages.push({
        role: 'user',
        content: `【工具结果：${toolName}】\n${outcome.ok ? outcome.text : `工具调用失败：${outcome.text}`}`,
      });
      trace.tools.push({
        name: toolName,
        args: summarize(typeof action!.args === 'string' ? action!.args : JSON.stringify(action!.args ?? {})),
        ms: Date.now() - toolStarted,
        ok: outcome.ok,
        note: summarize(outcome.text),
        round: usedCalls,
      });
      continue;
    }

    const actionAnswer =
      action?.action === 'answer' && typeof action.answer === 'string' ? action.answer.trim() : '';
    // 终答轮仍要求工具时不能把 JSON 原样给学生：取不到正文就视为失败
    finalAnswer = actionAnswer || (action?.action === 'tool' ? '' : res.content.trim());
    break;
  }

  /* ⑥ 终答校验与降级 */
  if (!finalAnswer) {
    return finish({
      scope: 'on',
      retrieved: ledger.sources.length > 0,
      engine: 'offline',
      answer: offlineAnswer(ledger.sources, lastError),
      sources: ledger.sources,
    });
  }

  let cited = checkCitations(finalAnswer, ledger.sources.length);

  // 还有预算与时间就重写一次；重写同样算一次模型调用
  if (
    cited.invalid.length > 0 &&
    usedCalls < thinking.maxLoopCalls &&
    Date.now() - startedAt < SOFT_BUDGET_MS + 5_000
  ) {
    usedCalls += 1;
    trace.rounds += 1;
    let rewriteError = '';
    const rewritten = await provider.chat(
      agentRewriteMessages({
        draft: finalAnswer,
        sources: ledger.sources.map((source, index) => ({ no: index + 1, title: source.title })),
        invalid: cited.invalid,
      }),
      {
        task: 'CHAT_STEP',
        userId: prepared.user.id,
        refId: prepared.threadId,
        temperature: 0,
        maxTokens: outputBudget,
        onError: (code) => {
          rewriteError = code;
        },
        detail: { hop: 'rewrite', invalid: cited.invalid.length, error: rewriteError || undefined },
      },
    );
    if (rewritten?.content.trim()) {
      finalAnswer = rewritten.content.trim();
      cited = checkCitations(finalAnswer, ledger.sources.length);
    }
  }

  const notice = ledger.sources.length
    ? '（本轮标注的出处编号在站内没有对应资料，已隐去。）'
    : '（本轮回答没有可引用的站内出处，标注的编号已隐去。）';
  const answer = needsCitationNotice(cited) ? `${cited.text}\n\n${notice}` : cited.text;

  return finish({
    scope: 'on',
    retrieved: ledger.sources.length > 0,
    engine: 'model',
    answer,
    sources: ledger.sources,
  });
}