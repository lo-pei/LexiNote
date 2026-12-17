import Link from 'next/link';
import { requirePageUser } from '@/lib/session';
import { AccountsAdmin } from '@/components/accounts-admin';

export const dynamic = 'force-dynamic';
export const metadata = { title: '账号管理 · LexiNote' };

/**
 * 账号管理页（教师 / 管理员）。
 *
 * 页面本身只做权限分流；名单与重置都在客户端完成——
 * 重置后名单要立刻刷新（临时口令标记、最近登录），服务端组件反而多绕一圈。
 */
export default async function AdminAccountsPage() {
  const user = await requirePageUser();

  if (user.role === 'STUDENT') {
    return (
      <div className="wrap">
        <header className="head">
          <div>
            <h1 className="head__title">账号管理</h1>
          </div>
          <div className="head__actions">
            <a className="ln-btn ln-btn--outline ln-btn--sm" href="/help" target="_blank" rel="noreferrer">
              使用说明
            </a>
          </div>
        </header>
        <div className="empty">当前账号没有查看权限。</div>
      </div>
    );
  }

  return (
    <div className="wrap">
      <header className="head">
        <div>
          <h1 className="head__title">账号管理</h1>
          <p className="head__sub">学生忘记口令时在这里重置；最近登录时间可用来发现异常访问。</p>
        </div>
        <div className="head__actions">
          <Link className="ln-btn ln-btn--outline ln-btn--sm" href="/admin">
            维护者说明
          </Link>
          <Link className="ln-btn ln-btn--outline ln-btn--sm" href="/classes">
            班级
          </Link>
        </div>
      </header>

      <AccountsAdmin role={user.role === 'ADMIN' ? 'ADMIN' : 'TEACHER'} selfId={user.id} />
    </div>
  );
}