import { z } from 'zod';
import { badRequest, guard, parseBody, requireUser } from '@/server/http';
import { createThread, deleteAllThreads, listThreads } from '@/server/modules/chat';

export const dynamic = 'force-dynamic';

const schema = z.object({
  title: z.string().trim().max(60).optional(),
});

/** 会话列表：按最近更新倒序，带消息数与最后一问的片段 */
export async function GET() {
  return guard(async () => {
    const user = await requireUser();
    return { threads: listThreads(user.id) };
  });
}

/** 新建空会话；不带标题时叫「新对话」，首问后自动换成问题内容 */
export async function POST(request: Request) {
  return guard(async () => {
    const user = await requireUser();
    const body = parseBody(schema, await request.json().catch(() => ({})));
    return { thread: createThread(user.id, body.title) };
  });
}

/**
 * 清空本人的全部会话（设置 › 数据）。
 * 必须显式带 `?all=1`：这个端点没有「删一条」的语义，
 * 误发一个不带参数的 DELETE 不该把历史全清掉。
 */
export async function DELETE(request: Request) {
  return guard(async () => {
    const user = await requireUser();
    const all = new URL(request.url).searchParams.get('all');
    if (all !== '1') throw badRequest('清空会话需要显式带上 ?all=1。');
    return { deleted: deleteAllThreads(user.id) };
  });
}
