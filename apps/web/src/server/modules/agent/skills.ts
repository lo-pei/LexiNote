import YAML from 'yaml';
import type { SessionUser } from '@ln/types';
import { getDb, id, nowIso } from '../../db';
import { badRequest, forbidden, HttpError, notFound } from '../../http';
import { LIBRARY_SKILLS } from './library-skills';
import { AGENT_SKILLS, type SeedSkill } from './seed-skills';

/**
 * 技能运行时：三层技能的存取、校验与目录。
 *
 * 三层：
 * - **内置（AGENT）**：owner_id='system'，随应用发布、默认启用，全员公用；
 * - **可选技能库（LIBRARY）**：owner_id='system'，内容来自仓库 `skills/` 收录夹
 *   （`npm run skills:sync` 生成 library-skills.ts），**不上架到对话目录**；
 *   用户「安装」后克隆为名下的一行 USER 技能（source='LIBRARY'），再自行启用；
 * - **个人（USER）**：owner_id=本人，导入或自建，默认不启用，仅本人可见。
 *
 * 不变量（API 与导入都走同一套校验，不要在路由层另写一份）：
 * - 单人技能上限 20 个（含从技能库安装的）、单文件 ≤64KB、正文 ≤20000 字、description ≤1024；
 *   正文上限跟着收录夹走：两个法律技能包在 5.5K–15K 字之间，4000 字装不下；
 * - 个人技能只能用共享六只只读工具，不能声明教师专属工具或新工具；
 * - 个人技能不得与内置技能同名，读取时也不会互相覆盖。
 *
 * 原来的 `skill.ts` 管的是内容生产配置（kind='CONFIG'），与这条链路无关，
 * 两者共用一张表但互不读取对方的行。
 */

/** 个人技能只能用的六只共享只读工具（教师专属两只不在此列） */
export const SHARED_TOOL_NAMES = [
  'search_materials',
  'read_document',
  'my_progress',
  'due_reviews',
  'my_vocab',
  'lookup_term',
] as const;

export const SKILL_LIMITS = {
  maxPerUser: 20,
  maxFileBytes: 64 * 1024,
  maxBodyChars: 20_000,
  maxDescriptionChars: 1_024,
  maxNameChars: 64,
} as const;

export interface SkillView {
  id: string;
  name: string;
  kind: 'AGENT' | 'USER';
  ownerId: string;
  enabled: boolean;
  description: string;
  version: number;
  source: string;
  tools: string[];
  body: string;
  updatedAt: string;
}

/** 可选技能库的一项：库里有什么 + 当前用户装没装 */
export interface LibrarySkillView {
  name: string;
  description: string;
  body: string;
  tools: string[];
  version: number;
  installed: boolean;
  /** 已安装时取本人那一行的启用状态 */
  enabled: boolean;
  installedVersion: number | null;
}

export interface ChatSkill {
  name: string;
  description: string;
  body: string;
  tools: string[];
  kind: 'AGENT' | 'USER';
}

interface SkillRow {
  id: string;
  name: string;
  kind: string;
  owner_id: string;
  yaml: string;
  version: number;
  enabled: number;
  description: string | null;
  source: string;
  updated_at: string;
}

/* ── 解析与校验 ─────────────────────────────────────────────── */

interface SkillYaml {
  name?: unknown;
  description?: unknown;
  version?: unknown;
  tools?: unknown;
  body?: unknown;
  instructions?: unknown;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** 字符数按码点算：一个汉字算 1 个字，与界面上看到的一致 */
const charCount = (value: string): number => Array.from(value).length;

export function validateSkillName(raw: string): string {
  const name = raw.trim();
  if (!name) throw badRequest('技能名不能为空。', 'name');
  if (charCount(name) > SKILL_LIMITS.maxNameChars) {
    throw badRequest(`技能名最多 ${SKILL_LIMITS.maxNameChars} 个字符。`, 'name');
  }
  if (!/^[\p{L}\p{N}][\p{L}\p{N}-]*$/u.test(name)) {
    throw badRequest('技能名只能包含字母、数字、汉字与连字符，且不能以连字符开头。', 'name');
  }
  return name;
}

export function normalizeTools(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,，\s]+/)
      : [];
  const picked: string[] = [];
  const unknown: string[] = [];
  for (const item of list) {
    const name = text(item);
    if (!name) continue;
    if (!(SHARED_TOOL_NAMES as readonly string[]).includes(name)) {
      unknown.push(name);
      continue;
    }
    if (!picked.includes(name)) picked.push(name);
  }
  if (unknown.length) {
    throw badRequest(
      `个人技能只能用这六只共享只读工具：${SHARED_TOOL_NAMES.join('、')}。不认识：${unknown.join('、')}`,
      'tools',
    );
  }
  return picked;
}

export function validateSkillBody(raw: string): string {
  const body = raw.replace(/\r\n/g, '\n').trim();
  if (!body) throw badRequest('技能正文不能为空。', 'body');
  if (charCount(body) > SKILL_LIMITS.maxBodyChars) {
    throw badRequest(`技能正文最多 ${SKILL_LIMITS.maxBodyChars} 字。`, 'body');
  }
  return body;
}

export function validateDescription(raw: string): string {
  const description = raw.replace(/\s+/g, ' ').trim();
  if (!description) throw badRequest('description 不能为空，它决定 agent 什么时候会选中这个技能。', 'description');
  if (charCount(description) > SKILL_LIMITS.maxDescriptionChars) {
    throw badRequest(`description 最多 ${SKILL_LIMITS.maxDescriptionChars} 个字符。`, 'description');
  }
  return description;
}

/**
 * 解析 SKILL.md（YAML frontmatter + 正文），也接受纯 YAML（带 body 字段）。
 *
 * 刻意不执行任何模板、不解析变量：技能是提示词，不是代码。
 */
export function parseSkillMarkdown(raw: string, fallbackName = ''): {
  name: string;
  description: string;
  body: string;
  tools: string[];
} {
  const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  let meta: SkillYaml | null = null;
  let body = '';

  const front = content.match(/^---\n([\s\S]*?)\n---\n?/);
  if (front?.[1]) {
    try {
      meta = YAML.parse(front[1]) as SkillYaml;
    } catch {
      throw badRequest('SKILL.md 的 frontmatter 不是合法的 YAML。', 'file');
    }
    body = content.slice(front[0].length);
  } else {
    try {
      const parsed = YAML.parse(content) as SkillYaml | null;
      if (parsed && typeof parsed === 'object' && (parsed.name || parsed.description)) {
        meta = parsed;
        body = text(parsed.body) || text(parsed.instructions);
      }
    } catch {
      // 不是 YAML，按纯正文处理；此时必须有文件名兜底
    }
  }

  if (!meta) {
    throw badRequest('缺少 frontmatter。文件开头需要 name 与 description 两项。', 'file');
  }

  const name = validateSkillName(text(meta.name) || fallbackName.replace(/\.(md|markdown|ya?ml)$/i, ''));
  const description = validateDescription(text(meta.description));
  const tools = normalizeTools(meta.tools);
  const bodyText = validateSkillBody(body || text(meta.body) || text(meta.instructions));

  return { name, description, body: bodyText, tools };
}

function buildYaml(input: {
  name: string;
  description: string;
  version: number;
  tools: string[];
  body: string;
}): string {
  return YAML.stringify({
    name: input.name,
    description: input.description,
    version: input.version,
    tools: input.tools,
    body: input.body,
  });
}

function parseStored(row: SkillRow): {
  description: string;
  body: string;
  tools: string[];
  version: number;
} {
  let parsed: SkillYaml | null = null;
  try {
    parsed = YAML.parse(row.yaml) as SkillYaml;
  } catch {
    parsed = null;
  }
  const body = text(parsed?.body) || text(parsed?.instructions);
  return {
    description: text(parsed?.description) || (row.description ?? ''),
    body,
    tools: Array.isArray(parsed?.tools) ? (parsed.tools as unknown[]).map(text).filter(Boolean) : [],
    version: typeof parsed?.version === 'number' ? parsed.version : row.version,
  };
}

function toView(row: SkillRow): SkillView {
  const parsed = parseStored(row);
  return {
    id: row.id,
    name: row.name,
    kind: row.kind === 'AGENT' ? 'AGENT' : 'USER',
    ownerId: row.owner_id,
    enabled: row.enabled === 1,
    description: parsed.description,
    version: parsed.version,
    source: row.source,
    tools: parsed.tools,
    body: parsed.body,
    updatedAt: row.updated_at,
  };
}

/* ── 内置技能 seed ───────────────────────────────────────────── */

let seeded = false;

/**
 * 幂等 seed：按 (system, name) 判断。
 * 版本号变大时只覆盖内置来源的行，并保留用户对 enabled 的开关状态；
 * 用户自己改过的内置行（source != 'SEED'）不覆盖。
 */
export function ensureAgentSkills(): void {
  if (seeded) return;
  seeded = true;
  const db = getDb();
  for (const skill of AGENT_SKILLS) {
    try {
      const existing = db.get<{ id: string; version: number; source: string }>(
        `SELECT id, version, source FROM skill_configs
          WHERE owner_id = 'system' AND name = ? AND kind = 'AGENT'`,
        skill.name,
      );
      const yaml = buildYaml(skill);
      if (!existing) {
        db.run(
          `INSERT INTO skill_configs
             (id, name, kind, owner_id, yaml, version, enabled, description, source, updated_at)
           VALUES (?, ?, 'AGENT', 'system', ?, ?, 1, ?, 'SEED', ?)`,
          id('skl'),
          skill.name,
          yaml,
          skill.version,
          skill.description,
          nowIso(),
        );
      } else if (existing.source === 'SEED' && existing.version < skill.version) {
        db.run(
          `UPDATE skill_configs
              SET yaml = ?, version = ?, description = ?, source = 'SEED', updated_at = ?
            WHERE id = ?`,
          yaml,
          skill.version,
          skill.description,
          nowIso(),
          existing.id,
        );
      }
    } catch (error) {
      // seed 失败不能拖垮请求：目录少一个技能比整页 500 好
      console.warn('[skills] 内置技能写入失败', skill.name, error);
    }
  }
}

/* ── 可选技能库 seed ────────────────────────────────────────── */

let librarySeeded = false;

/**
 * 幂等 seed：按 (system, name, kind='LIBRARY') 判断，与内置技能同一套规则。
 * 这里行的 `enabled` 表示「上架」：技能库目录只列 enabled=1 的行；
 * 它**不会**让技能进入对话目录——那要等用户安装成自己的 USER 行。
 * 已在用户名下的副本（source='LIBRARY' 的 USER 行）不随版本升级自动覆盖：
 * 用户可能改过正文，升级走「卸载 → 重新安装」。
 */
export function ensureLibrarySkills(): void {
  if (librarySeeded) return;
  librarySeeded = true;
  const db = getDb();
  for (const skill of LIBRARY_SKILLS) {
    try {
      const existing = db.get<{ id: string; version: number }>(
        `SELECT id, version FROM skill_configs
          WHERE owner_id = 'system' AND name = ? AND kind = 'LIBRARY'`,
        skill.name,
      );
      const yaml = buildYaml(skill);
      if (!existing) {
        db.run(
          `INSERT INTO skill_configs
             (id, name, kind, owner_id, yaml, version, enabled, description, source, updated_at)
           VALUES (?, ?, 'LIBRARY', 'system', ?, ?, 1, ?, 'SEED', ?)`,
          id('skl'),
          skill.name,
          yaml,
          skill.version,
          skill.description,
          nowIso(),
        );
      } else if (existing.version < skill.version) {
        db.run(
          `UPDATE skill_configs
              SET yaml = ?, version = ?, description = ?, source = 'SEED', updated_at = ?
            WHERE id = ?`,
          yaml,
          skill.version,
          skill.description,
          nowIso(),
          existing.id,
        );
      }
    } catch (error) {
      console.warn('[skills] 技能库写入失败', skill.name, error);
    }
  }
}

/* ── 目录与读取 ─────────────────────────────────────────────── */

/** 聊天目录：启用的内置技能 + 本人启用的个人技能。不含 CONFIG。 */
export function listChatSkills(user: SessionUser): ChatSkill[] {
  ensureAgentSkills();
  const rows = getDb().all<SkillRow>(
    `SELECT * FROM skill_configs
      WHERE enabled = 1
        AND ((kind = 'AGENT' AND owner_id = 'system') OR (kind = 'USER' AND owner_id = ?))
      ORDER BY CASE kind WHEN 'AGENT' THEN 0 ELSE 1 END, name`,
    user.id,
  );
  return rows.map((row) => {
    const parsed = parseStored(row);
    return {
      name: row.name,
      description: parsed.description,
      body: parsed.body,
      tools: parsed.tools,
      kind: row.kind === 'AGENT' ? 'AGENT' : 'USER',
    };
  });
}

/**
 * 按名字取一个可激活的技能。
 * 同名时个人技能优先（用户导入的东西应该盖过内置的通用版本）。
 */
export function loadChatSkill(user: SessionUser, name: string): ChatSkill | null {
  ensureAgentSkills();
  const row = getDb().get<SkillRow>(
    `SELECT * FROM skill_configs
      WHERE name = ? AND enabled = 1
        AND ((kind = 'AGENT' AND owner_id = 'system') OR (kind = 'USER' AND owner_id = ?))
      ORDER BY CASE WHEN owner_id = ? THEN 0 ELSE 1 END
      LIMIT 1`,
    name,
    user.id,
    user.id,
  );
  if (!row) return null;
  const parsed = parseStored(row);
  return {
    name: row.name,
    description: parsed.description,
    body: parsed.body,
    tools: parsed.tools,
    kind: row.kind === 'AGENT' ? 'AGENT' : 'USER',
  };
}

/** 设置页：所有内置技能 + 本人的个人技能（含未启用）。 */
export function listSkillsForSettings(user: SessionUser): SkillView[] {
  ensureAgentSkills();
  const rows = getDb().all<SkillRow>(
    `SELECT * FROM skill_configs
      WHERE (kind = 'AGENT' AND owner_id = 'system') OR (kind = 'USER' AND owner_id = ?)
      ORDER BY CASE kind WHEN 'AGENT' THEN 0 ELSE 1 END, name`,
    user.id,
  );
  return rows.map(toView);
}

/** 设置页：可选技能库目录 + 本人安装状态。LIBRARY 行永远不进对话目录。 */
export function listLibraryForUser(user: SessionUser): LibrarySkillView[] {
  ensureLibrarySkills();
  const rows = getDb().all<SkillRow>(
    `SELECT * FROM skill_configs
      WHERE kind = 'LIBRARY' AND owner_id = 'system' AND enabled = 1
      ORDER BY name`,
  );
  const mine = getDb().all<SkillRow>(
    `SELECT * FROM skill_configs WHERE kind = 'USER' AND owner_id = ? AND source = 'LIBRARY'`,
    user.id,
  );
  const byName = new Map(mine.map((row) => [row.name, row]));
  return rows.map((row) => {
    const parsed = parseStored(row);
    const own = byName.get(row.name) ?? null;
    return {
      name: row.name,
      description: parsed.description,
      body: parsed.body,
      tools: parsed.tools,
      version: parsed.version,
      installed: own !== null,
      enabled: own ? own.enabled === 1 : false,
      installedVersion: own ? parseStored(own).version : null,
    };
  });
}

/**
 * 从技能库安装：克隆为本人名下的 USER 行（source='LIBRARY'）。
 * 安装后默认未启用——与导入同一约定：先读一遍正文，再由用户自己打开。
 */
export function installLibrarySkill(user: SessionUser, rawName: string): SkillView {
  ensureLibrarySkills();
  const name = validateSkillName(rawName);
  const libRow = getDb().get<SkillRow>(
    `SELECT * FROM skill_configs
      WHERE kind = 'LIBRARY' AND owner_id = 'system' AND name = ? AND enabled = 1`,
    name,
  );
  if (!libRow) throw notFound('技能库里没有这个技能。');
  if (countUserSkills(user.id) >= SKILL_LIMITS.maxPerUser) {
    throw new HttpError(409, 'SKILL_LIMIT', `每人最多 ${SKILL_LIMITS.maxPerUser} 个技能。`, 'name');
  }
  const existing = getDb().get(
    `SELECT 1 FROM skill_configs WHERE kind = 'USER' AND owner_id = ? AND name = ?`,
    user.id,
    name,
  );
  if (existing) {
    throw new HttpError(
      409,
      'SKILL_INSTALLED',
      `「${name}」已经安装过了；到技能库里直接启用或卸载。`,
      'name',
    );
  }
  const parsed = parseStored(libRow);
  const skillId = id('skl');
  const stamp = nowIso();
  getDb().run(
    `INSERT INTO skill_configs
       (id, name, kind, owner_id, yaml, version, enabled, description, source, updated_at)
     VALUES (?, ?, 'USER', ?, ?, ?, 0, ?, 'LIBRARY', ?)`,
    skillId,
    name,
    user.id,
    libRow.yaml,
    parsed.version,
    parsed.description,
    stamp,
  );
  return {
    id: skillId,
    name,
    kind: 'USER',
    ownerId: user.id,
    enabled: false,
    description: parsed.description,
    version: parsed.version,
    source: 'LIBRARY',
    tools: parsed.tools,
    body: parsed.body,
    updatedAt: stamp,
  };
}

/* ── 个人技能写入 ───────────────────────────────────────────── */

function countUserSkills(userId: string): number {
  return (
    getDb().get<{ c: number }>(
      `SELECT count(*) AS c FROM skill_configs WHERE kind = 'USER' AND owner_id = ?`,
      userId,
    )?.c ?? 0
  );
}

function assertNameFree(userId: string, name: string): void {
  const builtin = getDb().get(
    `SELECT 1 FROM skill_configs WHERE kind = 'AGENT' AND owner_id = 'system' AND name = ?`,
    name,
  );
  if (builtin) throw new HttpError(409, 'SKILL_NAME_TAKEN', `「${name}」是内置技能的名字，请换一个。`, 'name');
  const own = getDb().get(
    `SELECT 1 FROM skill_configs WHERE kind = 'USER' AND owner_id = ? AND name = ?`,
    userId,
    name,
  );
  if (own) throw new HttpError(409, 'SKILL_EXISTS', `你已经有一个叫「${name}」的技能了。`, 'name');
}

function insertUserSkill(
  user: SessionUser,
  input: { name: string; description: string; body: string; tools: string[]; source: 'IMPORT' | 'MANUAL'; enabled?: boolean },
): SkillView {
  if (countUserSkills(user.id) >= SKILL_LIMITS.maxPerUser) {
    throw new HttpError(409, 'SKILL_LIMIT', `每人最多 ${SKILL_LIMITS.maxPerUser} 个个人技能。`, 'name');
  }
  assertNameFree(user.id, input.name);
  const version = 1;
  const yaml = buildYaml({ ...input, version });
  const skillId = id('skl');
  const stamp = nowIso();
  getDb().run(
    `INSERT INTO skill_configs
       (id, name, kind, owner_id, yaml, version, enabled, description, source, updated_at)
     VALUES (?, ?, 'USER', ?, ?, ?, ?, ?, ?, ?)`,
    skillId,
    input.name,
    user.id,
    yaml,
    version,
    input.enabled ? 1 : 0,
    input.description,
    input.source,
    stamp,
  );
  return {
    id: skillId,
    name: input.name,
    kind: 'USER',
    ownerId: user.id,
    enabled: Boolean(input.enabled),
    description: input.description,
    version,
    source: input.source,
    tools: input.tools,
    body: input.body,
    updatedAt: stamp,
  };
}

export function createUserSkill(
  user: SessionUser,
  input: { name: string; description: string; body: string; tools?: unknown; enabled?: boolean },
): SkillView {
  return insertUserSkill(user, {
    name: validateSkillName(input.name),
    description: validateDescription(input.description),
    body: validateSkillBody(input.body),
    tools: normalizeTools(input.tools ?? []),
    source: 'MANUAL',
    enabled: input.enabled,
  });
}

export function importUserSkill(user: SessionUser, filename: string, raw: string): SkillView {
  if (Buffer.byteLength(raw, 'utf8') > SKILL_LIMITS.maxFileBytes) {
    throw badRequest(`技能文件最多 ${SKILL_LIMITS.maxFileBytes / 1024}KB。`, 'file');
  }
  const parsed = parseSkillMarkdown(raw, filename);
  return insertUserSkill(user, {
    ...parsed,
    source: 'IMPORT',
    // 导入默认不启用：让用户先读一遍正文再决定
    enabled: false,
  });
}

function ownSkillRow(user: SessionUser, name: string): SkillRow {
  const row = getDb().get<SkillRow>(
    `SELECT * FROM skill_configs WHERE kind = 'USER' AND owner_id = ? AND name = ?`,
    user.id,
    name,
  );
  if (!row) {
    const builtin = getDb().get(
      `SELECT 1 FROM skill_configs WHERE kind = 'AGENT' AND owner_id = 'system' AND name = ?`,
      name,
    );
    if (builtin) throw forbidden('内置技能不能在这里修改。');
    throw notFound('技能不存在。');
  }
  return row;
}

export function updateUserSkill(
  user: SessionUser,
  name: string,
  patch: { description?: string; body?: string; tools?: unknown; enabled?: boolean },
): SkillView {
  const row = ownSkillRow(user, name);
  const current = parseStored(row);
  const next = {
    name: row.name,
    description: patch.description !== undefined ? validateDescription(patch.description) : current.description,
    body: patch.body !== undefined ? validateSkillBody(patch.body) : current.body,
    tools: patch.tools !== undefined ? normalizeTools(patch.tools) : current.tools,
    version: current.version + 1,
  };
  const enabled = patch.enabled === undefined ? row.enabled : patch.enabled ? 1 : 0;
  getDb().run(
    `UPDATE skill_configs
        SET yaml = ?, version = ?, enabled = ?, description = ?, updated_at = ?
      WHERE id = ?`,
    buildYaml(next),
    next.version,
    enabled,
    next.description,
    nowIso(),
    row.id,
  );
  return toView({
    ...row,
    yaml: buildYaml(next),
    version: next.version,
    enabled,
    description: next.description,
    updated_at: nowIso(),
  });
}

export function deleteUserSkill(user: SessionUser, name: string): void {
  const row = ownSkillRow(user, name);
  getDb().run(`DELETE FROM skill_configs WHERE id = ? AND owner_id = ?`, row.id, user.id);
}