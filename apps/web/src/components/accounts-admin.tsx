'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/client';

interface AccountSummary {
  id: string;
  loginNo: string;
  name: string;
  role: 'ADMIN' | 'TEACHER' | 'STUDENT';
  lastLoginAt: string | null;
  mustChangePassword: boolean;
  classNames: string[];
}

interface IssuedPassword {
  loginNo: string;
  name: string;
  tempPassword: string;
}

const ROLE_LABEL: Record<string, string> = { ADMIN: '管理员', TEACHER: '教师', STUDENT: '学生' };

/** ISO 时间截到分钟显示；库里只有 ISO 一种格式，旧值（空格分隔）也一并兜住 */
function formatLastLogin(value: string | null): string {
  if (!value) return '从未登录';
  return value.replace('T', ' ').slice(0, 16);
}

/**
 * 账号管理的客户端主体：搜索、重置口令、展示一次性临时口令。
 *
 * 重置做成「点两次」而不是弹出浏览器确认框：确认框会打断读名单的节奏，
 * 而这里最怕的是点错人——第一下把按钮换成「确认重置 / 取消」，视线仍停在原行。
 * 临时口令只回传一次，展示区用等宽字体并可复制，关掉就再也看不到（库里只有散列）。
 */
export function AccountsAdmin({ role, selfId }: { role: 'ADMIN' | 'TEACHER'; selfId: string }) {
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [accounts, setAccounts] = useState<AccountSummary[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<IssuedPassword | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async (q: string) => {
    try {
      const data = await api<{ accounts: AccountSummary[] }>(
        `/api/admin/accounts${q ? `?q=${encodeURIComponent(q)}` : ''}`,
      );
      setAccounts(data.accounts);
      setAppliedQuery(q);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    void load('');
  }, [load]);

  const search = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setConfirmId(null);
    void load(query.trim());
  };

  const reset = async (account: AccountSummary) => {
    setBusyId(account.id);
    setConfirmId(null);
    setError(null);
    setCopied(false);
    try {
      const result = await api<IssuedPassword>('/api/admin/accounts/reset-password', {
        method: 'POST',
        body: JSON.stringify({ userId: account.id }),
      });
      setIssued(result);
      await load(appliedQuery);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyId(null);
    }
  };

  const copy = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.tempPassword);
      setCopied(true);
    } catch {
      // 非安全上下文（局域网 http）里没有剪贴板权限，保留明文让人手抄即可
    }
  };

  return (
    <div className="acct">
      <form className="acct__search" role="search" onSubmit={search}>
        <input
          className="ln-input"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="按姓名或学号检索…"
          aria-label="按姓名或学号检索"
        />
        <button className="ln-btn ln-btn--outline" type="submit">
          查找
        </button>
      </form>

      {issued ? (
        <div className="notice notice--accent acct__issued" role="status">
          <span>
            {issued.name}（{issued.loginNo}）的临时口令是{' '}
            <code className="code-inline acct__code">{issued.tempPassword}</code>
            。请当面或私下告知本人；对方登录后系统会提示改成自己的密码。
          </span>
          <span className="notice__actions">
            <button type="button" className="ln-btn ln-btn--sm" onClick={() => void copy()}>
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              className="ln-btn ln-btn--sm ln-btn--quiet"
              onClick={() => setIssued(null)}
            >
              关闭
            </button>
          </span>
        </div>
      ) : null}

      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}

      {accounts === null ? (
        <p className="ln-hint">正在加载账号列表…</p>
      ) : accounts.length === 0 ? (
        <div className="empty">
          {appliedQuery
            ? `没有匹配「${appliedQuery}」的账号。`
            : role === 'TEACHER'
              ? '你的班级里还没有学生。学生用班级码加入后，这里就能看到。'
              : '没有账号。'}
        </div>
      ) : (
        <div className="table-scroll">
          <table className="ln-table acct__table">
            <thead>
              <tr>
                <th style={{ width: 132 }}>学号 / 工号</th>
                <th>姓名</th>
                <th style={{ width: 72 }}>身份</th>
                {role === 'TEACHER' ? <th>班级</th> : null}
                <th style={{ width: 148 }}>最近登录</th>
                <th style={{ width: 88 }}>口令</th>
                <th style={{ width: 168 }} />
              </tr>
            </thead>
            <tbody>
              {accounts.map((account) => (
                <tr key={account.id}>
                  <td className="num">{account.loginNo}</td>
                  <td>{account.name}</td>
                  <td>{ROLE_LABEL[account.role] ?? account.role}</td>
                  {role === 'TEACHER' ? <td>{account.classNames.join('、') || '—'}</td> : null}
                  <td className="num">{formatLastLogin(account.lastLoginAt)}</td>
                  <td>
                    {account.mustChangePassword ? (
                      <span className="ln-badge ln-badge--quiet">临时口令</span>
                    ) : (
                      <span className="muted">已设置</span>
                    )}
                  </td>
                  <td>
                    {account.id === selfId ? (
                      <span className="muted">本人（在设置页改）</span>
                    ) : confirmId === account.id ? (
                      <span className="acct__confirm">
                        <button
                          type="button"
                          className="ln-btn ln-btn--sm ln-btn--danger"
                          disabled={busyId === account.id}
                          onClick={() => void reset(account)}
                        >
                          {busyId === account.id ? '正在重置…' : '确认重置'}
                        </button>
                        <button
                          type="button"
                          className="ln-btn ln-btn--sm ln-btn--quiet"
                          onClick={() => setConfirmId(null)}
                        >
                          取消
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="ln-btn ln-btn--sm ln-btn--outline"
                        disabled={busyId !== null}
                        onClick={() => setConfirmId(account.id)}
                      >
                        重置口令
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="ln-hint acct__foot">
        重置后原口令立即失效，本人其他设备上的登录也会被收回。学生也可以随时在「设置 → 账号」里自行修改口令。
      </p>
    </div>
  );
}