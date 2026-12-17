'use client';

import { useSystemThemeSync } from './theme-toggle';

/**
 * 挂在根布局里的空组件：只负责订阅系统配色变化。
 *
 * 订阅原先长在两个切换控件内部，于是「跟随系统」只在控件被挂载时才生效——
 * 登录页去掉控件之后，用户开着系统自动换色就再也跟不动了。
 * 提到根节点后，明暗是否跟随系统与页面上有没有切换控件无关。
 */
export function ThemeSync() {
  useSystemThemeSync();
  return null;
}
