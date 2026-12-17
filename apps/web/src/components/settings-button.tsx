'use client';

import type { ReactNode } from 'react';
import { openSettings, type SettingsSection } from './settings-events';

/**
 * 服务端组件里打开设置弹窗的最小按钮。
 * 布局里的临时口令横幅是服务端渲染的，不能直接挂 onClick，
 * 用一个客户端小壳把「打开设置 › 账号」的动作传进去。
 */
export function SettingsButton({
  section,
  className,
  children,
}: {
  section?: SettingsSection;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button type="button" className={className} onClick={() => openSettings(section)}>
      {children}
    </button>
  );
}