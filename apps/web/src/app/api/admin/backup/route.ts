import { guard, requireRole, requireUser } from '@/server/http';
import { createBackup } from '@/server/modules/backup';

export const dynamic = 'force-dynamic';
// 在线备份走原生 sqlite，必须在 Node 运行时（而不是 edge）里跑
export const runtime = 'nodejs';

/** POST /api/admin/backup —— 立即生成一份完整备份 */
export async function POST() {
  return guard(async () => {
    const user = await requireUser();
    requireRole(user, 'TEACHER', 'ADMIN');
    return createBackup();
  });
}