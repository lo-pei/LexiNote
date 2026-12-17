import { randomInt } from 'node:crypto';
import type { JoinResult, SessionUser } from '@ln/types';
import { initialsOf } from '@ln/utils';
import { hashPassword, passwordProblem } from '@ln/utils/password';
import { getDb } from '../db';
import { badRequest, forbidden, HttpError, notFound } from '../http';
import { joinByCode, acceptInvite } from './classes';

const uid = (p: string) => `${p}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

export interface RegisterInput {
  loginNo: string;
  name: string;
  password: string;
  /** 可选：注册时直接凭班级码入班 */
  classCode?: string | null;
  /** 可选：从邀请链接进入注册时携带 */
  inviteToken?: string | null;
}

export interface RegisterResult {
  user: SessionUser;
  join: JoinResult | null;
  /** 入班失败时的软提示：账号已经建好，不让一个打错的班级码把注册整段作废 */
  joinWarning: string | null;
}

export function registerStudent(input: RegisterInput): RegisterResult {
  const db = getDb();
  const loginNo = input.loginNo.trim().toUpperCase();
  const name = input.name.trim();

  if (!/^[A-Z0-9_-]{4,20}$/.test(loginNo)) {
    throw badRequest('学号应为 4–20 位字母或数字，教师请填工号。', 'loginNo');
  }
  if (name.length < 2 || name.length > 24) {
    throw badRequest('姓名请填 2–24 个字。', 'name');
  }

  const problem = passwordProblem(input.password, loginNo, name);
  if (problem) throw badRequest(problem, 'password');

  const exists = db.get<{ id: string }>(
    'SELECT id FROM users WHERE lower(login_no) = lower(?)',
    loginNo,
  );
  if (exists) throw badRequest('这个学号已经注册过了，直接登录即可。', 'loginNo');

  const id = uid('usr');
  const iso = new Date().toISOString();
  db.run(
    `INSERT INTO users (id, login_no, email, name, role, password_hash, created_at, updated_at)
     VALUES (?, ?, NULL, ?, 'STUDENT', ?, ?, ?)`,
    id,
    loginNo,
    name,
    hashPassword(input.password),
    iso,
    iso,
  );

  // 新用户默认给一个自建词表，避免第一次点「加入生词本」时无处可落；
  // 内置的「法律英语单词本」由 listWordbooks 首次访问时补上。
  db.run(
    `INSERT INTO wordbooks (id, user_id, name, kind, description, created_at) VALUES (?, ?, '自定义单词本', 'CUSTOM', '随堂标注自动收进这里', ?)`,
    uid('wb'),
    id,
    iso,
  );

  const user: SessionUser = {
    id,
    loginNo,
    email: null,
    name,
    role: 'STUDENT',
    initials: initialsOf(name),
    avatar: null,
  };

  let join: JoinResult | null = null;
  let joinWarning: string | null = null;

  if (input.inviteToken) {
    try {
      join = acceptInvite(user, input.inviteToken.trim());
    } catch (error) {
      joinWarning =
        error instanceof HttpError ? error.message : '邀请链接暂时无法使用，登录后可在「班级」页重新加入。';
    }
  } else if (input.classCode?.trim()) {
    try {
      join = joinByCode(user, input.classCode);
    } catch (error) {
      joinWarning =
        error instanceof HttpError ? error.message : '班级码暂时无法核验，登录后可在「班级」页重新加入。';
    }
  }

  return { user, join, joinWarning };
}

/** 注册成功后给客户的账号提示语，登录页直接复用 */
export const PASSWORD_ADVICE =
  '请勿使用与学校统一身份认证、教务系统相同的密码。这个系统是独立部署的，一旦与校内密码复用，任何一处泄露都会连带影响你的成绩与个人信息。';

/* ── 账号管理（教师 / 管理员） ───────────────────────────────
   学生忘记口令时不必再找维护者跑脚本：教师在「账号管理」里重置，
   系统生成一条临时口令，本人登录后自行改密（改密即收回其他设备上的会话）。
   教师只能看见、只能重置自己班里学生的口令；管理员跨班，但不能重置自己。 */

export interface AccountSummary {
  id: string;
  loginNo: string;
  name: string;
  role: SessionUser['role'];
  lastLoginAt: string | null;
  /** 口令是教师重置的临时口令，本人还没改 */
  mustChangePassword: boolean;
  /** 教师视角：该学生在我带的哪些班里；管理员视角为空数组 */
  classNames: string[];
}

export interface ResetPasswordResult {
  userId: string;
  loginNo: string;
  name: string;
  tempPassword: string;
}

const ACCOUNT_LIMIT = 100;

export function listAccounts(actor: SessionUser, rawQuery: string): AccountSummary[] {
  if (actor.role !== 'TEACHER' && actor.role !== 'ADMIN') {
    throw forbidden('只有教师与管理员可以管理账号。');
  }
  const db = getDb();
  const q = rawQuery.trim().slice(0, 60);
  const like = `%${q}%`;

  if (actor.role === 'ADMIN') {
    const rows = db.all<{
      id: string;
      login_no: string;
      name: string;
      role: SessionUser['role'];
      last_login_at: string | null;
      must_change_password: number;
    }>(
      `SELECT id, login_no, name, role, last_login_at, must_change_password
         FROM users
        WHERE (? = '' OR name LIKE ? OR login_no LIKE ?)
        ORDER BY CASE role WHEN 'ADMIN' THEN 0 WHEN 'TEACHER' THEN 1 ELSE 2 END, login_no
        LIMIT ${ACCOUNT_LIMIT}`,
      q,
      like,
      like,
    );
    return rows.map((row) => ({
      id: row.id,
      loginNo: row.login_no,
      name: row.name,
      role: row.role,
      lastLoginAt: row.last_login_at,
      mustChangePassword: Boolean(row.must_change_password),
      classNames: [],
    }));
  }

  const rows = db.all<{
    id: string;
    login_no: string;
    name: string;
    role: SessionUser['role'];
    last_login_at: string | null;
    must_change_password: number;
    class_names: string | null;
  }>(
    `SELECT u.id, u.login_no, u.name, u.role, u.last_login_at, u.must_change_password,
            GROUP_CONCAT(DISTINCT c.name) AS class_names
       FROM users u
       JOIN class_members m ON m.user_id = u.id
       JOIN classes c ON c.id = m.class_id
      WHERE c.teacher_id = ?
        AND (? = '' OR u.name LIKE ? OR u.login_no LIKE ?)
      GROUP BY u.id, u.login_no, u.name, u.role, u.last_login_at, u.must_change_password
      ORDER BY u.login_no
      LIMIT ${ACCOUNT_LIMIT}`,
    actor.id,
    q,
    like,
    like,
  );
  return rows.map((row) => ({
    id: row.id,
    loginNo: row.login_no,
    name: row.name,
    role: row.role,
    lastLoginAt: row.last_login_at,
    mustChangePassword: Boolean(row.must_change_password),
    classNames: row.class_names ? row.class_names.split(',') : [],
  }));
}

/** 临时口令的字符集：去掉 0/O/1/l/I 等易混字符，避免口头转述时念错 */
const TEMP_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';

const pickChar = () => TEMP_ALPHABET.charAt(randomInt(TEMP_ALPHABET.length));

function makeTempPassword(loginNo: string, name: string): string {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const body = Array.from({ length: 10 }, pickChar).join('');
    // 前缀 + 随机串 + 末位数字：保证同时含字母与数字，过 passwordProblem 的「两类字符」
    const candidate = `Ln${body}${randomInt(10)}`;
    if (!passwordProblem(candidate, loginNo, name)) return candidate;
  }
  throw new HttpError(500, 'INTERNAL', '临时口令生成失败，请重试。');
}

export function resetAccountPassword(actor: SessionUser, userId: string): ResetPasswordResult {
  if (actor.role !== 'TEACHER' && actor.role !== 'ADMIN') {
    throw forbidden('只有教师与管理员可以重置口令。');
  }
  const db = getDb();
  const target = db.get<{ id: string; login_no: string; name: string; role: SessionUser['role'] }>(
    'SELECT id, login_no, name, role FROM users WHERE id = ?',
    userId,
  );
  if (!target) throw notFound('账号不存在。');
  if (target.id === actor.id) {
    throw badRequest('不能重置自己的口令，请在「设置 → 账号」里修改。');
  }
  if (actor.role === 'TEACHER') {
    if (target.role !== 'STUDENT') throw forbidden('只能重置自己班里学生的口令。');
    const inClass = db.get(
      `SELECT 1 FROM class_members m JOIN classes c ON c.id = m.class_id
        WHERE m.user_id = ? AND c.teacher_id = ? LIMIT 1`,
      target.id,
      actor.id,
    );
    if (!inClass) throw forbidden('该学生不在你带的班级里。');
  }

  const tempPassword = makeTempPassword(target.login_no, target.name);
  const now = new Date().toISOString();
  // password_changed_at 同时承担两件事：收回旧会话、作为「改过密」的时点依据
  db.run(
    `UPDATE users
        SET password_hash = ?, password_changed_at = ?, must_change_password = 1, updated_at = ?
      WHERE id = ?`,
    hashPassword(tempPassword),
    now,
    now,
    target.id,
  );
  return { userId: target.id, loginNo: target.login_no, name: target.name, tempPassword };
}
