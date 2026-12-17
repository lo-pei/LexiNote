import { z } from 'zod';
import { guard, parseBody, requireUser } from '@/server/http';
import {
  createUserSkill,
  listLibraryForUser,
  listSkillsForSettings,
  SHARED_TOOL_NAMES,
  SKILL_LIMITS,
} from '@/server/modules/agent/skills';

export const dynamic = 'force-dynamic';

/**
 * 技能目录与个人技能创建。
 *
 * GET 返回三层：全部内置技能（AGENT，含未启用）、可选技能库目录（LIBRARY，
 * 附本人安装状态）、本人的个人技能（USER，含未启用）。技能本身全员公用、
 * 不按角色过滤；个人技能只回本人的。
 *
 * 写入只走这一条链路、`/api/skills/import` 与 `/api/skills/library/[name]`，
 * 校验统一在 `agent/skills.ts`，路由层不再重复一份——两处校验迟早会漂移。
 */

export async function GET() {
  return guard(async () => {
    const user = await requireUser();
    return {
      skills: listSkillsForSettings(user),
      library: listLibraryForUser(user),
      tools: SHARED_TOOL_NAMES,
      limits: SKILL_LIMITS,
    };
  });
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(4_000),
  body: z.string().min(1).max(40_000),
  tools: z.array(z.string()).max(20).default([]),
  enabled: z.boolean().default(false),
});

/** 新建个人技能：默认不启用，与导入保持同一约定 */
export async function POST(request: Request) {
  return guard(async () => {
    const user = await requireUser();
    const body = parseBody(createSchema, await request.json().catch(() => null));
    const skill = createUserSkill(user, {
      name: body.name,
      description: body.description,
      body: body.body,
      tools: body.tools,
      enabled: body.enabled,
    });
    return { skill };
  });
}