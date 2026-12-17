import { requirePageUser } from '@/lib/session';

/**
 * 文档窗口外壳。
 *
 * 使用说明 / 隐私政策 / 使用条款从设置里以独立窗口打开（window.open），
 * 不再共用应用外壳：没有侧栏、没有搜索条，一屏之内只有这一份文档。
 * 仍要求登录——文档从站内打开，不对外匿名公开；免登录可读的
 * 隐私政策与使用条款在 (public) 里另有入口（注册前须知）。
 */
export default async function DocsLayout({ children }: { children: React.ReactNode }) {
  await requirePageUser();
  return <>{children}</>;
}