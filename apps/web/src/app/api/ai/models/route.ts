import { z } from 'zod';
import { badRequest, guard, parseBody, requireUser } from '@/server/http';
import { aiStatus, resetProviderCache } from '@/server/modules/ai/provider';
import {
  CUSTOM_PROVIDER_ID,
  PROVIDER_CATALOG,
  findProvider,
  normalizeBaseUrl,
  type ProviderKind,
} from '@/server/modules/ai/catalog';
import {
  clearStoredConfig,
  maskKey,
  probeConfig,
  readKeyring,
  readSelection,
  readStoredConfig,
  removeProviderKey,
  resolveAiConfig,
  saveProviderKey,
  saveStoredConfig,
  writeSelection,
} from '@/server/modules/ai/config';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * 模型选择面板的数据接口。
 *
 * 与 /api/ai/config 的分工：
 * - /api/ai/config 是「旧版设置页」的一整条配置表单（Base URL + 模型 + 密钥）；
 * - 这里是首页输入区的模型面板：按供应商分组列出目录，用户点模型、只填密钥；
 *   密钥按供应商存一把（ai.keys），回来换模型不用重填。
 *
 * 安全约定不变：密钥原文不出服务端，只回尾号；activate 的响应里也不带 key。
 */

interface CatalogSnapshot {
  providers: Array<{
    id: string;
    name: string;
    kind: ProviderKind;
    baseUrl: string;
    keyHint: string;
    consoleUrl: string | null;
    keyOptional: boolean;
    hasKey: boolean;
    keyMask: string;
    models: { id: string; label: string; hint?: string }[];
  }>;
  selection: { mode: 'auto' | 'manual'; providerId: string | null; model: string | null };
  active: { providerId: string | null; model: string; kind: ProviderKind; origin: string } | null;
  status: ReturnType<typeof aiStatus>;
}

function snapshot(): CatalogSnapshot {
  const ring = readKeyring();
  const stored = readStoredConfig();
  const resolved = resolveAiConfig();
  return {
    providers: PROVIDER_CATALOG.map((provider) => {
      const key = ring[provider.id] ?? '';
      return {
        id: provider.id,
        name: provider.name,
        kind: provider.kind,
        baseUrl: provider.baseUrl,
        keyHint: provider.keyHint,
        consoleUrl: provider.consoleUrl ?? null,
        keyOptional: Boolean(provider.keyOptional),
        hasKey: Boolean(key),
        keyMask: key ? maskKey(key) : '',
        models: provider.models,
      };
    }),
    selection: {
      mode: readSelection(),
      providerId: stored?.providerId ?? null,
      model: stored?.model ?? null,
    },
    active: resolved
      ? { providerId: resolved.providerId ?? null, model: resolved.model, kind: resolved.kind ?? 'openai', origin: resolved.origin }
      : null,
    status: aiStatus(),
  };
}

export async function GET() {
  return guard(async () => {
    await requireUser();
    return snapshot();
  });
}

const target = {
  providerId: z.string().trim().min(1).max(40),
  model: z.string().trim().max(160).default(''),
  apiKey: z.string().max(400).optional(),
  /** 仅自定义模型需要：OpenAI 兼容端点的根地址 */
  baseUrl: z.string().trim().max(300).optional(),
};

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('activate'), ...target }),
  z.object({ action: z.literal('test'), ...target }),
  z.object({ action: z.literal('remove-key'), providerId: z.string().trim().min(1).max(40) }),
  z.object({ action: z.literal('auto') }),
]);

interface Target {
  providerId: string;
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  keyOptional: boolean;
}

function resolveTarget(input: { providerId: string; model: string; baseUrl?: string }): Target {
  if (input.providerId === CUSTOM_PROVIDER_ID) {
    const baseUrl = normalizeBaseUrl(input.baseUrl ?? '');
    if (!/^https?:\/\//i.test(baseUrl)) throw badRequest('Base URL 需要以 http:// 或 https:// 开头。');
    if (!input.model) throw badRequest('请填写模型名称（供应商文档里的 model id）。');
    return { providerId: CUSTOM_PROVIDER_ID, kind: 'openai', baseUrl, model: input.model, keyOptional: false };
  }
  const provider = findProvider(input.providerId);
  if (!provider) throw badRequest('未知的供应商。');
  return {
    providerId: provider.id,
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    model: input.model || provider.models[0]?.id || '',
    keyOptional: Boolean(provider.keyOptional),
  };
}

/**
 * 保存或测试。所有登录用户都能改（产品约定：API 由每个使用者自己配置）。
 *
 * activate 的流程刻意是「先测后存」：密钥错就当场说清楚（401 是密钥、404 是地址），
 * 而不是存下去让学生在提问时才撞上失败。已有密钥时点模型直接切换，不再探测，
 * 免得每次点一下就等十几秒。
 */
export async function POST(request: Request) {
  return guard(async () => {
    await requireUser();
    const body = parseBody(schema, await request.json().catch(() => null));

    if (body.action === 'auto') {
      writeSelection('auto');
      resetProviderCache();
      return { saved: true, ...snapshot() };
    }

    if (body.action === 'remove-key') {
      removeProviderKey(body.providerId);
      const stored = readStoredConfig();
      if (stored?.providerId === body.providerId) {
        // 正在用的密钥被删了：清掉当前配置，回到自动兜底，别留一套空壳
        clearStoredConfig();
        writeSelection('auto');
      }
      resetProviderCache();
      return { saved: true, ...snapshot() };
    }

    const resolved = resolveTarget(body);
    const incoming = body.apiKey?.trim() ?? '';
    const existing = readKeyring()[resolved.providerId] ?? '';
    const apiKey = incoming || existing || (resolved.keyOptional ? 'ollama' : '');

    if (body.action === 'test') {
      if (!apiKey) return { saved: false, probe: { ok: false, message: '请先填写 API Key。' }, ...snapshot() };
      return {
        saved: false,
        probe: await probeConfig({ baseUrl: resolved.baseUrl, model: resolved.model, apiKey, kind: resolved.kind }),
        ...snapshot(),
      };
    }

    // activate：新密钥先探测；沿用旧密钥则直接切换
    let probe: { ok: boolean; message: string; latencyMs?: number } | null = null;
    if (incoming) {
      probe = await probeConfig({ baseUrl: resolved.baseUrl, model: resolved.model, apiKey: incoming, kind: resolved.kind });
      if (!probe.ok) return { saved: false, probe, ...snapshot() };
      saveProviderKey(resolved.providerId, incoming);
    }

    if (!apiKey) {
      return { saved: false, probe: { ok: false, message: '请先填写 API Key。' }, ...snapshot() };
    }

    saveStoredConfig({
      baseUrl: resolved.baseUrl,
      model: resolved.model,
      apiKey,
      kind: resolved.kind,
      providerId: resolved.providerId,
    });
    writeSelection('manual');
    resetProviderCache();
    return { saved: true, probe, ...snapshot() };
  });
}