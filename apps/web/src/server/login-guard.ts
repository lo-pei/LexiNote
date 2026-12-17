/**
 * 登录失败限流（进程内）。
 *
 * 目的只有一个：让「拿学号字典一个个试弱口令」在时间上不划算。
 * 规则按「账号 + 来源地址」计：15 分钟内失败 5 次，锁 15 分钟。
 *
 * 为什么是内存而不是数据库：
 * - 本平台是单实例部署（学校一台机器 / 桌面版本机一条回环连接），进程内足够；
 * - 计数本身没有长期价值，重启清零可以接受，反而免去了一张只增不减的表；
 * - AI 供应商限流已在 `server/modules/ai/provider.ts` 里用同一模式实现，两处一致。
 *
 * 所有函数都接受 now 参数，单元测试不必等真实的 15 分钟。
 */

export const LOGIN_WINDOW_MS = 15 * 60_000;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MS = 15 * 60_000;
/** Map 的软上限：超过就顺手清一遍过期条目，防止被随机账号撑爆内存 */
const PRUNE_THRESHOLD = 5_000;

interface Entry {
  /** 窗口内的失败时间戳（毫秒） */
  failures: number[];
  /** 锁定截止时间（毫秒），0 表示未锁定 */
  lockedUntil: number;
}

const entries = new Map<string, Entry>();

/**
 * 限流键：账号（小写）+ 来源地址。
 *
 * 只按账号锁会被人随手拿全班学号把别人锁死；只按 IP 锁则一个出口的整个机房
 * 会互相牵连。两者组合后，同一台机器猜同一个账号才会触发锁定。
 * 取不到来源地址时（纯本机部署）退化为 'local'——单机场景本来也区分不出更多。
 */
export function loginGuardKey(account: string, request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip =
    forwarded?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'local';
  return `${account.trim().toLowerCase()}|${ip}`;
}

export type LoginGate =
  | { allowed: true }
  | { allowed: false; retryMinutes: number };

/** 放行判断。锁定中的请求在验证口令之前就该被挡下。 */
export function checkLoginAllowed(key: string, now = Date.now()): LoginGate {
  const entry = entries.get(key);
  if (!entry || entry.lockedUntil <= now) return { allowed: true };
  return { allowed: false, retryMinutes: Math.max(1, Math.ceil((entry.lockedUntil - now) / 60_000)) };
}

/** 记一次失败；达到阈值即锁定，并把窗口清空，解禁后重新计数。 */
export function recordLoginFailure(key: string, now = Date.now()): void {
  if (entries.size > PRUNE_THRESHOLD) prune(now);
  const entry = entries.get(key) ?? { failures: [], lockedUntil: 0 };
  entry.failures = entry.failures.filter((at) => now - at < LOGIN_WINDOW_MS);
  entry.failures.push(now);
  if (entry.failures.length >= LOGIN_MAX_FAILURES) {
    entry.lockedUntil = now + LOGIN_LOCK_MS;
    entry.failures = [];
  }
  entries.set(key, entry);
}

/** 登录成功后清账：之前输错过几次都不再计较。 */
export function clearLoginFailures(key: string): void {
  entries.delete(key);
}

function prune(now: number): void {
  for (const [key, entry] of entries) {
    const staleLock = entry.lockedUntil !== 0 && entry.lockedUntil <= now;
    const staleFailures = entry.failures.every((at) => now - at >= LOGIN_WINDOW_MS);
    if (entry.lockedUntil === 0 && staleFailures) entries.delete(key);
    else if (staleLock) entries.delete(key);
  }
}

/** 仅测试用：清空全部计数 */
export function resetLoginGuard(): void {
  entries.clear();
}