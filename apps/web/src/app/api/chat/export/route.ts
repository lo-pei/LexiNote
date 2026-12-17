import { guard, requireUser } from '@/server/http';
import { listMessages, listThreads } from '@/server/modules/chat';

export const dynamic = 'force-dynamic';

/**
 * 导出本人的全部对话（设置 › 数据）。
 *
 * 只包含本人会话与消息；附件正文不在导出里（它可能含课程材料），
 * 需要时由 `chat_attachments` 单独取。前端拿到 JSON 后自行触发下载，
 * 服务端不生成文件，避免在安装目录里堆积临时文件。
 */
export async function GET() {
  return guard(async () => {
    const user = await requireUser();
    const threads = listThreads(user.id).map((thread) => ({
      ...thread,
      messages: listMessages(user.id, thread.id),
    }));
    return {
      exportedAt: new Date().toISOString(),
      user: { id: user.id, name: user.name },
      threads,
    };
  });
}