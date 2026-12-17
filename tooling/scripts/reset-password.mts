/**
 * 重置账号口令（维护者兜底用）。
 *
 * 平台上学生可以在「设置 → 账号」自助改密，教师也能在「账号管理」里重置学生口令；
 * 本脚本用于两种接口都够不着的场合：管理员口令遗忘、服务起不来、
 * 或需要在一台没有页面入口的机器上直接操库。
 * 口令必须以 scrypt 散列入库，因此不能直接 UPDATE 一句明文。
 *
 * 用法：
 *   npx tsx tooling/scripts/reset-password.mts <学号/工号> <新口令>
 *   npx tsx tooling/scripts/reset-password.mts 26320001 "新的口令Abc123"
 *
 * 口令规则与注册一致：≥8 位、≥ 两类字符、不等于学号、不在弱口令表内。
 * 校验不通过的会被拒绝，避免把演示口令 lexinote 重新写回去。
 * 与页面上的重置不同，这里不置「临时口令」标记——操作者已掌握该口令，由本人改密即可。
 */
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { hashPassword, passwordProblem } from '../../packages/utils/src/password.ts';

const [loginNo, password] = process.argv.slice(2);

if (!loginNo || !password) {
  console.error('用法：npx tsx tooling/scripts/reset-password.mts <学号/工号> <新口令>');
  process.exit(1);
}

const dbPath = path.resolve('data', 'lexinote.db');
const db = new DatabaseSync(dbPath);

const row = db
  .prepare('SELECT id, login_no, name, role FROM users WHERE lower(login_no) = lower(?)')
  .get(loginNo) as { id: string; login_no: string; name: string; role: string } | undefined;

if (!row) {
  console.error(`没有这个账号：${loginNo}`);
  console.error('可选账号：');
  for (const u of db.prepare('SELECT login_no, name, role FROM users ORDER BY role, login_no').all() as {
    login_no: string;
    name: string;
    role: string;
  }[]) {
    console.error(`  ${u.login_no.padEnd(10)} ${u.role.padEnd(8)} ${u.name}`);
  }
  db.close();
  process.exit(1);
}

const problem = passwordProblem(password, loginNo, row.name);
if (problem) {
  console.error(`口令不合规：${problem}`);
  db.close();
  process.exit(1);
}

// 老库可能还没经过服务端的增量迁移：缺列就直接补上（DDL 与 db.ts 的 migrate() 保持一致）
const cols = new Set(
  (db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name),
);
if (!cols.has('password_changed_at')) db.exec('ALTER TABLE users ADD COLUMN password_changed_at TEXT');
if (!cols.has('must_change_password')) {
  db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
}

const now = new Date().toISOString();
db.prepare(
  'UPDATE users SET password_hash = ?, password_changed_at = ?, must_change_password = 0, updated_at = ? WHERE id = ?',
).run(hashPassword(password), now, now, row.id);
db.close();

console.log(`已重置：${row.login_no ?? loginNo}（${row.name} / ${row.role}）`);
console.log('下次登录即生效，无需重启服务。');
