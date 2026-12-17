import { z } from 'zod';
import { guard, parseBody, requireUser } from '@/server/http';
import { importUserSkill } from '@/server/modules/agent/skills';

export const dynamic = 'force-dynamic';

/**
 * 导入个人技能（SKILL.md 或同结构的 YAML）。
 *
 * 前端用 `file.text()` 读完再以 JSON 提交，避免 multipart 解析依赖；
 * 文件大小与正文长度由 `importUserSkill` 统一校验。
 * 导入后默认不启用：用户先在预览里读一遍正文，再自己打开。
 */

const schema = z.object({
  filename: z.string().trim().min(1).max(200),
  content: z.string().min(1).max(64 * 1024),
});

export async function POST(request: Request) {
  return guard(async () => {
    const user = await requireUser();
    const body = parseBody(schema, await request.json().catch(() => null));
    const skill = importUserSkill(user, body.filename, body.content);
    return { skill };
  });
}