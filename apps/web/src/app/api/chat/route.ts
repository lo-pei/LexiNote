import { z } from 'zod';
import { HttpError, guard, parseBody, requireUser } from '@/server/http';
import { askAssistant, type ChatTurn } from '@/server/modules/assistant';
import { getProvider } from '@/server/modules/ai/provider';
import {
  ATTACHMENT_MAX_COUNT,
  appendMessage,
  createThread,
  ensureTitle,
  findAttachments,
  findThread,
  listMessages,
} from '@/server/modules/chat';

export const dynamic = 'force-dynamic';
/** 闸门 1 次 + 工具循环最多 4 次，单次请求给足 60 秒；超时由 provider 与循环预算收敛 */
export const maxDuration = 60;

/** 每人每分钟最多触发几次对话（方案 §3.9）。进程内计数，重启即清零，够用 */
const RATE_LIMIT_PER_MINUTE = 10;
const rateHits = new Map<string, number[]>();

function takeRateToken(userId: string): boolean {
  const now = Date.now();
  const recent = (rateHits.get(userId) ?? []).filter((stamp) => now - stamp < 60_000);
  if (recent.length >= RATE_LIMIT_PER_MINUTE) {
    rateHits.set(userId, recent);
    return false;
  }
  recent.push(now);
  rateHits.set(userId, recent);
  // 顺手清掉过期账号，避免 Map 无限长
  if (rateHits.size > 500) {
    for (const [key, stamps] of rateHits) {
      if (!stamps.some((stamp) => now - stamp < 60_000)) rateHits.delete(key);
    }
  }
  return true;
}

const schema = z.object({
  /** 首次提问可以不传，服务端建一条会话并把 id 带回来 */
  threadId: z.string().trim().max(64).optional(),
  question: z.string().trim().max(1000).default(''),
  attachmentIds: z.array(z.string().trim().min(1)).max(ATTACHMENT_MAX_COUNT).default([]),
  /** 输入区点选的技能；名字须在本人启用目录里，服务端还要再校验一次 */
  skill: z.string().trim().max(64).optional(),
});

/**
 * 对话式首页。
 *
 * POST 而非 GET：一次调用会触发闸门与工具循环（最多 5 次模型调用），
 * 不该被缓存或预取。相关性判断、取料与引用校验全在服务端做，
 * 前端只拿最终答案、出处与「本次经过」。
 *
 * 历史**从数据库读**，不再由前端回传：既然会话已经落库，
 * 前端那份数组只用于渲染，拿它当上下文等于把记忆的真相交给浏览器。
 *
 * 未配置模型时返回 412 —— 页面本身照常可访问（读文、检索、复习都不受影响），
 * 只有这个发送动作不可用；412 是服务端防御，界面会在入口处就地提示。
 */
export async function POST(request: Request) {
  return guard(async () => {
    const user = await requireUser();
    if (!getProvider()) {
      throw new HttpError(412, 'AI_NOT_CONFIGURED', '还没有选择模型：点输入框右下角的模型按钮，选一家供应商并填入 API Key 即可。');
    }
    if (!takeRateToken(user.id)) {
      throw new HttpError(429, 'RATE_LIMITED', '提问太频繁了，等一分钟再发。');
    }

    const body = parseBody(schema, await request.json().catch(() => null));
    const question = body.question.trim();
    const attachments = findAttachments(user.id, body.attachmentIds);
    if (!question && !attachments.length) throw new HttpError(400, 'BAD_REQUEST', '请先输入问题或上传材料。');

    // 会话：没有就建，有就校验归属（不能借别人的 id 往里写）
    let threadId = body.threadId?.trim() ?? '';
    if (threadId) {
      if (!findThread(user.id, threadId)) throw new HttpError(404, 'NOT_FOUND', '这段对话不存在或已删除。');
    } else {
      threadId = createThread(user.id).id;
    }
    const title = ensureTitle(user.id, threadId, question || attachments[0]?.name || '上传材料');

    // 历史在写入本条之前取，避免把当前问题重复当成上下文
    const history: ChatTurn[] = listMessages(user.id, threadId).map((item) => ({
      role: item.role,
      content: item.content,
    }));

    const asked = appendMessage(threadId, {
      role: 'user',
      content: question || '（上传了材料）',
      sources: [],
      engine: null,
      scope: null,
      attachments: attachments.map((item) => ({ id: item.id, name: item.name })),
      trace: null,
    });

    const reply = await askAssistant({
      question,
      history,
      user,
      attachments: attachments.map((item) => ({ name: item.name, text: item.text })),
      // 各跳模型调用都带上会话 id：ai_task_log 才能把同一段对话的闸门、循环、
      // 重写串起来，否则排查「这一问为什么没查资料」只能按时间猜。
      threadId,
      skill: body.skill,
    });

    const answered = appendMessage(threadId, {
      role: 'assistant',
      content: reply.answer,
      sources: reply.sources,
      engine: reply.engine,
      scope: reply.scope,
      attachments: [],
      // 轨迹随消息落库：刷新页面后「本次经过」仍可展开，不依赖前端内存
      trace: reply.trace,
    });

    return {
      thread: { id: threadId, title },
      reply,
      userMessage: asked,
      assistantMessage: answered,
    };
  });
}
