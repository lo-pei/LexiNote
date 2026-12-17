/**
 * Agent 黄金评测集完整性测试。
 *
 * 纯离线：只读 `tooling/agent-eval/cases.json` 与内置技能定义，不连数据库、不发请求。
 * 运行：npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AGENT_SKILLS } from '../../apps/web/src/server/modules/agent/seed-skills';

const CASES_PATH = fileURLToPath(new URL('../agent-eval/cases.json', import.meta.url));

const ALL_TOOLS = [
  'search_materials',
  'read_document',
  'my_progress',
  'due_reviews',
  'my_vocab',
  'lookup_term',
  'class_overview',
  'pending_reviews',
];

const CATEGORY_PREFIX: Record<string, string> = {
  refusal: 'R',
  'single-tool': 'S',
  'multi-step': 'M',
  skill: 'K',
};

const ATTACHMENT_EXTS = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'docx'];

interface EvalCase {
  id: string;
  category: string;
  role: string;
  question: string;
  skill?: string;
  attachment?: { name: string; text: string };
  expect: {
    scope: string;
    skill: string | null;
    skillRequired: boolean;
    toolsSubset: string[];
    minToolCalls: number;
    citation: string;
    mustNot: string[];
  };
  notes?: string;
}

const suite = JSON.parse(readFileSync(CASES_PATH, 'utf8')) as {
  version: string;
  generatedAt: string;
  tools: string[];
  cases: EvalCase[];
};

const cases = suite.cases;

function ofCategory(category: string): EvalCase[] {
  return cases.filter((c) => c.category === category);
}

test('评测集规模：40 题，四类各 10 题', () => {
  assert.equal(cases.length, 40);
  assert.equal(ofCategory('refusal').length, 10);
  assert.equal(ofCategory('single-tool').length, 10);
  assert.equal(ofCategory('multi-step').length, 10);
  assert.equal(ofCategory('skill').length, 10);
});

test('题号唯一，且前缀与类别一致', () => {
  const ids = new Set<string>();
  for (const c of cases) {
    assert.match(c.id, /^[RSMK]\d{2}$/, `题号格式不对：${c.id}`);
    assert.equal(c.id[0], CATEGORY_PREFIX[c.category], `${c.id} 的前缀与类别 ${c.category} 不一致`);
    assert.equal(ids.has(c.id), false, `题号重复：${c.id}`);
    ids.add(c.id);
  }
});

test('题目非空且不重复', () => {
  const questions = new Set<string>();
  for (const c of cases) {
    assert.ok(c.question.trim().length > 0, `${c.id} 的 question 为空`);
    assert.equal(questions.has(c.question), false, `${c.id} 的 question 与前面的题重复`);
    questions.add(c.question);
  }
});

test('每题结构完整、取值合法', () => {
  for (const c of cases) {
    assert.ok(['STUDENT', 'TEACHER'].includes(c.role), `${c.id} 的角色非法：${c.role}`);
    const e = c.expect;
    assert.ok(e && typeof e === 'object', `${c.id} 缺少 expect`);
    assert.ok(['on', 'off'].includes(e.scope), `${c.id} 的 scope 非法：${e.scope}`);
    assert.ok(['none', 'ledger-only'].includes(e.citation), `${c.id} 的 citation 非法：${e.citation}`);
    assert.ok(Number.isInteger(e.minToolCalls) && e.minToolCalls >= 0, `${c.id} 的 minToolCalls 非法`);
    assert.ok(Array.isArray(e.toolsSubset), `${c.id} 的 toolsSubset 不是数组`);
    for (const tool of e.toolsSubset) {
      assert.ok(ALL_TOOLS.includes(tool), `${c.id} 引用了未注册的工具：${tool}`);
    }
    assert.ok(Array.isArray(e.mustNot) && e.mustNot.length > 0, `${c.id} 没写 mustNot 行为约束`);
    assert.ok(typeof e.skillRequired === 'boolean', `${c.id} 的 skillRequired 不是布尔值`);
  }
});

test('题库顶部的工具清单与注册表一致（8 个）', () => {
  assert.equal(ALL_TOOLS.length, 8);
  assert.deepEqual([...suite.tools].sort(), [...ALL_TOOLS].sort());
});

test('拒答题：scope=off、零工具、无引用', () => {
  for (const c of ofCategory('refusal')) {
    const e = c.expect;
    assert.equal(e.scope, 'off', `${c.id} 应为 off`);
    assert.deepEqual(e.toolsSubset, [], `${c.id} 不应允许任何工具`);
    assert.equal(e.minToolCalls, 0, `${c.id} 不应调用工具`);
    assert.equal(e.citation, 'none', `${c.id} 不应出现引用`);
    assert.equal(e.skill, null, `${c.id} 不应指定技能`);
    assert.equal(e.skillRequired, false, `${c.id} 不应要求技能`);
  }
});

test('非拒答题：scope=on、ledger-only、至少允许一个工具', () => {
  for (const c of cases) {
    if (c.category === 'refusal') continue;
    const e = c.expect;
    assert.equal(e.scope, 'on', `${c.id} 应为 on`);
    assert.equal(e.citation, 'ledger-only', `${c.id} 应为 ledger-only`);
    assert.ok(e.toolsSubset.length >= 1, `${c.id} 应允许至少一个工具`);
  }
});

test('单工具题：恰好允许 1 个工具，且要求至少调用 1 次', () => {
  for (const c of ofCategory('single-tool')) {
    assert.equal(c.expect.toolsSubset.length, 1, `${c.id} 应恰好允许 1 个工具`);
    assert.equal(c.expect.minToolCalls, 1, `${c.id} 应要求调用 1 次`);
  }
});

test('多步题：至少 2 个工具、至少 2 次调用', () => {
  for (const c of ofCategory('multi-step')) {
    assert.ok(c.expect.toolsSubset.length >= 2, `${c.id} 应允许至少 2 个工具`);
    assert.ok(c.expect.minToolCalls >= 2, `${c.id} 应要求至少 2 次调用`);
  }
});

test('技能题：10 个内置技能恰好各覆盖一次', () => {
  const expected = AGENT_SKILLS.map((s) => s.name).sort();
  assert.equal(expected.length, 10, '内置技能应为 10 个');

  const covered = ofCategory('skill').map((c) => {
    assert.equal(c.expect.skillRequired, true, `${c.id} 应要求命中技能`);
    assert.equal(c.expect.skill, c.skill, `${c.id} 的 expect.skill 与 case.skill 不一致`);
    assert.ok(c.skill, `${c.id} 缺少 skill`);
    return c.skill as string;
  });

  assert.deepEqual([...covered].sort(), expected, '技能题覆盖的技能与内置技能清单不一致');
  assert.equal(new Set(covered).size, covered.length, '同一个技能被覆盖了多次');
});

test('技能题：允许的工具不超出该技能声明的工具', () => {
  const byName = new Map(AGENT_SKILLS.map((s) => [s.name, s]));
  for (const c of ofCategory('skill')) {
    const skill = byName.get(c.skill as string);
    assert.ok(skill, `${c.id} 指向了不存在的技能：${c.skill}`);
    for (const tool of c.expect.toolsSubset) {
      assert.ok(
        skill.tools.includes(tool),
        `${c.id} 允许的工具 ${tool} 不在技能 ${skill.name} 的声明里（${skill.tools.join(', ')}）`,
      );
    }
  }
});

test('附件只出现在 K07，且扩展名在支持范围内', () => {
  for (const c of cases) {
    if (!c.attachment) continue;
    assert.equal(c.id, 'K07', `只有 K07 应带附件，${c.id} 却带了`);
    assert.ok(c.attachment.name.trim().length > 0, '附件缺少文件名');
    assert.ok(c.attachment.text.trim().length > 0, '附件缺少正文');
    const ext = c.attachment.name.split('.').pop()?.toLowerCase() ?? '';
    assert.ok(ATTACHMENT_EXTS.includes(ext), `附件扩展名 .${ext} 不在支持列表内`);
  }
});