import { redirect } from 'next/navigation';
import { requirePageUser } from '@/lib/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: '设置 · LexiNote' };

/**
 * 设置已经改成弹窗（见 components/settings-dialog.tsx）。
 *
 * 这个路由保留下来只为兜住旧链接：使用说明的入口表、课程与帮助页的历史链接、
 * 浏览器书签，以及登录后「临时口令先改密」的 `/settings#pref-account`。
 * 服务端直接跳到首页并把章节带进 query；原地址上的 hash 会被浏览器保留，
 * 弹窗读取时 hash 优先于 query，因此 `#pref-account` 仍能落到「账号」一节。
 */
export default async function SettingsPage() {
  await requirePageUser();
  redirect('/?settings=pref-theme');
}