import { z } from 'zod';
import { guard, parseBody, requireUser } from '@/server/http';
import { getSkill, updateSkill } from '@/server/modules/skill';
import { deleteUserSkill, updateUserSkill } from '@/server/modules/agent/skills';

export const dynamic = 'force-dynamic';

/**
 * 单技能接口。两条链路共用这一条路径：
 * - GET/PUT 是内容生产配置（kind='CONFIG'）的旧编辑器，只认 CONFIG 行；
 * - PATCH/DELETE 是设置页管理**个人技能**（kind='USER'），只许动本人的行，
 *   内置技能在这里一律只读（`updateUserSkill` 会拒绝）。
 */

export async function GET(_request: Request, { params }: { params: { name: string } }) {
  return guard(async () => {
    await requireUser();
    return getSkill(params.name);
  });
}

const schema = z.object({ yaml: z.string().min(1, 'YAML 不能为空。').max(20000) });

export async function PUT(request: Request, { params }: { params: { name: string } }) {
  return guard(async () => {
    const user = await requireUser();
    const body = await request.json().catch(() => null);
    const parsed = parseBody(schema, body);
    return updateSkill(params.name, parsed.yaml, user);
  });
}

const patchSchema = z.object({
  description: z.string().max(4_000).optional(),
  body: z.string().max(40_000).optional(),
  tools: z.array(z.string()).max(20).optional(),
  enabled: z.boolean().optional(),
});

/** 改个人技能，或切换启用状态 */
export async function PATCH(request: Request, { params }: { params: { name: string } }) {
  return guard(async () => {
    const user = await requireUser();
    const body = parseBody(patchSchema, await request.json().catch(() => null));
    const skill = updateUserSkill(user, params.name, body);
    return { skill };
  });
}

/** 删除个人技能；内置技能不可删 */
export async function DELETE(_request: Request, { params }: { params: { name: string } }) {
  return guard(async () => {
    const user = await requireUser();
    deleteUserSkill(user, params.name);
    return { ok: true };
  });
}
