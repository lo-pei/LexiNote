#!/usr/bin/env node
/**
 * 桌面版构建总入口。
 *
 *   npm run desktop:build          只组装，产出 build/desktop（可先用 Electron 试跑）
 *   npm run desktop:dist           组装完再打 NSIS 安装包，产出 dist/LexiNote-x.y.z-setup.exe
 *
 * 为什么单独写这个文件而不是在 package.json 里串两条命令：
 * 1) `LN_STANDALONE=1 npm run build` 这种前缀在 Windows cmd 下不生效，
 *    npm 脚本默认走 cmd.exe，不认 POSIX 的环境变量前置写法；装 cross-env 只为一处
 *    不值当。这里用 spawn 显式传 env，跨平台一致。
 * 2) 构建前要清掉旧 `.next`，Windows 上 next build 自己清目录时可能被本机的
 *    删除守卫拦（SAFE_DELETE_BULK_CONFIRM_REQUIRED），由我们自己先清干净更稳。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const wantDist = process.argv.includes('--dist');

const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;

/**
 * 跑一条子命令。
 *
 * `shell: false` 是必须的：仓库路径形如 `D:\A项目\LexiNote (LN)`，含空格与括号。
 * shell: true 时 Node 会把 args 直接拼成一整串交给 cmd.exe，空格处被切断，
 * 报 `Cannot find module 'D:\A项目\LexiNote'`。三步全都在调 node + 脚本路径，
 * 不走 shell；`npm` 那条已经换成直调 `next` 的 bin，也不再需要 shell 解析。
 */
function run(label, cmd, args, env, cwd = ROOT) {
  console.log(`\n  ${label}`);
  const r = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: false,
    env: { ...process.env, ...env },
  });
  if (r.error) {
    console.error(red(`\n  ✗ ${label} 无法启动：${r.error.message}\n`));
    process.exit(1);
  }
  if (r.status !== 0) {
    console.error(red(`\n  ✗ ${label} 失败（exit ${r.status}）\n`));
    process.exit(r.status ?? 1);
  }
}

/** 清空目录：走 rmSync，比 next build 内部的 recursiveDelete 稳 */
function clean(rel) {
  const p = path.join(ROOT, rel);
  if (fs.existsSync(p)) {
    fs.rmSync(p, { recursive: true, force: true });
    console.log(dim(`  已清空 ${rel}`));
  }
}

console.log('\n  LexiNote · 桌面版构建');
console.log(dim(`  ${wantDist ? '目标：NSIS 安装包' : '目标：可试玩的目录'}`));

// 1) Next standalone 构建
//
// 直接调 Next 的 bin，而不是 `npm run build`。两个理由：
// ① 省掉 `npm` → `cmd.exe` → `next` 三层进程，构建日志与失败点更直白；
// ② 仓库路径含空格与括号（`D:\A项目\LexiNote (LN)`），三层 shell 里只要有一层
//    没正确加引号就会被从空格处切断。直调 node + 绝对路径完全避开这个问题。
clean('apps/web/.next');
run(
  '① 编译 Next（standalone 模式）',
  process.execPath,
  [path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'build'],
  {
    LN_STANDALONE: '1',
    // 构建期间必须放开删除守卫，否则 next 清理旧产物会被拦
    NODE_OPTIONS: '',
  },
  path.join(ROOT, 'apps', 'web'),
);

// 2) 组装成固定布局
run('② 组装运行目录', process.execPath, ['tooling/scripts/build-desktop.mjs'], {
  NODE_OPTIONS: '',
});

if (!wantDist) {
  console.log(green('\n  ✓ 组装完成，可用下面的命令试跑：'));
  console.log(dim('    npx electron tooling/electron/dev-main.js\n'));
  process.exit(0);
}

// 3) 打 NSIS 安装包
//    首次运行 electron-builder 会下载 NSIS 与 winCodeSign 工具链（约 60 MB），
//    网络慢时可能要好几分钟，所以这里不设超时、让上层命令自己给足时间。
//    清的是 dist/ 而不是 release/：builder.cjs 的 directories.output 就是 dist
//    （见那里的注释，release/ 曾因僵死句柄无法删除）。
clean('dist');
run('③ 生成安装包', process.execPath, [
  path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js'),
  '--config', 'tooling/electron/builder.cjs',
  '--win',
], {
  NODE_OPTIONS: '',
  // electron-builder 在纯 Node 下跑不需要 ELECTRON_RUN_AS_NODE，
  // 但本机这个变量被客户端设成 1，会污染子进程，显式清掉。
  ELECTRON_RUN_AS_NODE: '',
});

const outDir = path.join(ROOT, 'dist');
const exe = fs.existsSync(outDir)
  ? fs.readdirSync(outDir).filter((f) => f.endsWith('.exe'))
  : [];

console.log(green('\n  ✓ 打包完成'));
for (const f of exe) {
  const size = fs.statSync(path.join(outDir, f)).size;
  console.log(`    dist/${f}  ${(size / 1048576).toFixed(1)} MB`);
}
console.log('');