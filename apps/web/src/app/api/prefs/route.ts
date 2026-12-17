import { z } from 'zod';
import { guard, parseBody, requireUser } from '@/server/http';
import { prefsSummary, writePrefs } from '@/server/modules/prefs';

export const dynamic = 'force-dynamic';

/**
 * 个人偏好（设置 › 对话与学习）。
 *
 * 整份 JSON 存 `user_prefs`，读取时按默认值补齐；PATCH 只合并传了的字段，
 * 不会把没传的项冲回默认。主题不在服务端——它只存本机 localStorage。
 */

export async function GET() {
  return guard(async () => {
    const user = await requireUser();
    return prefsSummary(user);
  });
}

const schema = z.object({
  chat: z
    .object({
      verbosity: z.enum(['brief', 'standard', 'detailed']).optional(),
      showTrace: z.boolean().optional(),
      mode: z.enum(['qa', 'agent']).optional(),
      thinking: z.enum(['low', 'standard', 'high']).optional(),
      contextWindow: z.enum(['short', 'standard', 'long']).optional(),
    })
    .optional(),
  // 整体替换：传空数组就是「一个都不要」，与「没传」区分开
  links: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(24),
        url: z
          .string()
          .trim()
          .max(300)
          .refine((value) => /^https?:\/\/[^\s]+$/i.test(value), '链接需要以 http:// 或 https:// 开头'),
      }),
    )
    .max(12)
    .optional(),
  study: z
    .object({
      // 0 = 不限，其余按 5–100 的每日上限
      dailyReviewCap: z.union([z.literal(0), z.number().int().min(5).max(100)]).optional(),
    })
    .optional(),
});

export async function PATCH(request: Request) {
  return guard(async () => {
    const user = await requireUser();
    const body = parseBody(schema, await request.json().catch(() => null));
    return { prefs: writePrefs(user.id, body) };
  });
}