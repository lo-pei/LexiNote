/**
 * electron-builder 配置：Windows NSIS 安装包。
 *
 * 用 .cjs 而不是 .json 是因为这段说明要留在文件里 —— 严格 JSON 不允许注释，
 * 而 electron-builder 对 json 的注释容忍度依版本而变，不值得赌。
 * 调用方式：npx electron-builder --config tooling/electron/builder.cjs --win
 *
 * 三个非默认决定，都有原因：
 *
 * 1) `asar: false`（关掉归档）。
 *    Next standalone 的 server.js 会按相对路径 require 一大堆文件，asar 是只读的
 *    虚拟文件系统，`fs.existsSync` 与动态 require 在里边偶发解析失败；出问题时
 *    还要先 asar extract 才能查。关掉换来目录直读，代价只是文件数多、体积不省。
 *
 * 2) 素材与程序分两处。
 *    app/server 是程序（只读即可），seed 是首次启动要拷进安装目录的模板。
 *    两者都放在 resources 下，安装后位置固定，主进程按 resourcesPath 找。
 *
 * 3) 安装目录写权限。
 *    Program Files 默认管理员可写、普通用户只读。用户要求「数据在 exe 旁边、
 *    看得见拷得走」，所以 NSIS 用 `requestedExecutionLevel: highestAvailable` 提权装，
 *    并在 installer.nsh 里把 data 目录放开写权限，避免运行时建库失败。
 */
module.exports = {
  appId: 'cn.lexinote.desktop',
  productName: 'LexiNote',
  copyright: 'LexiNote · 法律英语交互式学习平台',

  directories: {
    // 输出到 dist/ 而不是 release/：本机曾有一个僵死句柄长期占住
    // release/win-unpacked.tmp/resources/default_app.asar，导致该目录无法删除也无法改名，
    // 打包第二步「解压 electron 后原子改名」必然 EBUSY。换目录名就绕开了。
    output: 'dist',
    buildResources: 'tooling/electron/resources',
    // 应用目录指到只含主进程的 tooling/electron：仓库根是 npm workspace，
    // 直接当 appDir 时 electron-builder 会去找根的 main（不存在），
    // 还会把整个 monorepo 的 node_modules 扫一遍。指过来后 app 里只有两个文件，
    // 真正的程序体走 extraResources 平铺到 resources/ 下。
    app: 'tooling/electron',
  },

  // appDir 变成 tooling/electron 之后，files 的基准也跟着变
  files: [
    'main.js',
    'package.json',
  ],

  extraResources: [
    { from: 'build/desktop/app/server', to: 'app/server' },
    { from: 'build/desktop/seed', to: 'seed' },
  ],

  // extraResources 的复制过滤器会剔除复制源根部的 node_modules（见 filter.js），
  // 所以 Next 的运行时依赖只能靠 afterPack 自己补。详见 after-pack.cjs 的注释。
  afterPack: './tooling/electron/after-pack.cjs',

  asar: false,

  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'tooling/electron/resources/icon.ico',
    artifactName: 'LexiNote-${version}-setup.${ext}',
    // 这里绝对不要设 requestedExecutionLevel。
    // 该字段会写进**主程序 exe** 的 manifest，设成 highestAvailable 之后，
    // 普通用户双击 LexiNote.exe 会直接报「请求的操作需要提升」而根本起不来
    // （2026-11-06 实测踩到）。提权只属于安装程序，由下面的 nsis.perMachine
    // 与 allowElevation 负责；主程序保持默认 asInvoker。
  },

  nsis: {
    oneClick: false,
    perMachine: true,
    allowElevation: true,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'LexiNote',
    menuCategory: false,
    installerIcon: 'tooling/electron/resources/icon.ico',
    uninstallerIcon: 'tooling/electron/resources/icon.ico',
    installerHeaderIcon: 'tooling/electron/resources/icon.ico',
    runAfterFinish: true,
    deleteAppDataOnUninstall: false,
    include: 'tooling/electron/installer.nsh',
    artifactName: 'LexiNote-${version}-setup.${ext}',
  },
};