/**
 * 老库升级回归测试：旧版 skill_configs 没有 owner_id 时，启动必须能自动重建。
 *
 * 这条路径踩过一次：schema.sql 在老表上执行 `CREATE INDEX ... (owner_id, ...)`
 * 会直接抛错，整个启动失败。测试用临时库复现旧结构，不碰 data/lexinote.db。
 * 运行：npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Db, REPO_ROOT } from '../../apps/web/src/server/db';

test('老库升级：skill_configs 缺 owner_id 时自动重建，旧配置保留为 CONFIG/system', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ln-migrate-'));
  const file = path.join(dir, 'old.db');
  let db: Db | null = null;

  try {
    // 先按当前 schema 建出完整库，再把技能表换回旧结构，模拟线上老库。
    const raw = new DatabaseSync(file);
    raw.exec(fs.readFileSync(path.join(REPO_ROOT, 'packages', 'db', 'schema.sql'), 'utf8'));
    raw.exec('DROP TABLE skill_configs');
    raw.exec(`
      CREATE TABLE skill_configs (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL UNIQUE,
        yaml       TEXT NOT NULL,
        version    INTEGER NOT NULL DEFAULT 1,
        enabled    INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`);
    raw.prepare(
      `INSERT INTO skill_configs (id, name, yaml) VALUES ('sk_old', 'legal-english-note-editing', 'version: 1')`,
    ).run();
    raw.close();

    // 构造 Db 会执行 schema.sql + 迁移；修复前这里会因索引引用 owner_id 而抛错。
    db = new Db(file);

    const cols = db.all<{ name: string }>('PRAGMA table_info(skill_configs)').map((c) => c.name);
    for (const needed of ['owner_id', 'kind', 'enabled', 'description', 'source']) {
      assert.ok(cols.includes(needed), `迁移后 skill_configs 缺少列 ${needed}`);
    }

    const old = db.get<{ kind: string; owner_id: string; source: string }>(
      `SELECT kind, owner_id, source FROM skill_configs WHERE name = 'legal-english-note-editing'`,
    );
    assert.ok(old, '旧配置行应保留');
    // node:sqlite 返回的是 null 原型对象，展开成普通对象再深比较。
    assert.deepEqual({ ...old }, { kind: 'CONFIG', owner_id: 'system', source: 'LEGACY' });

    const index = db.get<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_skill_owner'`,
    );
    assert.ok(index, '迁移后应重建 idx_skill_owner 索引');

    const prefs = db.get<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_prefs'`,
    );
    assert.ok(prefs, '老库升级后应存在 user_prefs 表');
  } finally {
    // Db 没有暴露 close()，测试里直接关闭内部连接，确保 Windows 能删掉临时目录。
    try {
      (db as unknown as { db?: DatabaseSync } | null)?.db?.close();
    } catch {
      // 连接已关闭或构造失败时忽略。
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});