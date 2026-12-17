'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/**
 * 全局搜索：平时是右下角一枚圆钮，点开才长出输入框。
 *
 * 原先是一根常驻在页面底边的搜索栏——每页占掉 56px 高度，
 * 而检索是「想起要查才查」的动作，多数时候那根栏只是横在那儿。
 * 收成圆钮后版面还给内容，检索仍然一按即到（也可以直接敲 `/`）。
 *
 * 两个细节：
 * - /search 页自身有检索框，圆钮在这一页隐藏，避免两个输入框抢焦点；
 * - 按 `/` 展开并聚焦（不劫持正在输入的场景），是检索类界面的通用习惯。
 */
export function SearchDock() {
  const pathname = usePathname() ?? '/';
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  // /search 页自身有检索框；首页本身就是对话，再放一枚搜索钮是重复入口
  const hidden = pathname.startsWith('/search') || pathname === '/';

  // 展开即聚焦；收起后焦点回圆钮，键盘用户不会掉到文档开头
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (hidden) {
      setOpen(false);
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && open) {
        setOpen(false);
        btnRef.current?.focus();
        return;
      }
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const el = document.activeElement;
      const typing =
        el instanceof HTMLElement &&
        (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if (typing) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hidden, open]);

  if (hidden) return null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const q = value.trim();
    if (!q) return;
    setOpen(false);
    router.push(`/search?q=${encodeURIComponent(q)}`);
  };

  return (
    <div className={`searchfab${open ? ' searchfab--open' : ''}`} role="search">
      {open ? (
        <form className="searchfab__form" onSubmit={submit}>
          <svg className="searchfab__icon" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10.5 10.5 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            className="searchfab__input"
            type="search"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="搜索课件、笔记、教材、法条"
            aria-label="全站搜索"
            spellCheck={false}
          />
          <button className="searchfab__go" type="submit" disabled={!value.trim()}>
            搜索
          </button>
          <button
            className="searchfab__close"
            type="button"
            onClick={() => {
              setOpen(false);
              btnRef.current?.focus();
            }}
            aria-label="收起搜索"
          >
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </form>
      ) : (
        <button
          ref={btnRef}
          type="button"
          className="searchfab__btn"
          onClick={() => setOpen(true)}
          aria-label="全局搜索"
          aria-expanded={false}
          title="全局搜索（按 / 也可以）"
        >
          <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden="true">
            <circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10.5 10.5 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      )}
    </div>
  );
}
