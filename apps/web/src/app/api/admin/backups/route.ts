import { guard, requireRole, requireUser } from '@/server/http';
import { listBackups } from '@/server/modules/backup';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/admin/backups —— 备份文件列表（新→旧） */
export async function GET() {
  return guard(async () => {
    const user = await requireUser();
    requireRole(user, 'TEACHER', 'ADMIN');
    return { backups: listBackups() };
  });
}