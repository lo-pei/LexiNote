import fs from 'node:fs';
import { Readable } from 'node:stream';
import { HttpError, requireRole, requireUser } from '@/server/http';
import { resolveBackup } from '@/server/modules/backup';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/admin/backups/<文件名> —— 下载备份。
 *
 * 这是唯一一个不走 { data, error, meta } 信封的响应：它返回二进制附件本身。
 * 文件名先过白名单正则再拼路径，download 语义由 Content-Disposition 给出。
 */
export async function GET(_request: Request, { params }: { params: { name: string } }) {
  try {
    const user = await requireUser();
    requireRole(user, 'TEACHER', 'ADMIN');
    const file = resolveBackup(params.name);
    const stream = Readable.toWeb(fs.createReadStream(file)) as unknown as ReadableStream;
    return new Response(stream, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="${params.name}"`,
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    if (error instanceof HttpError) {
      return Response.json(
        { data: null, error: { code: error.code, message: error.message }, meta: {} },
        { status: error.status },
      );
    }
    console.error('[backup] download failed', error);
    return Response.json(
      { data: null, error: { code: 'INTERNAL', message: '下载失败，请重试。' }, meta: {} },
      { status: 500 },
    );
  }
}