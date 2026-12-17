/**
 * 登录限流单测。
 *
 * 规则本身很短，但「什么时候锁、锁多久、成功后是否清零、
 * 窗口外的旧失败算不算数」这四件事各错一次，就是四种事故：
 * 锁不住（暴力破解）、误锁（正确密码也进不来）、
 * 锁永久（再也进不来）、旧账不清（一天里零星输错几次就被锁）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkLoginAllowed,
  clearLoginFailures,
  LOGIN_LOCK_MS,
  LOGIN_WINDOW_MS,
  loginGuardKey,
  recordLoginFailure,
  resetLoginGuard,
} from '../../apps/web/src/server/login-guard.ts';

test('窗口内输错四次仍放行', () => {
  resetLoginGuard();
  const key = '26320001|1.2.3.4';
  const now = 1_700_000_000_000;
  for (let i = 0; i < 4; i += 1) recordLoginFailure(key, now + i * 1000);
  assert.deepEqual(checkLoginAllowed(key, now + 10_000), { allowed: true });
});

test('第五次失败即锁定，且提示分钟数', () => {
  resetLoginGuard();
  const key = '26320001|1.2.3.4';
  const now = 1_700_000_000_000;
  for (let i = 0; i < 5; i += 1) recordLoginFailure(key, now + i * 1000);
  const gate = checkLoginAllowed(key, now + 10_000);
  assert.equal(gate.allowed, false);
  if (!gate.allowed) assert.ok(gate.retryMinutes >= 14 && gate.retryMinutes <= 15);
});

test('锁定期满后恢复放行', () => {
  resetLoginGuard();
  const key = '26320001|1.2.3.4';
  const now = 1_700_000_000_000;
  for (let i = 0; i < 5; i += 1) recordLoginFailure(key, now + i * 1000);
  assert.equal(checkLoginAllowed(key, now + LOGIN_LOCK_MS + 20_000).allowed, true);
});

test('登录成功后清账，之前的失败不再累计', () => {
  resetLoginGuard();
  const key = '26320001|1.2.3.4';
  const now = 1_700_000_000_000;
  for (let i = 0; i < 4; i += 1) recordLoginFailure(key, now + i * 1000);
  clearLoginFailures(key);
  // 再来四次，若旧账没清，这次就会触发锁定
  for (let i = 0; i < 4; i += 1) recordLoginFailure(key, now + 60_000 + i * 1000);
  assert.equal(checkLoginAllowed(key, now + 70_000).allowed, true);
});

test('窗口之外的旧失败不累计', () => {
  resetLoginGuard();
  const key = '26320001|1.2.3.4';
  const now = 1_700_000_000_000;
  for (let i = 0; i < 4; i += 1) recordLoginFailure(key, now + i * 1000);
  recordLoginFailure(key, now + LOGIN_WINDOW_MS + 60_000);
  assert.equal(checkLoginAllowed(key, now + LOGIN_WINDOW_MS + 61_000).allowed, true);
});

test('不同账号或不同地址分开计数', () => {
  resetLoginGuard();
  const now = 1_700_000_000_000;
  for (let i = 0; i < 5; i += 1) recordLoginFailure('26320001|1.2.3.4', now + i * 1000);
  assert.equal(checkLoginAllowed('26320001|1.2.3.4', now + 10_000).allowed, false);
  assert.equal(checkLoginAllowed('26320002|1.2.3.4', now + 10_000).allowed, true);
  assert.equal(checkLoginAllowed('26320001|5.6.7.8', now + 10_000).allowed, true);
});

test('限流键取转发头的第一个地址，账号不分大小写', () => {
  const request = new Request('http://localhost/api/auth/login', {
    headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
  });
  assert.equal(loginGuardKey(' T202601 ', request), 't202601|203.0.113.9');

  const local = new Request('http://localhost/api/auth/login');
  assert.equal(loginGuardKey('T202601', local), 't202601|local');
});