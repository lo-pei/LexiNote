import { redirect } from 'next/navigation';
import pkg from '../../../package.json';
import { getSessionUser } from '@/server/auth';
import { AppRail } from '@/components/app-rail';
import { SearchDock } from '@/components/search-dock';
import { SettingsButton } from '@/components/settings-button';
import { SettingsHost } from '@/components/settings-dialog';

export default async function ShellLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');

  return (
    <div className="shell">
      <AppRail user={user} />
      <main className="shell__main">
        {/* 临时口令提示：教师重置后第一次登录就能看到，点到设置页的密码表单。
            不强制拦截——真边界在服务端，这里只负责别让用户忘了这回事。 */}
        {user.mustChangePassword ? (
          <div className="wrap wrap--banner">
            <div className="notice notice--accent" role="status">
              <span>当前使用的是临时口令，其他同学/老师可能知道它。建议先改成自己的密码。</span>
              <span className="notice__actions">
                <SettingsButton section="pref-account" className="ln-btn ln-btn--sm ln-btn--outline">
                  修改密码
                </SettingsButton>
              </span>
            </div>
          </div>
        ) : null}
        {children}
      </main>
      <SearchDock />
      <SettingsHost user={user} version={pkg.version} />
    </div>
  );
}
