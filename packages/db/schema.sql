-- LexiNote schema (SQLite dialect)
-- 与 prisma/schema.prisma 的模型一一对应；JSON 列以 TEXT 存储并在仓储层解析。

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- 一次性初始化标记（内置词库是否已灌入等），避免每次启动重复写入。
CREATE TABLE IF NOT EXISTS app_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 账号即学号（教师为工号）。email 退居联系方式，可为空。
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  login_no      TEXT NOT NULL UNIQUE,
  email         TEXT UNIQUE,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'STUDENT' CHECK (role IN ('ADMIN','TEACHER','STUDENT')),
  password_hash TEXT NOT NULL,
  last_login_at      TEXT,
  password_changed_at TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  avatar        TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

/* ── 班级（教学班） ────────────────────────────────────────
   join_code 是 6 位班级码，教师可随时重置或关闭；
   邀请走 class_invites.token，可限次数与有效期。       */

CREATE TABLE IF NOT EXISTS classes (
  id          TEXT PRIMARY KEY,
  teacher_id  TEXT NOT NULL REFERENCES users(id),
  name        TEXT NOT NULL,
  term        TEXT,
  description TEXT,
  join_code   TEXT NOT NULL UNIQUE,
  join_open   INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_classes_teacher ON classes(teacher_id);

CREATE TABLE IF NOT EXISTS class_members (
  id           TEXT PRIMARY KEY,
  class_id     TEXT NOT NULL REFERENCES classes(id),
  user_id      TEXT NOT NULL REFERENCES users(id),
  login_no     TEXT,
  display_name TEXT,
  member_role  TEXT NOT NULL DEFAULT 'STUDENT' CHECK (member_role IN ('STUDENT','ASSISTANT')),
  source       TEXT NOT NULL DEFAULT 'CODE' CHECK (source IN ('CODE','INVITE','INVITED','MANUAL')),
  invited_by   TEXT REFERENCES users(id),
  joined_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (class_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_class_members_user ON class_members(user_id);
CREATE INDEX IF NOT EXISTS idx_class_members_class ON class_members(class_id, joined_at);

CREATE TABLE IF NOT EXISTS class_invites (
  id          TEXT PRIMARY KEY,
  class_id    TEXT NOT NULL REFERENCES classes(id),
  token       TEXT NOT NULL UNIQUE,
  created_by  TEXT NOT NULL REFERENCES users(id),
  note        TEXT,
  max_uses    INTEGER NOT NULL DEFAULT 0,
  used_count  INTEGER NOT NULL DEFAULT 0,
  expires_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_class_invites_class ON class_invites(class_id, created_at DESC);

CREATE TABLE IF NOT EXISTS courses (
  id          TEXT PRIMARY KEY,
  teacher_id  TEXT NOT NULL REFERENCES users(id),
  class_id    TEXT REFERENCES classes(id),
  title       TEXT NOT NULL,
  description TEXT,
  term        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS enrollments (
  id          TEXT PRIMARY KEY,
  student_id  TEXT NOT NULL REFERENCES users(id),
  course_id   TEXT NOT NULL REFERENCES courses(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, course_id)
);

-- 教材书目：一本书一行。章节正文仍存 documents（kind = 'TEXTBOOK'），
-- 用 documents.textbook_id 归拢，避免为大部头教材另建一套渲染链路。
CREATE TABLE IF NOT EXISTS textbooks (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  subtitle    TEXT,
  author      TEXT NOT NULL,
  publisher   TEXT NOT NULL,
  edition     TEXT,
  year        TEXT,
  isbn        TEXT,
  description TEXT,
  owner_id    TEXT NOT NULL REFERENCES users(id),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS documents (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL REFERENCES users(id),
  course_id     TEXT REFERENCES courses(id),
  parent_doc_id TEXT REFERENCES documents(id),
  textbook_id   TEXT REFERENCES textbooks(id),
  chapter_no    INTEGER,
  -- 英文法律篇目：分类代码、篇目标识、官网发布/更新日期，归拢成「英文法律专题」目录
  legal_slug    TEXT,
  legal_category TEXT,
  legal_published_on TEXT,
  title         TEXT NOT NULL,
  subtitle      TEXT,
  -- 课件列表的分组标题（如「Topic 2 · 宪法解释」），空则按平铺列表显示
  section_label TEXT,
  content       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED')),
  kind          TEXT NOT NULL DEFAULT 'NOTE' CHECK (kind IN ('COURSEWARE','NOTE','TEXTBOOK','LAW')),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  -- 教材章节与法律篇目的字数，导入时物化一次。正文只读不改，物化不会失效；
  -- 若在目录页逐篇解析 JSON 现算，一本 22 章的教材要解析七十余万字。
  word_count    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_documents_course ON documents(course_id, kind, status);
CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents(owner_id, kind);
-- idx_documents_textbook / idx_documents_legal 建在 db.ts 的 migrate() 里：
-- 老库的 documents 表要先重建出这些列，本文件是整段 exec，索引跑到前面会整体失败。

CREATE TABLE IF NOT EXISTS document_snapshots (
  id          TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  content     TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_snapshots_doc ON document_snapshots(document_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sidebar_items (
  id         TEXT PRIMARY KEY,
  doc_id     TEXT NOT NULL REFERENCES documents(id),
  type       TEXT NOT NULL CHECK (type IN ('EXTENSION','ARTICLE','TEACHER_NOTE')),
  title      TEXT NOT NULL,
  content    TEXT NOT NULL,
  level      TEXT NOT NULL DEFAULT 'OPTIONAL' CHECK (level IN ('REQUIRED','OPTIONAL')),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sidebar_doc ON sidebar_items(doc_id, sort_order);

CREATE TABLE IF NOT EXISTS translation_templates (
  id             TEXT PRIMARY KEY,
  source_hash    TEXT NOT NULL UNIQUE,
  source_text    TEXT NOT NULL,
  translation    TEXT NOT NULL,
  lang_pair      TEXT NOT NULL DEFAULT 'en-zh',
  term_overrides TEXT,
  created_by     TEXT NOT NULL REFERENCES users(id),
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vocabulary_entries (
  id            TEXT PRIMARY KEY,
  term          TEXT NOT NULL,
  phonetic      TEXT,
  definition_zh TEXT NOT NULL,
  definition_en TEXT,
  examples      TEXT,
  legal_domain  TEXT,
  origin        TEXT NOT NULL DEFAULT 'USER' CHECK (origin IN ('USER','GLOSSARY')),
  UNIQUE (term, definition_zh)
);

CREATE TABLE IF NOT EXISTS wordbooks (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'CUSTOM' CHECK (kind IN ('CUSTOM','GLOSSARY')),
  description TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS wordbook_items (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id),
  wordbook_id    TEXT NOT NULL REFERENCES wordbooks(id),
  entry_id       TEXT NOT NULL REFERENCES vocabulary_entries(id),
  source_type    TEXT NOT NULL CHECK (source_type IN ('COURSE','DOCUMENT','FORUM','MANUAL')),
  source_doc_id  TEXT,
  source_context TEXT,
  mastery_level  INTEGER NOT NULL DEFAULT 0,
  added_at       TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (wordbook_id, entry_id)
);
CREATE INDEX IF NOT EXISTS idx_wordbook_items_user ON wordbook_items(user_id, added_at DESC);

CREATE TABLE IF NOT EXISTS forum_topics (
  id                  TEXT PRIMARY KEY,
  course_id           TEXT NOT NULL REFERENCES courses(id),
  author_id           TEXT NOT NULL REFERENCES users(id),
  type                TEXT NOT NULL CHECK (type IN ('QUESTION','ASSIGNMENT')),
  title               TEXT NOT NULL,
  body                TEXT NOT NULL,
  is_graded           INTEGER NOT NULL DEFAULT 0,
  due_at              TEXT,
  allowed_reply_roles TEXT NOT NULL DEFAULT '["TEACHER","STUDENT"]',
  created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_topics_course ON forum_topics(course_id, created_at DESC);

CREATE TABLE IF NOT EXISTS forum_posts (
  id             TEXT PRIMARY KEY,
  topic_id       TEXT NOT NULL REFERENCES forum_topics(id),
  author_id      TEXT NOT NULL REFERENCES users(id),
  parent_post_id TEXT REFERENCES forum_posts(id),
  body           TEXT NOT NULL,
  is_answer      INTEGER NOT NULL DEFAULT 0,
  score          INTEGER,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_posts_topic ON forum_posts(topic_id, created_at);

CREATE TABLE IF NOT EXISTS annotations (
  id          TEXT PRIMARY KEY,
  target_type TEXT NOT NULL CHECK (target_type IN ('POST','DOCUMENT_SNAPSHOT')),
  target_id   TEXT NOT NULL,
  anchor      TEXT NOT NULL,
  author_id   TEXT NOT NULL REFERENCES users(id),
  content     TEXT NOT NULL,
  is_private  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_annotations_target ON annotations(target_type, target_id);

CREATE TABLE IF NOT EXISTS learning_events (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  event_type TEXT NOT NULL,
  payload    TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_user ON learning_events(user_id, event_type, created_at);

-- 聚合表：仪表盘只读这里（说明书 §5.10 / §10.8）
CREATE TABLE IF NOT EXISTS analytics_daily (
  id                TEXT PRIMARY KEY,
  day               TEXT NOT NULL,
  course_id         TEXT NOT NULL,
  student_id        TEXT NOT NULL,
  note_saves        INTEGER NOT NULL DEFAULT 0,
  term_clicks       INTEGER NOT NULL DEFAULT 0,
  words_added       INTEGER NOT NULL DEFAULT 0,
  forum_replies     INTEGER NOT NULL DEFAULT 0,
  translation_checks INTEGER NOT NULL DEFAULT 0,
  translation_hits  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (day, course_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_analytics_course ON analytics_daily(course_id, day);

/* ── 技能 ──────────────────────────────────────────────────
   kind：CONFIG = 内容生产配置（原有那份 legal-english-note-editing）；
        AGENT  = 产品内置对话技能，owner_id 固定为 'system'；
        USER   = 使用者导入或自建的提示词技能，owner_id 为本人。
   技能按 (owner_id, name) 唯一：内置技能与个人技能可以同名而不互相覆盖，
   读取时先查本人、再查 system（见 server/modules/agent/skills.ts）。
   enabled 只影响是否出现在 agent 目录里，不删除内容。            */

CREATE TABLE IF NOT EXISTS skill_configs (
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
);
-- 技能索引不在这里建：老库的 skill_configs 还没有 owner_id 列，
-- CREATE TABLE IF NOT EXISTS 会跳过建表，紧接着的索引就会整段 exec 失败。
-- 索引统一在 db.ts 的 migrateSkills() 重建表之后创建。

-- 个人偏好（对话风格、轨迹面板、每日复习上限等），整份 JSON 存取。
-- 单独成表而不是塞 app_settings：偏好按人隔离，换账号不能串。
CREATE TABLE IF NOT EXISTS user_prefs (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  json       TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dev_logs (
  id         TEXT PRIMARY KEY,
  phase      TEXT NOT NULL,
  goal       TEXT NOT NULL,
  decisions  TEXT NOT NULL,
  status     TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

/* ── AI 辅助（方案 docs/AI-功能实施方案.md）────────────────────
   AI 只产草稿，人审才入库；日志只记长度不记原文。
   status 的取值合法性交给应用层校验，不加 CHECK——
   本项目已有 documents.kind 因 CHECK 需重建整表的先例。        */

-- 用量与失败率：只看成本与稳定性，不含任何原文
CREATE TABLE IF NOT EXISTS ai_task_log (
  id           TEXT PRIMARY KEY,
  task         TEXT NOT NULL,
  model        TEXT,
  user_id      TEXT,
  ref_id       TEXT,
  ok           INTEGER NOT NULL DEFAULT 1,
  latency_ms   INTEGER,
  prompt_chars INTEGER,
  output_chars INTEGER,
  error        TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_log_task ON ai_task_log(task, created_at DESC);

-- 术语语境释义草稿：同句同词只生成一次，审过才迁入 vocabulary_entries
CREATE TABLE IF NOT EXISTS ai_term_suggestions (
  id            TEXT PRIMARY KEY,
  term          TEXT NOT NULL,
  context_hash  TEXT NOT NULL,
  sentence      TEXT NOT NULL,
  phonetic      TEXT,
  definition_zh TEXT NOT NULL,
  example       TEXT,
  legal_domain  TEXT,
  status        TEXT NOT NULL DEFAULT 'AI_DRAFT',
  entry_id      TEXT REFERENCES vocabulary_entries(id),
  model         TEXT,
  created_by    TEXT REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (term, context_hash)
);
CREATE INDEX IF NOT EXISTS idx_ai_term_status ON ai_term_suggestions(status, created_at DESC);

-- 生词复习排期：SM-2 纯规则，模型只出题干、不决定「你会不会」
CREATE TABLE IF NOT EXISTS review_schedules (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  item_id       TEXT NOT NULL REFERENCES wordbook_items(id),
  due_on        TEXT NOT NULL,
  interval_days INTEGER NOT NULL DEFAULT 1,
  ease          REAL    NOT NULL DEFAULT 2.5,
  reps          INTEGER NOT NULL DEFAULT 0,
  lapses        INTEGER NOT NULL DEFAULT 0,
  last_grade    INTEGER,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_review_due ON review_schedules(user_id, due_on);

-- 复习题干缓存：同一个词只生成一次，全班共用
CREATE TABLE IF NOT EXISTS review_questions (
  id         TEXT PRIMARY KEY,
  item_id    TEXT NOT NULL REFERENCES wordbook_items(id),
  kind       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  model      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (item_id, kind)
);

-- 学情摘要：一天一份，避免重复调模型
CREATE TABLE IF NOT EXISTS ai_digests (
  id         TEXT PRIMARY KEY,
  course_id  TEXT NOT NULL REFERENCES courses(id),
  day        TEXT NOT NULL,
  body       TEXT NOT NULL,
  model      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (course_id, day)
);
