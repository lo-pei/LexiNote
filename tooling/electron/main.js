'use strict';
/**
 * LexiNote 桌面版主进程。
 *
 * 职责只有四件事，按顺序发生：
 *   1) 确定可写的数据目录（安装目录下的 data/），首次启动从随包素材复制一份出来；
 *   2) 用 Electron 自带的 Node（ELECTRON_RUN_AS_NODE）拉起 Next standalone 的 server.js；
 *   3) 轮询端口直到服务就绪，再开窗口，避免白屏；
 *   4) 退出时先关服务再关窗口，不留孤儿进程占端口。
 *
 * 为什么数据放安装目录而不是 %APPDATA%：
 * 用户要的是「装完就在 Program Files，学习记录看得见、拷得走」。
 * Program Files 默认不可写，所以 NSIS 安装时用 `requestedExecutionLevel: highestAvailable`
 * 拿到管理员权限，并在安装包里把 data 目录的写权限放开。
 */
const { app, BrowserWindow, shell, dialog, Menu } = require('electron');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

/** 打包后代码在 resources 下；开发时用仓库里的 build/desktop 验证同一套布局 */
const isPackaged = app.isPackaged;
const RES = process.env.LN_DEV_RES
  ? path.resolve(process.env.LN_DEV_RES)
  : isPackaged
    ? process.resourcesPath
    : path.resolve(__dirname, '..', '..', 'build', 'desktop');
const APP_DIR = isPackaged ? path.dirname(app.getPath('exe')) : path.join(RES, '..', 'dev-app');

const SERVER_DIR = path.join(RES, 'app', 'server', 'apps', 'web');

const DATA_DIR = path.join(APP_DIR, 'data');
const SEED_DIR = path.join(RES, 'seed');
const PORT = Number(process.env.LN_PORT || 3311);
const ORIGIN = `http://127.0.0.1:${PORT}`;

/**
 * 随包素材：首次启动要复制到可写目录的东西。
 *
 * schema.sql 必须在列表里 —— db.ts 优先读 `<ASSET_DIR>/schema.sql`，
 * 读不到才退回仓库路径；装机后仓库路径根本不存在，缺了它连表都建不出来。
 */
const SEED_FILES = [
  'lexinote.db',
  'schema.sql',
  'course-plan.local.json',
  'glossary.zhang-falian.json',
  'textbook-vocab.local.json',
];

let serverProc = null;
let mainWindow = null;
let quitting = false;

const log = (...args) => console.log('[lexinote]', ...args);

/**
 * 把随包素材铺到数据目录。
 *
 * 只在文件不存在时复制，所以升级安装不会覆盖用户已有的学习记录；
 * 数据库用「存在即跳过」而不是比大小，避免升级时把学生一学期的作业冲掉。
 */
function ensureData() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const name of SEED_FILES) {
    const dest = path.join(DATA_DIR, name);
    if (fs.existsSync(dest)) continue;
    const src = path.join(SEED_DIR, name);
    if (!fs.existsSync(src)) {
      log('素材缺失，跳过：', name);
      continue;
    }
    fs.copyFileSync(src, dest);
    log('已铺入素材：', name);
  }
}

/**
 * 桌面版会话密钥。
 *
 * 以前写死一个字符串——等于把 JWT 密钥随安装包发给所有人，拿到安装包的人
 * 都能伪造任意账号的会话。现在首次启动生成 32 字节随机串存进 data/jwt-secret，
 * 以后每次启动沿用；它随 data 目录一起备份、一起迁移，卸载默认保留。
 * 用户若显式设置了 JWT_SECRET 环境变量，仍然优先。
 */
function ensureLocalSecret() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, 'jwt-secret');
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved.length >= 16) return saved;
  } catch {
    // 首次启动或文件被删：下面重新生成
  }
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, secret, { encoding: 'utf8', mode: 0o600 });
  log('已生成会话密钥：', file);
  return secret;
}

/** 试连一次端口，能连上说明服务真的在监听 */
function portOpen(port, timeout = 800) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

/**
 * 拉起 Next 服务。
 *
 * `ELECTRON_RUN_AS_NODE=1` 让 electron.exe 退化成纯 Node 运行 server.js，
 * 这样装机后不需要另装 Node，也不会多占一份运行时。
 * 端口用 3311 而不是 3100：避开开发服务器的常见端口，两者可以同时开着不打架。
 */
function startServer() {
  const serverJs = path.join(SERVER_DIR, 'server.js');
  if (!fs.existsSync(serverJs)) {
    throw new Error(`找不到服务入口：${serverJs}`);
  }

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    ELECTRON_RUN_AS_NODE: '1',
    PORT: String(PORT),
    HOSTNAME: '127.0.0.1',
    LN_DB_PATH: path.join(DATA_DIR, 'lexinote.db'),
    LN_ASSET_DIR: DATA_DIR,
    LN_SCHEMA_PATH: path.join(DATA_DIR, 'schema.sql'),
    // 桌面版走 http://127.0.0.1，浏览器会丢弃带 Secure 的 cookie。
    // 不豁免的话登录能成功但会话一进页面就丢，表现为不停被弹回登录页。
    LN_COOKIE_INSECURE: '1',
    JWT_SECRET: process.env.JWT_SECRET || ensureLocalSecret(),
    // 代理会让 127.0.0.1 也走代理，本地回环必须绕过
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  };
  delete env.NODE_OPTIONS;

  serverProc = spawn(process.execPath, [serverJs], {
    cwd: SERVER_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  serverProc.stdout.on('data', (d) => process.stdout.write('[next] ' + d));
  serverProc.stderr.on('data', (d) => process.stderr.write('[next] ' + d));

  serverProc.on('exit', (code, signal) => {
    log(`服务退出 code=${code} signal=${signal}`);
    serverProc = null;
    if (!quitting) {
      dialog.showErrorBox(
        '服务意外退出',
        `LexiNote 的本地服务已停止（code ${code}）。\n请重新打开程序；若反复出现，请查看安装目录下的日志。`
      );
      app.quit();
    }
  });
}

async function waitReady(timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await portOpen(PORT)) return true;
    await new Promise((r) => setTimeout(r, 350));
  }
  return false;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#f5f2ec',
    title: 'LexiNote',
    autoHideMenuBar: true,
    webPreferences: {
      // 页面本身不需要 Node 能力，保持隔离
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // 站内链接留在窗口内，外链交给系统浏览器
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(ORIGIN)) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(ORIGIN)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(`${ORIGIN}/login`);
}

/** 只允许开一个实例，第二次双击直接把已有窗口提到前面 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      ensureData();
      startServer();

      const ok = await waitReady();
      if (!ok) {
        dialog.showErrorBox(
          '启动超时',
          '本地服务在 60 秒内没有就绪。可能是端口被占用或文件被拦截，请重启程序。'
        );
        app.quit();
        return;
      }
      createWindow();
    } catch (err) {
      dialog.showErrorBox('启动失败', String(err && err.message ? err.message : err));
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    quitting = true;
    if (serverProc) {
      try {
        serverProc.kill();
      } catch {
        /* 已退出 */
      }
      serverProc = null;
    }
  });
}