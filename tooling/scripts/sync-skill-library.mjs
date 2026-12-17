#!/usr/bin/env node
/**
 * 技能收录夹 → 可选技能库种子（library-skills.ts）
 *
 * 源：仓库根 `skills/<name>/SKILL.md`（frontmatter: name / description / tools?，
 * 可选 `VERSION` 文件提供版本号）。产物：
 * `apps/web/src/server/modules/agent/library-skills.ts`，与 `seed-skills.ts` 的
 * SeedSkill 同构，由 `ensureLibrarySkills()` 写入 skill_configs（kind='LIBRARY'）。
 *
 * 用法：
 *   node tooling/scripts/sync-skill-library.mjs          重新生成
 *   node tooling/scripts/sync-skill-library.mjs --check  只比对（CI / npm test 用）
 *
 * 纪律：
 * - 只收文本层（SKILL.md、references、scripts 等）；语料与二进制不进仓库；
 * - 正文 ≤20000 字、description ≤1024 字（与 SKILL_LIMITS 保持一致，改一处必须同步另一处）；
 * - tools 只认共享六只只读工具，不认识的丢弃并告警——个人/库技能不得声明教师专属工具。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILLS_DIR = path.join(REPO_ROOT, 'skills');
const OUT_FILE = path.join(REPO_ROOT, 'apps', 'web', 'src', 'server', 'modules', 'agent', 'library-skills.ts');

const SHARED_TOOLS = [
  'search_materials',
  'read_document',
  'my_progress',
  'due_reviews',
  'my_vocab',
  'lookup_term',
];
const MAX_BODY = 20_000;
const MAX_DESCRIPTION = 1_024;

const checkOnly = process.argv.includes('--check');

function fail(message) {
  console.error(`[skills:sync] ${message}`);
  process.exit(1);
}

const charCount = (value) => Array.from(value).length;

/** VERSION 文件（JSON {"version": "1.0.3"} 或纯文本）→ 种子用的整数 10003；没有就给 1 */
function versionNumber(dir) {
  const file = path.join(dir, 'VERSION');
  if (!fs.existsSync(file)) return 1;
  let text = fs.readFileSync(file, 'utf8').trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.version === 'string') text = parsed.version;
  } catch {
    // 纯文本版本号，直接用
  }
  const match = text.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) return 1;
  return Number(match[1]) * 10000 + Number(match[2] ?? 0) * 100 + Number(match[3] ?? 0);
}

function parseSkill(dir) {
  const label = path.relative(REPO_ROOT, dir);
  const file = path.join(dir, 'SKILL.md');
  const content = fs
    .readFileSync(file, 'utf8')
    .replace(/^﻿/, '')
    .replace(/\r\n/g, '\n');
  const front = content.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!front) fail(`${label}/SKILL.md 缺少 frontmatter（--- name/description ---）。`);

  let meta = null;
  try {
    meta = YAML.parse(front[1]);
  } catch (error) {
    fail(`${label}/SKILL.md 的 frontmatter 不是合法 YAML：${error.message}`);
  }

  const name = String(meta?.name ?? '').trim();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    fail(`${label}/SKILL.md 的 name 必须是小写字母、数字与连字符（Agent Skills 规范）：${name || '(空)'}`);
  }
  if (name !== path.basename(dir)) {
    fail(`${label} 目录名与 frontmatter 的 name（${name}）不一致，两者必须相同。`);
  }

  const description = String(meta?.description ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!description) fail(`${label}/SKILL.md 缺少 description。`);
  if (charCount(description) > MAX_DESCRIPTION) {
    fail(`${label} 的 description 超了 ${MAX_DESCRIPTION} 字（当前 ${charCount(description)}）。`);
  }

  const body = content.slice(front[0].length).trim();
  if (!body) fail(`${label}/SKILL.md 正文为空。`);
  if (charCount(body) > MAX_BODY) {
    fail(`${label} 的正文超了 ${MAX_BODY} 字（当前 ${charCount(body)}），请精简后再收录。`);
  }

  const rawTools = meta?.tools ?? meta?.['allowed-tools'] ?? [];
  const list = Array.isArray(rawTools) ? rawTools : typeof rawTools === 'string' ? rawTools.split(/[,，\s]+/) : [];
  const tools = [];
  for (const item of list) {
    const tool = String(item).trim();
    if (!tool) continue;
    if (!SHARED_TOOLS.includes(tool)) {
      console.warn(`[skills:sync] ${label} 声明了不可用于技能的工具「${tool}」，已忽略（只认共享六只只读工具）。`);
      continue;
    }
    if (!tools.includes(tool)) tools.push(tool);
  }

  return { name, description, version: versionNumber(dir), tools, body };
}

function collectSkills() {
  if (!fs.existsSync(SKILLS_DIR)) fail(`找不到技能收录夹：${path.relative(REPO_ROOT, SKILLS_DIR)}`);
  const skills = [];
  for (const entry of fs.readdirSync(SKILLS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(SKILLS_DIR, entry.name);
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) {
      console.warn(`[skills:sync] ${entry.name}/ 没有 SKILL.md，跳过。`);
      continue;
    }
    skills.push(parseSkill(dir));
  }
  if (!skills.length) fail('skills/ 下没有任何 SKILL.md，拒绝生成空种子。');
  skills.sort((a, b) => a.name.localeCompare(b.name));
  return skills;
}

function render(skills) {
  const items = skills
    .map(
      (skill) => `  {
    name: ${JSON.stringify(skill.name)},
    description: ${JSON.stringify(skill.description)},
    version: ${skill.version},
    tools: [${skill.tools.map((tool) => JSON.stringify(tool)).join(', ')}],
    body: ${JSON.stringify(skill.body)},
  },`,
    )
    .join('\n');

  return `/**
 * 可选技能库（LIBRARY）种子 —— 本文件由脚本自动生成，勿手改。
 *
 * 源：仓库根 \`skills/<name>/SKILL.md\`；改完技能后运行 \`npm run skills:sync\`。
 * 与 seed-skills.ts 的「内置技能（AGENT）」不同，这里的内容不默认进入对话目录：
 * 用户在 设置 › 技能 › 可选技能库 里自行「安装」到自己名下，再启用。
 *
 * 生成器：tooling/scripts/sync-skill-library.mjs
 */

import type { SeedSkill } from './seed-skills';

export const LIBRARY_SKILLS: SeedSkill[] = [
${items}
];
`;
}

const skills = collectSkills();
const output = render(skills);

if (checkOnly) {
  const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : '';
  if (current !== output) {
    fail('library-skills.ts 与 skills/ 收录夹不同步，请运行 npm run skills:sync。');
  }
  console.log('[skills:sync] 已同步（--check 通过）。');
  process.exit(0);
}

fs.writeFileSync(OUT_FILE, output, 'utf8');
console.log(`[skills:sync] 已生成 ${path.relative(REPO_ROOT, OUT_FILE)}（${skills.length} 个技能）。`);