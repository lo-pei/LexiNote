'use strict';
/**
 * electron-builder afterPack 钩子。
 *
 * 唯一职责：把 Next standalone 的 `node_modules` 补进 resources/app/server。
 *
 * 为什么不能交给 extraResources 做：
 * electron-builder 的复制过滤器（app-builder-lib/out/util/filter.js）里有一句
 *   if (relative === "node_modules") return false;
 * 专门剔除复制源**根部**的 node_modules。而我们的 node_modules 恰好就在
 * `build/desktop/app/server/node_modules`，于是整个 Next 运行时依赖被静默丢掉，
 * 打包后的程序启动即报 `Cannot find module 'next'`。（2026-11-06 实测）
 *
 * 用 filter 里的 `node_modules/**` 之类写法也绕不开，那条判断在 pattern 之前执行。
 * 所以只能等 electron-builder 把别的文件铺完（afterPack），自己再拷一遍。
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/**
 * 用系统工具而不是 fs.cpSync：本机 fs.cpSync 拷上千文件时会被沙箱静默杀掉（SIGKILL，无异常）。
 * Windows 用自带 robocopy（不依赖 Git Bash 的 cp），其他平台用 `cp -r`。
 * robocopy 退出码 0–7 算成功，≥8 才是错误。
 */
function copyTree(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (process.platform === 'win32') {
    let status = 0;
    try {
      execFileSync('robocopy', [src, dest, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], { stdio: 'pipe' });
    } catch (error) {
      status = typeof error.status === 'number' ? error.status : 16;
    }
    if (status >= 8) {
      throw new Error(`robocopy 拷贝失败（退出码 ${status}）：${src} → ${dest}`);
    }
  } else {
    execFileSync('cp', ['-r', `${src}/.`, dest], { stdio: 'inherit' });
  }
}

exports.default = async function afterPack(context) {
  const { appOutDir, packager } = context;
  const projectDir = packager.projectDir;

  const srcServer = path.join(projectDir, 'build', 'desktop', 'app', 'server');
  const destServer = path.join(appOutDir, 'resources', 'app', 'server');

  if (!fs.existsSync(srcServer)) {
    throw new Error(`缺少打包源目录：${srcServer}（先跑 npm run desktop:build）`);
  }
  if (!fs.existsSync(destServer)) {
    throw new Error(`找不到目标目录：${destServer}`);
  }

  const srcModules = path.join(srcServer, 'node_modules');
  const destModules = path.join(destServer, 'node_modules');

  if (fs.existsSync(srcModules) && !fs.existsSync(destModules)) {
    console.log('  · 补拷 Next 运行时依赖 node_modules');
    copyTree(srcModules, destModules);
  }

  // 补拷后自检：server.js 必须有 node_modules/next 才能启动
  const probe = path.join(destModules, 'next');
  if (!fs.existsSync(probe)) {
    throw new Error(`node_modules 补齐失败，缺少 ${probe}`);
  }
  console.log('  · node_modules 补齐完成');
};