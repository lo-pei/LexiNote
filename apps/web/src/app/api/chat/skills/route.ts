import { guard, requireUser } from '@/server/http';
import { listChatSkills } from '@/server/modules/agent/skills';

export const dynamic = 'force-dynamic';

/**
 * 输入区技能条用的轻量目录。
 *
 * 与 `/api/skills`（设置页）不同：那里要回未启用的技能、正文与工具声明；
 * 这里只回「当前能点的」——启用中的内置技能 + 本人启用的个人技能，
 * 名字、一句话说明、来源三项足够渲染一排药丸。
 */
export async function GET() {
  return guard(async () => {
    const user = await requireUser();
    return {
      skills: listChatSkills(user).map(({ name, description, kind }) => ({ name, description, kind })),
    };
  });
}