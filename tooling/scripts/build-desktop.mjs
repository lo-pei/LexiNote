#!/usr/bin/env node
/**
 * 桌面版组装：把 standalone 产物补齐成一份可以直接被 Electron 拉起的目录。
 *
 * Next 的 `output: 'standalone'` 只产出 server.js 与精简 node_modules，
 * **不含** `.next/static` 与 `public/`——这是官方明说的，必须自己拷。漏拷的表现是
 * 页面能返回 HTML 但 CSS/JS 全 404，界面裸奔。
 *
 * 产出布局（均为相对 `build/desktop/`）：
 *   app/server/**          server.js + node_modules + .next（不含 static）
 *   app/server/apps/web/.next/static   ← 从 apps/web/.next/static 拷
 *   app/server/apps/web/public         ← 从 apps/web/public 拷
 *   seed/                  lexinote.db + 三份 json + schema.sql
 *
 * 为什么不直接拿 `.next/standalone` 打包：
 *   electron-builder 的 files 匹配按 glob 走，standalone 里几十层 node_modules
 *   很容易被 asar 的忽略规则误伤；先落成固定布局、再用白名单收进 asar，出问题好查。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const WEB = path.join(ROOT, 'apps', 'web');
const OUT = path.join(ROOT, 'build', 'desktop');

const STANDALONE = path.join(WEB, '.next', 'standalone');
const STATIC_SRC = path.join(WEB, '.next', 'static');
const PUBLIC_SRC = path.join(WEB, 'public');
const DATA = path.join(ROOT, 'data');

const APP_SERVER = path.join(OUT, 'app', 'server');
const SEED = path.join(OUT, 'seed');

const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

function dirSize(dir) {
  let total = 0;
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return total;
}

function must(cond, message) {
  if (!cond) {
    console.error(`\n  ✗ ${message}\n`);
    process.exit(1);
  }
}

/**
 * 递归拷贝目录内容，不走 `fs.cpSync`。
 *
 * 这里要拷 1900 多个小文件，Node 的 cpSync 在本机跑到一半会被系统直接杀掉
 * （exit 127，无异常可捕获）。Windows 改用系统自带 robocopy——不依赖 Git Bash
 * 是否安装；其他平台用 `cp -r`。
 * robocopy 退出码 0–7 都算成功（1=有文件被拷，2=目标有额外面，3=两者），≥8 才是错误。
 */
function cp(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (process.platform === 'win32') {
    let status = 0;
    try {
      execFileSync('robocopy', [src, dest, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], { stdio: 'pipe' });
    } catch (error) {
      status = typeof error.status === 'number' ? error.status : 16;
    }
    if (status >= 8) {
      console.error(`\n  ✗ robocopy 拷贝失败（退出码 ${status}）：${src} → ${dest}\n`);
      process.exit(1);
    }
  } else {
    // `src/.` 让 cp 拷目录内容而不是目录本身
    execFileSync('cp', ['-r', `${src}/.`, dest], { stdio: 'inherit' });
  }
}

console.log('\n  LexiNote · 桌面版组装\n');

must(fs.existsSync(path.join(STANDALONE, 'apps', 'web', 'server.js')), 
  '找不到 standalone 产物。请先跑：LN_STANDALONE=1 npm run build');

// 旧产物先清掉，避免上一版的残留文件混进来
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// ── 1. 服务端主体 ────────────────────────────────────────────
cp(STANDALONE, APP_SERVER);
console.log('  · server.js 与 node_modules 已就位');

// ── 2. 静态资源（standalone 不含，必须补）────────────────────
const staticDest = path.join(APP_SERVER, 'apps', 'web', '.next', 'static');
cp(STATIC_SRC, staticDest);
console.log(`  · .next/static 已补齐 ${mb(dirSize(staticDest))}`);

if (fs.existsSync(PUBLIC_SRC)) {
  const publicDest = path.join(APP_SERVER, 'apps', 'web', 'public');
  cp(PUBLIC_SRC, publicDest);
  console.log(`  · public 已补齐 ${mb(dirSize(publicDest))}`);
}

// ── 3. 随包素材 ─────────────────────────────────────────────
fs.mkdirSync(SEED, { recursive: true });

const seedFiles = [
  ['lexinote.db', '数据库（含 154 篇英文法律、教材、演示账号）'],
  ['course-plan.local.json', '课程安排'],
  ['glossary.zhang-falian.json', '内置术语表'],
  ['textbook-vocab.local.json', '教材核心词'],
];
for (const [name, label] of seedFiles) {
  const src = path.join(DATA, name);
  if (!fs.existsSync(src)) {
    console.log(`  · 跳过 ${name}（不存在，应用会自行降级）`);
    continue;
  }
  fs.copyFileSync(src, path.join(SEED, name));
  console.log(`  · ${label} ${mb(fs.statSync(src).size)}`);
}

// schema.sql：运行时要读它建表/迁移
const schemaSrc = path.join(ROOT, 'packages', 'db', 'schema.sql');
must(fs.existsSync(schemaSrc), '找不到 packages/db/schema.sql');
fs.copyFileSync(schemaSrc, path.join(SEED, 'schema.sql'));
console.log('  · schema.sql 已备');

// ── 4. 体检 ─────────────────────────────────────────────────
const total = dirSize(OUT);
console.log(`\n  完成：${OUT}`);
console.log(`  合计 ${mb(total)}\n`);

const checks = [
  ['server.js', path.join(APP_SERVER, 'apps', 'web', 'server.js')],
  ['BUILD_ID', path.join(APP_SERVER, 'apps', 'web', '.next', 'BUILD_ID')],
  ['static/css', path.join(staticDest, 'css')],
  ['数据库', path.join(SEED, 'lexinote.db')],
];
let bad = 0;
for (const [label, p] of checks) {
  const ok = fs.existsSync(p);
  if (!ok) bad += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
}
if (bad) {
  console.error(`\n  ✗ 有 ${bad} 项缺失，打包会失败\n`);
  process.exit(1);
}
console.log('');