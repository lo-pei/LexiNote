import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

/**
 * 桌面打包开关。
 *
 * `LN_STANDALONE=1` 时产出 `.next/standalone`（含精简 node_modules 与 server.js），
 * 由 Electron 主进程直接拉起，装机后不需要另装 Node。默认关闭，CI 与日常构建行为不变。
 *
 * `outputFileTracingRoot` 必须指到仓库根：workspace 里的 @ln/* 包在 apps/web 之外，
 * 不指向上层会漏追踪依赖，打出来的包一启动就报 MODULE_NOT_FOUND。
 */
const standalone = process.env.LN_STANDALONE === '1';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@ln/editor', '@ln/types', '@ln/utils'],
  typescript: {
    ignoreBuildErrors: false,
  },
  ...(standalone
    ? {
        output: 'standalone',
        experimental: {
          outputFileTracingRoot: repoRoot,
        },
      }
    : {}),
};

export default nextConfig;