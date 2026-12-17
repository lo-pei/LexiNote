import { cookies } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import type { Role, SessionUser } from '@ln/types';
import { initialsOf } from '@ln/utils';
import { getDb, parseJson } from './db';

const COOKIE = 'ln_session';

/**
 * 会话签名密钥。
 *
 * 开发环境允许退回默认值；生产环境不配置 JWT_SECRET 就直接抛错（fail fast），
 * 而不是悄悄用一个公开在源码里的默认串——那等于任何人都能伪造管理员会话。
 * 桌面版没有「部署配置」这一步，由桌面壳生成随机密钥写进 data/jwt-secret 再注进环境变量。
 *
 * 惰性求值是有意的：`next build` 以 NODE_ENV=production 运行且没有 JWT_SECRET，
 * 构建期若在模块顶层校验，构建本身就会失败；而构建并不会签任何 token。
 */
const DEV_SECRET = 'lexinote-dev-secret-do-not-use-in-production-0001';
const MIN_SECRET_LENGTH = 16;
let cachedSecret: Uint8Array | null = null;

function sessionSecret(): Uint8Array {
  if (cachedSecret) return cachedSecret;
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && configured.length >= MIN_SECRET_LENGTH) {
    cachedSecret = new TextEncoder().encode(configured);
    return cachedSecret;
  }
  if (process.env.NODE_ENV === 'production' && process.env.LN_ALLOW_DEFAULT_SECRET !== '1') {
    throw new Error(
      configured
        ? `JWT_SECRET 长度不足 ${MIN_SECRET_LENGTH} 个字符：会话签名密钥太短。`
        : '生产环境未设置 JWT_SECRET：拒绝使用源码默认密钥签发会话，请配置至少 16 个字符的随机串。',
    );
  }
  if (configured) {
    console.warn(`[auth] JWT_SECRET 长度不足 ${MIN_SECRET_LENGTH} 个字符，开发环境暂用默认密钥。`);
  }
  cachedSecret = new TextEncoder().encode(DEV_SECRET);
  return cachedSecret;
}

/** 勾选「记住登录」后的会话时长：30 天免登录 */
export const REMEMBER_SECONDS = 60 * 60 * 24 * 30;
/** 不勾选时为浏览器会话期（实际由 JWT 兜底 12 小时） */
export const SESSION_SECONDS = 60 * 60 * 12;

export { hashPassword, verifyPassword } from '@ln/utils/password';

/* ── 会话 ───────────────────────────────────────────────── */

export interface SessionPayload {
  sub: string;
  role: Role;
  name: string;
  loginNo: string;
  email: string | null;
  /** 签发时间（秒），用于改密后收回旧会话 */
  issuedAt: number | null;
  /** 过期时间（秒），改密重签时按原时长续签 */
  expiresAt: number | null;
}

/** 按给定时长签一张会话票（秒）。登录与改密重签都走这里，两处行为保持一致。 */
export async function signSession(user: SessionUser, seconds: number): Promise<string> {
  return new SignJWT({
    role: user.role,
    name: user.name,
    loginNo: user.loginNo,
    email: user.email,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${seconds}s`)
    .sign(sessionSecret());
}

export async function createSession(user: SessionUser, remember = true): Promise<string> {
  return signSession(user, remember ? REMEMBER_SECONDS : SESSION_SECONDS);
}

export async function readSessionToken(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, sessionSecret());
    if (!payload.sub) return null;
    return {
      sub: payload.sub,
      role: (payload.role as Role) ?? 'STUDENT',
      name: String(payload.name ?? ''),
      loginNo: String(payload.loginNo ?? ''),
      email: payload.email ? String(payload.email) : null,
      issuedAt: typeof payload.iat === 'number' ? payload.iat : null,
      expiresAt: typeof payload.exp === 'number' ? payload.exp : null,
    };
  } catch {
    return null;
  }
}

/** 服务端读取当前用户（前端隐藏按钮不构成安全边界） */
export async function getSessionUser(): Promise<SessionUser | null> {
  const token = cookies().get(COOKIE)?.value;
  const payload = await readSessionToken(token);
  if (!payload) return null;
  const row = getDb().get<{
    id: string;
    login_no: string;
    email: string | null;
    name: string;
    role: Role;
    avatar: string | null;
    password_changed_at: string | null;
    must_change_password: number;
  }>(
    `SELECT id, login_no, email, name, role, avatar, password_changed_at, must_change_password
     FROM users WHERE id = ?`,
    payload.sub,
  );
  if (!row) return null;

  // 改密即收回旧会话：签发时间早于口令变更时间的 token 一律视为失效。
  // 比较秒级 iat 时留 1 秒容差——改密后当场重签的 token 与变更时间常落在同一秒。
  if (row.password_changed_at && payload.issuedAt !== null) {
    const changedMs = Date.parse(row.password_changed_at);
    if (Number.isFinite(changedMs) && changedMs - payload.issuedAt * 1000 > 1000) return null;
  }

  return {
    id: row.id,
    loginNo: row.login_no,
    email: row.email,
    name: row.name,
    role: row.role,
    initials: initialsOf(row.name),
    avatar: row.avatar ?? null,
    ...(row.must_change_password ? { mustChangePassword: true } : {}),
  };
}

export const SESSION_COOKIE = COOKIE;

/**
 * 不传 maxAge 时写出的是「浏览器会话 cookie」——关掉浏览器即失效；
 * 传了就按持久 cookie 处理，对应登录页的「记住我」。
 */
export function sessionCookieOptions(maxAge?: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    /**
     * 生产环境默认要求 Secure（只走 HTTPS）。
     *
     * 但桌面版是 `http://127.0.0.1:3311`，同进程内跑着 Next 的 production 构建，
     * 浏览器对 http 页面上的 Secure cookie 一律丢弃 —— 表现为「登录接口返回 200，
     * 但下一个请求又被弹回登录页」。所以桌面壳会用 LN_COOKIE_INSECURE=1 显式豁免，
     * 把安全性交给「只监听回环地址」这件事本身（服务绑 127.0.0.1，外部不可达）。
     */
    secure:
      process.env.NODE_ENV === 'production' &&
      process.env.LN_COOKIE_INSECURE !== '1',
    path: '/',
    ...(maxAge ? { maxAge } : {}),
  };
}

export function decodeRoles(value: unknown): Role[] {
  return parseJson<Role[]>(value, ['TEACHER', 'STUDENT']);
}