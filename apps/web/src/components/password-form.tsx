'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, errorMessage } from '@/lib/client';

/**
 * 设置页的「修改密码」表单。
 *
 * 两处入口共用它：学生自己想起来换口令，以及教师重置后拿临时口令登录。
 * 临时口令状态下并不强制弹窗——外壳页顶部有一条提示横幅——
 * 但表单本身对两种情况一视同仁，改完即收回其他设备上的旧会话。
 */
export function PasswordForm({ mustChange = false }: { mustChange?: boolean }) {
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (next !== confirm) {
      setNote({ tone: 'bad', text: '两次输入的新密码不一致。' });
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      await api('/api/auth/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      setCurrent('');
      setNext('');
      setConfirm('');
      setNote({ tone: 'ok', text: '密码已更新，其他设备上此前的登录已失效。' });
      // 让外壳页重渲染：临时口令的提示横幅据此消失
      router.refresh();
    } catch (cause) {
      setNote({ tone: 'bad', text: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="pwform" onSubmit={submit} autoComplete="off">
      <h3 className="pwform__title">修改密码</h3>
      {mustChange ? (
        <p className="ln-hint ln-hint--warn">当前使用的是临时口令，请先换成只有你自己知道的新密码。</p>
      ) : (
        <p className="ln-hint">定期更换口令更安全；改完后其他设备上的登录会自动失效。</p>
      )}

      <div className="pwform__fields">
        <div className="pwform__field pwform__field--wide">
          <label className="pwform__label" htmlFor="pw-current">
            当前密码
          </label>
          {/* autoComplete 全部关掉：这是改密表单，不是登录表单。
              保留 current-password / new-password 会请 Edge 的密码管理器
              在字段旁弹出「使用建议的强密码」浮层，盖住页面。 */}
          <input
            id="pw-current"
            className="ln-input"
            type="password"
            autoComplete="off"
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
            required
          />
        </div>
        <div className="pwform__field">
          <label className="pwform__label" htmlFor="pw-next">
            新密码
          </label>
          <input
            id="pw-next"
            className="ln-input"
            type="password"
            autoComplete="off"
            value={next}
            onChange={(event) => setNext(event.target.value)}
            required
          />
        </div>
        <div className="pwform__field">
          <label className="pwform__label" htmlFor="pw-confirm">
            再输一次新密码
          </label>
          <input
            id="pw-confirm"
            className="ln-input"
            type="password"
            autoComplete="off"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            required
          />
        </div>
      </div>

      <p className="ln-hint">至少 8 位，字母、数字、符号混合两类以上；不要与学校统一身份认证使用同一个口令。</p>

      <div className="pwform__acts">
        <button
          className="ln-btn ln-btn--primary"
          type="submit"
          disabled={busy || !current || !next || !confirm}
        >
          {busy ? '正在更新…' : '更新密码'}
        </button>
      </div>

      {note ? <p className={`form-note form-note--${note.tone}`}>{note.text}</p> : null}
    </form>
  );
}