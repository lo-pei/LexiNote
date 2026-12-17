import { z } from 'zod';
import { guard, parseBody, requireUser } from '@/server/http';
import { aiStatus, getProvider, resetProviderCache } from '@/server/modules/ai/provider';
import {
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  PROVIDER_PRESETS,
  clearStoredConfig,
  maskKey,
  probeConfig,
  readStoredConfig,
  saveStoredConfig,
  writeSelection,
} from '@/server/modules/ai/config';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const schema = z.object({
  baseUrl: z.string().trim().max(300).default(''),
  model: z.string().trim().max(120).default(''),
  /** 不传表示「沿用已存的密钥」；掩码原样回传同样视为不修改 */
  apiKey: z.string().max(300).optional(),
  /** 显式清除整条配置，回到环境变量兜底 */
  clear: z.boolean().default(false),
  /** 只测试不保存 */
  test: z.boolean().default(false),
});

/** 当前生效的配置：密钥只回尾号，原文不出服务端 */
export async function GET() {
  return guard(async () => {
    await requireUser();
    const stored = readStoredConfig();
    const status = aiStatus();
    const provider = getProvider();
    return {
      status,
      // 库里有配置才回具体值；只配了环境变量时留空，避免把部署机的密钥尾号也吐出来
      config: stored
        ? { baseUrl: stored.baseUrl, model: stored.model, keyMask: maskKey(stored.apiKey) }
        : { baseUrl: '', model: '', keyMask: '' },
      defaults: { baseUrl: DEFAULT_BASE_URL, model: DEFAULT_MODEL },
      presets: PROVIDER_PRESETS,
      /** 当前 provider 实际用的模型名，便于确认改动是否生效 */
      activeModel: provider?.name ?? null,
    };
  });
}

/**
 * 保存或测试配置。**所有登录用户都能改**——
 * 产品约定「API 由使用者自己配置」，学生与教师没有区别；
 * 配置存在本机库、全站共用一份，设置页已把这一点写在须知里。
 */
export async function POST(request: Request) {
  return guard(async () => {
    await requireUser();

    const body = parseBody(schema, await request.json().catch(() => null));

    // 清除：删掉整条记录，回到环境变量兜底
    if (body.clear) {
      clearStoredConfig();
      resetProviderCache();
      return { saved: true, status: aiStatus(), config: { baseUrl: '', model: '', keyMask: '' } };
    }

    const stored = readStoredConfig();
    // 掩码值原样回传 = 用户没动密钥输入框，沿用已存的 key
    const incoming = body.apiKey?.trim() ?? '';
    const keepExisting = Boolean(stored) && (incoming === '' || incoming.startsWith('••') || incoming.includes('……'));
    const apiKey = keepExisting ? stored!.apiKey : incoming;

    const draft = {
      baseUrl: body.baseUrl || stored?.baseUrl || DEFAULT_BASE_URL,
      model: body.model || stored?.model || DEFAULT_MODEL,
      apiKey,
    };

    if (body.test) {
      return { probe: await probeConfig(draft), saved: false };
    }

    if (!apiKey) {
      clearStoredConfig();
      resetProviderCache();
      return { saved: true, status: aiStatus(), config: { baseUrl: '', model: '', keyMask: '' } };
    }

    saveStoredConfig(draft);
    // 手动填的这一套就是「明确选过」：切到手动模式，
    // 否则密钥簿里有别的密钥时会被自动选型盖过去。
    writeSelection('manual');
    // provider 是模块级缓存，不重置的话这次保存要等进程重启才生效
    resetProviderCache();
    return {
      saved: true,
      status: aiStatus(),
      config: {
        baseUrl: draft.baseUrl.replace(/\/+$/, ''),
        model: draft.model,
        keyMask: maskKey(apiKey),
      },
    };
  });
}
