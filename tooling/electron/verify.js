// 端到端验证：拉起服务 → 开窗口 → 等页面渲染 → 截图 → 记录控制台错误 → 退出。
const { app, BrowserWindow } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const RES = path.resolve(__dirname, '..', '..', 'build', 'desktop');
const APP_DIR = path.resolve(__dirname, '..', '..', 'build', 'verify-app');
const DATA = path.join(APP_DIR, 'data');
const PORT = 3402;
const SHOT = path.resolve(__dirname, '..', '..', 'build', 'shot-desktop.png');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port });
    let done = false;
    const fin = (v) => { if (done) return; done = true; s.destroy(); resolve(v); };
    s.setTimeout(700);
    s.once('connect', () => fin(true));
    s.once('timeout', () => fin(false));
    s.once('error', () => fin(false));
  });
}

app.whenReady().then(async () => {
  // 铺素材
  fs.mkdirSync(DATA, { recursive: true });
  for (const f of fs.readdirSync(path.join(RES, 'seed'))) {
    const d = path.join(DATA, f);
    if (!fs.existsSync(d)) fs.copyFileSync(path.join(RES, 'seed', f), d);
  }

  const serverJs = path.join(RES, 'app', 'server', 'apps', 'web', 'server.js');
  const env = { ...process.env, NODE_ENV: 'production', ELECTRON_RUN_AS_NODE: '1',
    PORT: String(PORT), HOSTNAME: '127.0.0.1',
    LN_DB_PATH: path.join(DATA, 'lexinote.db'), LN_ASSET_DIR: DATA,
    LN_SCHEMA_PATH: path.join(DATA, 'schema.sql'),
    NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
  delete env.NODE_OPTIONS;

  const proc = spawn(process.execPath, [serverJs], {
    cwd: path.dirname(serverJs), env, stdio: 'ignore', windowsHide: true });

  for (let i = 0; i < 80; i++) { if (await portOpen(PORT)) break; await sleep(300); }

  const win = new BrowserWindow({
    width: 1400, height: 940, show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });

  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) errors.push(message.slice(0, 160));
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    errors.push(`FAIL_LOAD ${code} ${desc} ${url}`);
  });

  await win.loadURL(`http://127.0.0.1:${PORT}/login`);
  await sleep(2500);

  // 登录后截一张内页
  const shot1 = await win.webContents.capturePage();
  fs.writeFileSync(SHOT, shot1.toPNG());
  console.log('SHOT_LOGIN=' + SHOT);
  console.log('TITLE=' + win.webContents.getTitle());
  console.log('URLLEN=' + win.webContents.getURL().length);

  // 执行登录，验证会话直通
  const res = await win.webContents.executeJavaScript(`
    (async () => {
      const r = await fetch('/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: '26320001', password: 'lexinote' }),
      });
      return r.status;
    })()
  `);
  console.log('LOGIN_STATUS=' + res);

  await win.loadURL(`http://127.0.0.1:${PORT}/plan`);
  await sleep(2000);
  const shot2 = await win.webContents.capturePage();
  fs.writeFileSync(SHOT.replace('.png', '-plan.png'), shot2.toPNG());
  console.log('SHOT_PLAN=' + SHOT.replace('.png', '-plan.png'));

  console.log('ERRORS=' + (errors.length ? errors.join(' | ') : 'none'));

  proc.kill();
  await sleep(400);
  app.quit();
});
