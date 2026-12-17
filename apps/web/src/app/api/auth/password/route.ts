import { cookies } from 'next/headers';
import { z } from 'zod';
import { passwordProblem } from '@ln/utils/password';
import {
  hashPassword,
  readSessionToken,
  REMEMBER_SECONDS,
  SESSION_COOKIE,
  SESSION_SECONDS,
  sessionCookieOptions,
  signSession,
  verifyPassword,
} from '@/server/auth';
import { getDb, nowIso } from '@/server/db';
import { badRequest, guard, parseBody, requireUser, unauthorized } from '@/server/http';

export const dynamic = 'force-dynamic';

const schema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码。').max(200),
  newPassword: z.string().min(1, '请输入新密码。').max(200),
});

export async function POST(request: Request) {
  let freshToken: string | null = null;
  let freshMaxAge: number | undefined;

  const response = await guard(async () => {
    const user = await requireUser();
    const body = await request.json().catch(() => null);
    const { currentPassword, newPassword } = parseBody(schema, body);

    const row = getDb().get<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = ?',
      user.id,
    );
    if (!row) throw unauthorized();

    if (!verifyPassword(currentPassword, row.password_hash)) {
      throw badRequest('当前密码不正确。', 'currentPassword');
    }
    if (newPassword === currentPassword) {
      throw badRequest('新密码不能与当前密码相同。', 'newPassword');
    }
    const problem = passwordProblem(newPassword, user.loginNo, user.name);
    if (problem) throw badRequest(problem, 'newPassword');

    const now = nowIso();
    getDb().run(
      `UPDATE users
          SET password_hash = ?, password_changed_at = ?, must_change_password = 0, updated_at = ?
        WHERE id = ?`,
      hashPassword(newPassword),
      now,
      now,
      user.id,
    );

    // 改密后原地续签会话：时长档位（记住 / 不记住）保持不变，
    // 而其他设备上更早签发的会话会因为在 getSessionUser 里对不上 password_changed_at 而失效。
    const payload = await readSessionToken(cookies().get(SESSION_COOKIE)?.value);
    const lifetime =
      payload?.issuedAt != null && payload.expiresAt != null
        ? payload.expiresAt - payload.issuedAt
        : SESSION_SECONDS;
    const remember = lifetime > SESSION_SECONDS + 60;
    freshToken = await signSession(user, remember ? REMEMBER_SECONDS : SESSION_SECONDS);
    freshMaxAge = remember ? REMEMBER_SECONDS : undefined;
    return { ok: true as const };
  });

  if (freshToken) {
    response.cookies.set(SESSION_COOKIE, freshToken, sessionCookieOptions(freshMaxAge));
  }
  return response;
}