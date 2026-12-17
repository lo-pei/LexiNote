import { z } from 'zod';
import { guard, parseBody, requireRole, requireUser } from '@/server/http';
import { resetAccountPassword } from '@/server/modules/accounts';

export const dynamic = 'force-dynamic';

const schema = z.object({
  userId: z.string().trim().min(1, '缺少要重置的账号。'),
});

/**
 * POST /api/admin/accounts/reset-password
 *
 * 重置为一条随机临时口令并回传明文一次；库里只存散列。
 * 被重置者旧会话立即失效，下次登录会被引导改密。
 */
export async function POST(request: Request) {
  return guard(async () => {
    const user = await requireUser();
    requireRole(user, 'TEACHER', 'ADMIN');
    const body = await request.json().catch(() => null);
    const { userId } = parseBody(schema, body);
    return resetAccountPassword(user, userId);
  });
}