import { z } from 'zod';
import { HttpError, guard, parseBody, requireUser } from '@/server/http';
import { deleteThread, findThread, listMessages, renameThread } from '@/server/modules/chat';

export const dynamic = 'force-dynamic';

interface Ctx {
  params: { id: string };
}

const patchSchema = z.object({
  title: z.string().trim().min(1, '标题不能为空。').max(60, '标题最多 60 个字。'),
});

/** 打开一段历史对话 */
export async function GET(_request: Request, { params }: Ctx) {
  return guard(async () => {
    const user = await requireUser();
    const thread = findThread(user.id, params.id);
    if (!thread) throw new HttpError(404, 'NOT_FOUND', '这段对话不存在或已删除。');
    return { thread, messages: listMessages(user.id, params.id) };
  });
}

/** 重命名 */
export async function PATCH(request: Request, { params }: Ctx) {
  return guard(async () => {
    const user = await requireUser();
    if (!findThread(user.id, params.id)) throw new HttpError(404, 'NOT_FOUND', '这段对话不存在或已删除。');
    const body = parseBody(patchSchema, await request.json().catch(() => null));
    renameThread(user.id, params.id, body.title);
    return { ok: true };
  });
}

/** 删除；消息与附件引用一并清掉，不做软删除 */
export async function DELETE(_request: Request, { params }: Ctx) {
  return guard(async () => {
    const user = await requireUser();
    deleteThread(user.id, params.id);
    return { ok: true };
  });
}
