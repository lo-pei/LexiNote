import { guard, requireUser } from '@/server/http';
import { installLibrarySkill } from '@/server/modules/agent/skills';

export const dynamic = 'force-dynamic';

/**
 * 可选技能库：安装。
 *
 * POST = 把库里的技能克隆到本人名下（kind='USER'、source='LIBRARY'，
 * 默认未启用）。安装后的一行与「我的技能」同构：
 * - 启用/停用走 `PATCH /api/skills/[name]`；
 * - 卸载走 `DELETE /api/skills/[name]`。
 * 未安装的库技能永远不进入对话目录（目录只收 AGENT 与 USER）。
 */

export async function POST(_request: Request, { params }: { params: { name: string } }) {
  return guard(async () => {
    const user = await requireUser();
    const skill = installLibrarySkill(user, decodeURIComponent(params.name));
    return { skill };
  });
}