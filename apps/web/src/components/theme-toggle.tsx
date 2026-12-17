'use client';

import { useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

export const THEME_KEY = 'ln:theme';

/**
 * 外观只有一根轴：明暗。
 * 「跟随系统」必须能被重新选回来，否则用户在夜里切一次日间，就再也回不到自动。
 *
 * 首屏防闪由 layout 里的内联脚本负责（在 React 水合前就把 data-theme 写好），
 * 这里只处理交互与系统偏好变化。
 */

function resolve(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return mode;
}

function apply(mode: ThemeMode) {
  const theme = resolve(mode);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.mode = mode;
  // 让浏览器把滚动条、表单控件也切到对应色
  root.style.colorScheme = theme;
}

export function readTheme(): ThemeMode {
  const saved = window.localStorage.getItem(THEME_KEY) as ThemeMode | null;
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}

export function applyTheme(mode: ThemeMode) {
  window.localStorage.setItem(THEME_KEY, mode);
  apply(mode);
}

/** 订阅系统配色变化：只有当前是「跟随系统」时才跟着变 */
export function useSystemThemeSync() {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (readTheme() === 'system') apply('system');
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
}

const OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: 'light', label: '日间' },
  { value: 'dark', label: '夜间' },
  { value: 'system', label: '系统' },
];

function Icon({ mode }: { mode: ThemeMode }) {
  if (mode === 'light') {
    return (
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
        <circle cx="8" cy="8" r="3.1" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <path
          d="M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M12.8 3.2l-1.1 1.1M4.3 11.7l-1.1 1.1"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (mode === 'dark') {
    return (
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
        <path
          d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <rect x="1.8" y="2.6" width="12.4" height="8.4" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M5.6 13.6h4.8M8 11v2.6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/**
 * 明暗选择器：横向分段控件 + 一句说明。
 * 全站唯一的明暗入口——右侧栏原来的三态切换已经收掉，避免同一个开关散在多处。
 */
export function ThemeChoice() {
  const [mode, setMode] = useState<ThemeMode>('system');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setMode(readTheme());
    setReady(true);
  }, []);

  useSystemThemeSync();

  const choose = (next: ThemeMode) => {
    setMode(next);
    applyTheme(next);
  };

  return (
    <div className="pref" data-ready={ready ? 'true' : 'false'}>
      <div className="pref__seg" role="radiogroup" aria-label="明暗">
        {OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={mode === option.value}
            className={`pref__segbtn${mode === option.value ? ' pref__segbtn--on' : ''}`}
            onClick={() => choose(option.value)}
          >
            <Icon mode={option.value} />
            <span>{option.label}</span>
          </button>
        ))}
      </div>
      <p className="pref__note">
        {mode === 'system'
          ? '跟随系统的深色模式自动切换，系统改了你这里也改。'
          : mode === 'dark'
            ? '固定夜间，忽略系统设置。'
            : '固定日间，忽略系统设置。'}
      </p>
    </div>
  );
}
