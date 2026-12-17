// 开发态启动器：不改 main.js，只把 resources 指到 build/desktop，便于本机验证。
process.env.LN_DEV_RES = require('node:path').resolve(__dirname, '..', '..', 'build', 'desktop');
require('./main.js');
