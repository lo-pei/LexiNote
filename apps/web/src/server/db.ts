import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * 数据层入口。
 *
 * 运行时使用 Node 22 内置的 `node:sqlite`：无需原生编译，克隆即可运行。
 * 数据契约见 prisma/schema.prisma（生产环境 PostgreSQL 15+ / JSONB）；
 * 本地 SQLite 适配器与之字段、约束、索引一一对应，切换时只替换本文件与仓储中的方言。
 */

function findRepoRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    if (fs.existsSync(path.join(dir, 'packages', 'db', 'schema.sql'))) return dir;
    const next = path.dirname(dir);
    if (next === dir) break;
    dir = next;
  }
  return process.cwd();
}

export const REPO_ROOT = findRepoRoot();

/**
 * 素材目录：数据库与几份 json（课表、术语表、教材词表）所在处。
 *
 * 桌面版把程序装在 Program Files、数据放在安装目录的 data/，此时进程 cwd 在
 * standalone 的 server 目录里，靠 REPO_ROOT 找不到素材，必须由 LN_ASSET_DIR 指过去。
 * Web 版不设这个变量，行为与从前完全一致。
 */
export const ASSET_DIR = process.env.LN_ASSET_DIR
  ? path.resolve(process.env.LN_ASSET_DIR)
  : path.join(REPO_ROOT, 'data');

export const DB_PATH = process.env.LN_DB_PATH
  ? path.resolve(REPO_ROOT, process.env.LN_DB_PATH)
  : path.join(ASSET_DIR, 'lexinote.db');

/**
 * schema.sql 的位置。打包后它不在 REPO_ROOT 下，由 LN_SCHEMA_PATH 指到随包素材里；
 * 没设就先看 ASSET_DIR，再退回仓库结构，兼容本地开发与 CI。
 */
const SCHEMA_FILE = (() => {
  if (process.env.LN_SCHEMA_PATH) return path.resolve(process.env.LN_SCHEMA_PATH);
  const besideAssets = path.join(ASSET_DIR, 'schema.sql');
  if (fs.existsSync(besideAssets)) return besideAssets;
  return path.join(REPO_ROOT, 'packages', 'db', 'schema.sql');
})();

type Param = string | number | null;

export class Db {
  private readonly db: DatabaseSync;
  private readonly file: string;

  constructor(file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    const schema = fs.readFileSync(SCHEMA_FILE, 'utf8');
    this.db.exec(schema);
    this.migrate();
  }

  /**
   * 旧库迁移：schema.sql 里的 CREATE TABLE IF NOT EXISTS 不会改动既有表结构，
   * 因此这里补两件事——把 users 换成以 login_no 为账号的形态，以及给 courses 补 class_id。
   * 用户表无法靠 ALTER 去掉 email 的 NOT NULL，只能重建；重建期间必须关掉外键约束。
   */
  private migrate(): void {
    const userCols = this.columns('users');
    const emailCol = userCols.find((c) => c.name === 'email');
    const hasLoginNo = userCols.some((c) => c.name === 'login_no');

    if (!hasLoginNo || emailCol?.notnull === 1) {
      this.db.exec('PRAGMA foreign_keys = OFF');
      try {
        this.db.exec('BEGIN');
        this.db.exec(`
          CREATE TABLE users__rebuild (
            id            TEXT PRIMARY KEY,
            login_no      TEXT NOT NULL UNIQUE,
            email         TEXT UNIQUE,
            name          TEXT NOT NULL,
            role          TEXT NOT NULL DEFAULT 'STUDENT' CHECK (role IN ('ADMIN','TEACHER','STUDENT')),
            password_hash TEXT NOT NULL,
            created_at    TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
          )`);

        const loginNoExpr = hasLoginNo
          ? `COALESCE(NULLIF(lower(login_no), ''), NULLIF(lower(substr(email, 1, instr(email, '@') - 1)), ''), id)`
          : `COALESCE(NULLIF(lower(substr(email, 1, instr(email, '@') - 1)), ''), id)`;

        this.db.exec(`
          INSERT INTO users__rebuild (id, login_no, email, name, role, password_hash, created_at, updated_at)
          SELECT id, ${loginNoExpr}, NULLIF(email, ''), name, role, password_hash, created_at, updated_at
          FROM users`);

        this.db.exec('DROP TABLE users');
        this.db.exec('ALTER TABLE users__rebuild RENAME TO users');
        this.db.exec('COMMIT');
        console.warn('[db] users 表已迁移为「学号登录」结构，登录账号取原邮箱前缀。');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      } finally {
        this.db.exec('PRAGMA foreign_keys = ON');
      }
    }

    // 账号运维：最近登录、口令变更时间（用于收回旧会话）、临时口令标记、
    // 头像（256×256 的 data URL）。都是新增列，老库靠 ALTER 补齐；新库由 schema.sql 直接建出。
    const accountCols = this.columns('users');
    const accountColumns: [string, string][] = [
      ['last_login_at', 'TEXT'],
      ['password_changed_at', 'TEXT'],
      ['must_change_password', 'INTEGER NOT NULL DEFAULT 0'],
      ['avatar', 'TEXT'],
    ];
    for (const [name, ddl] of accountColumns) {
      if (!accountCols.some((c) => c.name === name)) {
        this.db.exec(`ALTER TABLE users ADD COLUMN ${name} ${ddl}`);
      }
    }

    if (!this.columns('courses').some((c) => c.name === 'class_id')) {
      this.db.exec('ALTER TABLE courses ADD COLUMN class_id TEXT REFERENCES classes(id)');
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_courses_class ON courses(class_id)');

    // 词表分「自建」与「内置术语表」两类；词条区分用户自建与内置词库来源。
    if (!this.columns('wordbooks').some((c) => c.name === 'kind')) {
      this.db.exec(`ALTER TABLE wordbooks ADD COLUMN kind TEXT NOT NULL DEFAULT 'CUSTOM'`);
    }
    if (!this.columns('vocabulary_entries').some((c) => c.name === 'origin')) {
      this.db.exec(`ALTER TABLE vocabulary_entries ADD COLUMN origin TEXT NOT NULL DEFAULT 'USER'`);
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_vocab_origin ON vocabulary_entries(origin)');

    this.migrateDocuments();
    this.migrateAi();
    this.migrateSearch();
    this.migrateChat();
    this.migrateSkills();
  }

  /**
   * 技能表迁移：由「每个名字一行」扩成「按 (owner_id, name) 唯一」的两层技能。
   *
   * 老库只有一份内容生产 YAML（legal-english-note-editing）。它既不属于内置
   * 对话技能，也不属于任何个人，因此重建时落成 kind='CONFIG'、owner='system'，
   * 与原读取路径（按 name 查）保持兼容；unique(name) 换成 unique(owner_id, name)，
   * 个人技能和内置技能才能同名而不互相覆盖。
   *
   * 与 users / documents 两次重建同一套做法：关外键、事务、失败回滚。
   */
  private migrateSkills(): void {
    // 打包版的 schema.sql 可能还是旧的：user_prefs 在这里兜底建一次
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_prefs (
        user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        json       TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`);

    const exists = this.db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'skill_configs'`)
      .get() as { sql: string } | undefined;
    if (!exists) return;

    const cols = this.columns('skill_configs');
    const hasOwner = cols.some((c) => c.name === 'owner_id');
    const hasKind = cols.some((c) => c.name === 'kind');
    const hasEnabled = cols.some((c) => c.name === 'enabled');
    const hasDescription = cols.some((c) => c.name === 'description');
    const hasSource = cols.some((c) => c.name === 'source');
    const oldUniqueName = exists.sql.includes('name       TEXT NOT NULL UNIQUE') || exists.sql.includes('name TEXT NOT NULL UNIQUE');

    if (!hasOwner || !hasKind || !hasEnabled || !hasDescription || !hasSource || oldUniqueName) {
      const pick = (name: string, fallback: string) => (cols.some((c) => c.name === name) ? name : fallback);
      this.db.exec('PRAGMA foreign_keys = OFF');
      try {
        this.db.exec('BEGIN');
        this.db.exec(`
          CREATE TABLE skill_configs__rebuild (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            kind        TEXT NOT NULL DEFAULT 'CONFIG',
            owner_id    TEXT NOT NULL DEFAULT 'system',
            yaml        TEXT NOT NULL,
            version     INTEGER NOT NULL DEFAULT 1,
            enabled     INTEGER NOT NULL DEFAULT 1,
            description TEXT,
            source      TEXT NOT NULL DEFAULT 'SEED',
            updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (owner_id, name)
          )`);
        this.db.exec(`
          INSERT INTO skill_configs__rebuild
            (id, name, kind, owner_id, yaml, version, enabled, description, source, updated_at)
          SELECT id, name,
                 ${pick('kind', `'CONFIG'`)},
                 ${pick('owner_id', `'system'`)},
                 yaml,
                 ${pick('version', '1')},
                 ${pick('enabled', '1')},
                 ${pick('description', 'NULL')},
                 ${pick('source', `'LEGACY'`)},
                 ${pick('updated_at', `datetime('now')`)}
          FROM skill_configs`);
        this.db.exec('DROP TABLE skill_configs');
        this.db.exec('ALTER TABLE skill_configs__rebuild RENAME TO skill_configs');
        this.db.exec('COMMIT');
        console.warn('[db] skill_configs 已迁移：支持内置 / 个人两层技能，唯一键改为 (owner_id, name)。');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      } finally {
        this.db.exec('PRAGMA foreign_keys = ON');
      }
    }

    this.db.exec('CREATE INDEX IF NOT EXISTS idx_skill_owner ON skill_configs(owner_id, kind, enabled)');
  }

  /**
   * 对话首页与会话级配置的表。
   *
   * 为什么四张表全放这里、不进 `schema.sql`：schema.sql 的 `exec` 是整段执行的，
   * 任何一条语句在老库上失败，后面的建表就全不执行（documents 加索引那次踩过）。
   * 这里的语句全部是 `IF NOT EXISTS`，放迁移里既幂等，也不必担心打包时漏拷 schema.sql。
   *
   * 会话按用户隔离；消息随会话级联删除；附件只存解析后的纯文本——
   * 原始文件不落盘，省掉一套文件生命周期管理，教学场景也不需要回下载原件。
   */
  private migrateChat(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chat_threads (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title      TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_chat_threads_user ON chat_threads(user_id, updated_at DESC)');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id          TEXT PRIMARY KEY,
        thread_id   TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
        role        TEXT NOT NULL,
        content     TEXT NOT NULL,
        sources     TEXT,
        engine      TEXT,
        scope       TEXT,
        attachments TEXT,
        created_at  TEXT NOT NULL
      )`);
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages(thread_id, created_at)');

    // 轨迹：这一轮调了几次模型、命中哪个技能、用过哪些工具、各花多久。
    // 只存结构化摘要（工具名、参数摘要、耗时、命中数），**不存材料正文**。
    if (!this.columns('chat_messages').some((c) => c.name === 'trace')) {
      this.db.exec('ALTER TABLE chat_messages ADD COLUMN trace TEXT');
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chat_attachments (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name       TEXT NOT NULL,
        ext        TEXT NOT NULL,
        size       INTEGER NOT NULL,
        chars      INTEGER NOT NULL,
        text       TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
  }

  /**
   * 文档表迁移：documents 的 kind 带 CHECK 约束，SQLite 无法 ALTER 放宽，
   * 只能重建表。每次新增一种文档类型都要走一遍，因此这里的判断按「缺哪一种」写，
   * 重建时按现有列取值，教材章节的 textbook_id / chapter_no 不会被这次迁移抹掉。
   * 判断依据直接读 sqlite_master 里的建表语句，比看列更准确——
   * 列都在但 CHECK 仍旧限制旧类型的情况同样要重建。
   */
  private migrateDocuments(): void {
    const row = this.db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'documents'`)
      .get() as { sql: string } | undefined;
    const needsRebuild = Boolean(row && !row.sql.includes("'LAW'"));

    if (needsRebuild) {
      const cols = this.columns('documents');
      const pick = (name: string, fallback: string) => (cols.some((c) => c.name === name) ? name : fallback);

      this.db.exec('PRAGMA foreign_keys = OFF');
      try {
        this.db.exec('BEGIN');
        this.db.exec(`
          CREATE TABLE documents__rebuild (
            id            TEXT PRIMARY KEY,
            owner_id      TEXT NOT NULL REFERENCES users(id),
            course_id     TEXT REFERENCES courses(id),
            parent_doc_id TEXT REFERENCES documents(id),
            textbook_id   TEXT REFERENCES textbooks(id),
            chapter_no    INTEGER,
            legal_slug    TEXT,
            legal_category TEXT,
            legal_published_on TEXT,
            title         TEXT NOT NULL,
            subtitle      TEXT,
            content       TEXT NOT NULL,
            status        TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED')),
            kind          TEXT NOT NULL DEFAULT 'NOTE' CHECK (kind IN ('COURSEWARE','NOTE','TEXTBOOK','LAW')),
            sort_order    INTEGER NOT NULL DEFAULT 0,
            word_count    INTEGER NOT NULL DEFAULT 0,
            created_at    TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
            deleted_at    TEXT
          )`);
        this.db.exec(`
          INSERT INTO documents__rebuild
            (id, owner_id, course_id, parent_doc_id, textbook_id, chapter_no,
             legal_slug, legal_category, legal_published_on,
             title, subtitle, content, status, kind, sort_order, word_count, created_at, updated_at, deleted_at)
          SELECT id, owner_id, course_id, parent_doc_id,
                 ${pick('textbook_id', 'NULL')}, ${pick('chapter_no', 'NULL')},
                 ${pick('legal_slug', 'NULL')}, ${pick('legal_category', 'NULL')},
                 ${pick('legal_published_on', 'NULL')},
                 title, subtitle, content, status, kind, sort_order, ${pick('word_count', '0')},
                 created_at, updated_at, deleted_at
          FROM documents`);
        this.db.exec('DROP TABLE documents');
        this.db.exec('ALTER TABLE documents__rebuild RENAME TO documents');
        this.db.exec('COMMIT');
        console.warn('[db] documents 表已重建：kind 放宽至四种类型，并补出英文法律的两列。');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      } finally {
        this.db.exec('PRAGMA foreign_keys = ON');
      }
    } else {
      // 新库走 schema.sql，这里只兜底列缺失的情况
      const cols = this.columns('documents');
      if (!cols.some((c) => c.name === 'textbook_id')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN textbook_id TEXT REFERENCES textbooks(id)');
      }
      if (!cols.some((c) => c.name === 'chapter_no')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN chapter_no INTEGER');
      }
      if (!cols.some((c) => c.name === 'legal_slug')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN legal_slug TEXT');
      }
      if (!cols.some((c) => c.name === 'legal_category')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN legal_category TEXT');
      }
      if (!cols.some((c) => c.name === 'legal_published_on')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN legal_published_on TEXT');
      }
      if (!cols.some((c) => c.name === 'word_count')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN word_count INTEGER NOT NULL DEFAULT 0');
      }
      if (!cols.some((c) => c.name === 'section_label')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN section_label TEXT');
      }
    }

    this.db.exec('CREATE INDEX IF NOT EXISTS idx_documents_course ON documents(course_id, kind, status)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents(owner_id, kind)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_documents_textbook ON documents(textbook_id, chapter_no)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_documents_legal ON documents(legal_category, sort_order)');
    this.db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_legal_slug ON documents(legal_slug) WHERE legal_slug IS NOT NULL',
    );
  }

  /**
   * AI 辅助相关的增量迁移（方案 docs/AI-功能实施方案.md §3）。
   *
   * 新表由构造阶段的 schema.sql 自动补建（CREATE TABLE IF NOT EXISTS），这里只管加列。
   * translation_templates 补「来源」与「审核状态」：既有译文全部落 HUMAN/APPROVED，
   * 无须回填，也不影响既有的哈希查表逻辑。
   *
   * **不加 CHECK 约束**：ALTER TABLE ADD COLUMN 带 CHECK 的行为不保证，
   * 且本项目已有 documents.kind 因 CHECK 被迫重建整表的先例。取值合法性放应用层校验。
   */
  private migrateAi(): void {
    const cols = this.columns('translation_templates');
    const add = (name: string, ddl: string) => {
      if (!cols.some((c) => c.name === name)) this.db.exec(`ALTER TABLE translation_templates ADD COLUMN ${ddl}`);
    };
    add('source', `source TEXT NOT NULL DEFAULT 'HUMAN'`);
    add('status', `status TEXT NOT NULL DEFAULT 'APPROVED'`);
    add('model', 'model TEXT');
    add('reviewed_by', 'reviewed_by TEXT REFERENCES users(id)');
    add('reviewed_at', 'reviewed_at TEXT');

    this.db.exec('CREATE INDEX IF NOT EXISTS idx_translation_status ON translation_templates(status)');

    // 对话链路的观测字段（方案 §观测）。
    // 只有任务名、耗时、字符数的话，「为什么它没查资料」「检索是空结果还是报错」
    // 在日志里完全看不见——这两件事恰恰是排查首页 agent 的全部内容。
    // 存的是结构化摘要（scope/needs/queries/命中数/越界引用数），**不存提问原文**。
    if (!this.columns('ai_task_log').some((c) => c.name === 'detail')) {
      this.db.exec('ALTER TABLE ai_task_log ADD COLUMN detail TEXT');
    }
  }

  /**
   * 全文检索索引（FTS5）。
   *
   * 分词器用 `trigram` 而不是默认的 `unicode61`：后者把连续中文当成一个词，
   * 实测搜「对价」命中 0 条——中文检索等于不可用。trigram 支持中英文子串匹配
   * （不区分大小写、支持 `前缀*`），代价是索引体积，本库实测 +26MB，可接受。
   *
   * trigram 的硬限制是查询不足 3 个字符无法匹配（「对价」「de」都查不到），
   * 这类短词由 `server/modules/search.ts` 走 LIKE 后备（实测全库扫描 35ms）。
   *
   * 虚拟表放在迁移里而不是 schema.sql：schema.sql 要能在老库上整段 exec，
   * 虚拟表一旦依赖新列就会让整段失败（documents 加索引那次踩过）。
   */
  private migrateSearch(): void {
    this.db.exec(
      `CREATE VIRTUAL TABLE IF NOT EXISTS doc_fts USING fts5(
         doc_id UNINDEXED,
         title,
         body,
         tokenize = 'trigram'
       )`,
    );
  }

  /** 一次性初始化标记：键存在即视为已完成 */
  meta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?').run(
      key,
      value,
      value,
    );
  }

  private columns(table: string): { name: string; notnull: number }[] {
    return this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; notnull: number }[];
  }

  all<T>(sql: string, ...params: Param[]): T[] {
    return this.db.prepare(sql).all(...params) as T[];
  }

  get<T>(sql: string, ...params: Param[]): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined;
  }

  run(sql: string, ...params: Param[]): { changes: number | bigint; lastInsertRowid: number | bigint } {
    return this.db.prepare(sql).run(...params);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /**
   * 在线备份：把当前库完整写一份到 dest。
   *
   * Node 23.8+ 用内置的 `backup()`（WAL 模式下也安全，不用停服务）；
   * Node 22 没有这个方法，退化为「先 checkpoint 把 WAL 收进主库，再复制文件」——
   * 单进程下一旦 checkpoint 完成就没有并发写入，复制是安全的。
   */
  async backupTo(dest: string): Promise<void> {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const candidate = this.db as unknown as { backup?: (target: string) => Promise<void> };
    if (typeof candidate.backup === 'function') {
      await candidate.backup(dest);
      return;
    }
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    fs.copyFileSync(this.file, dest);
  }
}

const globalForDb = globalThis as unknown as { __lnDb?: Db };

export function getDb(): Db {
  if (!globalForDb.__lnDb) globalForDb.__lnDb = new Db(DB_PATH);
  return globalForDb.__lnDb;
}

/* ── 行解析助手 ─────────────────────────────────────────── */

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value as T;
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function id(prefix = ''): string {
  const raw = globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  return prefix ? `${prefix}_${raw}` : raw;
}
