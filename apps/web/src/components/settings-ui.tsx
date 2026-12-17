'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * 设置页的几枚小控件。
 *
 * 共同约定（见方案 §5.7）：
 * - 开关是 `role="switch"`，由按钮实现，空格/回车天然可用；
 * - 分段控件沿用外观页的 `.pref__seg` 一套样式，`role="radiogroup"`；
 * - 危险操作就地两段式：第一次点击只是「上膛」，3 秒不确认自动收回，
 *   不弹 window.confirm——系统弹窗在 Electron 里会挡住整个窗口。
 */

/** 一行设置：左侧标题 + 说明，右侧控件。窄屏改为上下堆叠。 */
export function PrefRow({
  title,
  hint,
  children,
  stack = false,
}: {
  title: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  /** 控件本身较宽（如技能编辑区）时改成上下排 */
  stack?: boolean;
}) {
  return (
    <div className={`prefrow${stack ? ' prefrow--stack' : ''}`}>
      <div className="prefrow__text">
        <p className="prefrow__title">{title}</p>
        {hint ? <p className="prefrow__hint">{hint}</p> : null}
      </div>
      <div className="prefrow__ctl">{children}</div>
    </div>
  );
}

/** 开关。标签给屏幕阅读器，视觉上不出现。 */
export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`swt${checked ? ' swt--on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="swt__dot" aria-hidden="true" />
    </button>
  );
}

export interface SegOption<T extends string | number> {
  value: T;
  label: string;
}

/** 分段单选。泛型只为让数值型选项（复习上限）不必来回转字符串。 */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: SegOption<T>[];
  onChange: (next: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="pref__seg" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={`pref__segbtn${value === option.value ? ' pref__segbtn--on' : ''}`}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** 就地两段式危险操作：点一次上膛，3 秒内再点才执行。 */
export function DangerAction({
  label,
  confirmLabel,
  hint,
  onConfirm,
  busy = false,
}: {
  label: string;
  confirmLabel: string;
  hint?: string;
  onConfirm: () => void;
  busy?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const arm = () => {
    setArmed(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setArmed(false), 3_000);
  };

  if (!armed) {
    return (
      <button type="button" className="ln-btn ln-btn--danger" disabled={busy} onClick={arm}>
        {label}
      </button>
    );
  }

  return (
    <span className="wb-confirm">
      {hint ? <span className="wb-confirm__text">{hint}</span> : null}
      <button
        type="button"
        className="ln-btn ln-btn--danger"
        disabled={busy}
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
      >
        {busy ? '正在处理…' : confirmLabel}
      </button>
      <button type="button" className="ln-btn ln-btn--quiet" onClick={() => setArmed(false)}>
        取消
      </button>
    </span>
  );
}