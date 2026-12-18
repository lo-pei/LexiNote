/**
 * 可选技能库（LIBRARY）回归测试。
 *
 * 守住两件事：
 * 1. 收录夹 `skills/` 与生成的 `library-skills.ts` 必须同步——改技能忘了
 *    跑 `npm run skills:sync` 时这里直接挂；
 * 2. 技能库的三层隔离：未安装不进对话目录；安装克隆成 USER 行（source=LIBRARY、
 *    默认未启用）；启用才进目录；卸载回到未安装。
 *
 * 全程用临时库（LN_DB_PATH），不碰 data/lexinote.db。运行：npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { SessionUser } from '@ln/types';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('skills/ 收录夹与 library-skills.ts 同步（--check）', () => {
  execFileSync(process.execPath, [path.join('tooling', 'scripts', 'sync-skill-library.mjs'), '--check'], {
    cwd: REPO_ROOT,
    stdio: 'pipe',
  });
});

test('技能库：安装 → 启用 → 卸载的完整链路', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ln-skilllib-'));
  process.env.LN_DB_PATH = path.join(dir, 'lib.db');
  type SkillsModule = typeof import('../../apps/web/src/server/modules/agent/skills');

  try {
    const skills: SkillsModule = await import('../../apps/web/src/server/modules/agent/skills');
    const user = {
      id: 'u_test_library',
      loginNo: 'T9LIB',
      email: null,
      name: '技能库测试',
      role: 'TEACHER',
      initials: '测试',
    } as SessionUser;

    // 目录：两个可选的技能包都在，且默认未安装
    const catalog = skills.listLibraryForUser(user);
    assert.deepEqual(
      catalog.map((item) => item.name),
      ['legal-case-bilingual-notes', 'legal-case-sourcing', 'legal-translation', 'sentence-structure-diagram'],
    );
    assert.ok(catalog.every((item) => !item.installed && !item.enabled && item.installedVersion === null));
    assert.ok(catalog.every((item) => item.body.length > 0 && item.version >= 1));

    // 未安装的库技能不进对话目录
    assert.ok(!skills.listChatSkills(user).some((item) => item.name === 'legal-translation'));

    // 安装 → 本人名下出现一行 USER/LIBRARY，默认未启用
    const installed = skills.installLibrarySkill(user, 'legal-translation');
    assert.equal(installed.kind, 'USER');
    assert.equal(installed.source, 'LIBRARY');
    assert.equal(installed.enabled, false);

    const afterInstall = skills.listLibraryForUser(user).find((item) => item.name === 'legal-translation');
    assert.ok(afterInstall?.installed);
    assert.equal(afterInstall?.installedVersion, installed.version);

    // 重复安装 → 409
    assert.throws(
      () => skills.installLibrarySkill(user, 'legal-translation'),
      (error: unknown) => (error as { status?: number }).status === 409,
    );

    // 启用才进入对话目录；停用即退出
    skills.updateUserSkill(user, 'legal-translation', { enabled: true });
    assert.ok(skills.listChatSkills(user).some((item) => item.name === 'legal-translation'));
    assert.equal(skills.loadChatSkill(user, 'legal-translation')?.kind, 'USER');
    skills.updateUserSkill(user, 'legal-translation', { enabled: false });
    assert.ok(!skills.listChatSkills(user).some((item) => item.name === 'legal-translation'));

    // 卸载 → 回到未安装
    skills.deleteUserSkill(user, 'legal-translation');
    const afterRemove = skills.listLibraryForUser(user).find((item) => item.name === 'legal-translation');
    assert.ok(afterRemove && !afterRemove.installed && afterRemove.installedVersion === null);
  } finally {
    // Db 没有暴露 close()，测试里直接关内部连接，确保 Windows 能删掉临时目录。
    try {
      const db = await import('../../apps/web/src/server/db');
      (db.getDb() as unknown as { db?: { close: () => void } }).db?.close();
    } catch {
      // 连接已关闭或从未建立时忽略。
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});