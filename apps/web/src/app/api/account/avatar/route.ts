import { z } from 'zod';
import { badRequest, guard, parseBody, requireUser } from '@/server/http';
import { getDb, nowIso } from '@/server/db';

export const dynamic = 'force-dynamic';

/**
 * 账号头像（设置 › 账号）。
 *
 * 前端先把图片裁成 256×256 的方形（canvas 居中裁切后压成 jpeg/webp），
 * 以 data URL 提交；服务端只做三件事：校验格式、再卡一道体积、落库。
 * 不入文件系统——桌面版的数据全在 SQLite 一处，备份与导出不会漏掉头像。
 *
 * 256×256 的 jpeg 通常在 15–40KB，256KB 的上限只防意外（比如别处绕过前端直接 POST）。
 * 头像不参与权限判断，因此不进 JWT；getSessionUser 每次请求从库里读。
 */

const MAX_BYTES = 256 * 1024;
const DATA_URL = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

const schema = z.object({
  avatar: z.string().min(1, '没有收到图片。').max(MAX_BYTES * 2, '图片太大，请先压缩到 256KB 以内。'),
});

export async function POST(request: Request) {
  return guard(async () => {
    const user = await requireUser();
    const body = parseBody(schema, await request.json().catch(() => null));

    const match = DATA_URL.exec(body.avatar);
    if (!match) throw badRequest('只支持 PNG、JPEG、WebP 图片。', 'avatar');
    const bytes = Buffer.byteLength(match[2] ?? '', 'base64');
    if (bytes > MAX_BYTES) throw badRequest('图片太大，请先压缩到 256KB 以内。', 'avatar');

    const now = nowIso();
    getDb().run('UPDATE users SET avatar = ?, updated_at = ? WHERE id = ?', body.avatar, now, user.id);
    return { avatar: body.avatar };
  });
}

export async function DELETE() {
  return guard(async () => {
    const user = await requireUser();
    const now = nowIso();
    getDb().run('UPDATE users SET avatar = NULL, updated_at = ? WHERE id = ?', now, user.id);
    return { avatar: null };
  });
}