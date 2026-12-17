import { guard, requireRole, requireUser } from '@/server/http';
import { listAccounts } from '@/server/modules/accounts';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/accounts?q=
 *
 * 教师只拿到自己班里的学生；管理员拿到全部账号。
 * 学生名单天然就是教师的职能范围，不做分页，上限 100 条并支持按姓名/学号检索。
 */
export async function GET(request: Request) {
  return guard(async () => {
    const user = await requireUser();
    requireRole(user, 'TEACHER', 'ADMIN');
    const q = new URL(request.url).searchParams.get('q') ?? '';
    return { accounts: listAccounts(user, q) };
  });
}