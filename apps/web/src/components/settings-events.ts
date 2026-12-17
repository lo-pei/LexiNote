/**
 * 设置弹窗的打开通道。
 *
 * 设置原先是一个独立页面，头像菜单、临时口令横幅、+ 菜单的「管理技能」都链到它。
 * 改成弹窗后，入口散落在服务端组件（布局横幅）与多个客户端组件里，
 * 不能各自维护一份「怎么开」的状态，于是用一个 DOM 事件做唯一的开关：
 * 任何地方调用 openSettings(section)，挂在 (shell) 布局里的 SettingsHost
 * 收到事件后打开对应章节。
 *
 * 这里只放事件名与类型，不放 React：服务端组件（经 SettingsButton）与
 * 客户端组件都能引，不会把整份设置表单提前拖进首屏包。
 */

export const SETTINGS_SECTIONS = [
  'pref-theme',
  'pref-chat',
  'pref-ai',
  'pref-skills',
  'pref-data',
  'pref-account',
  'pref-about',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const SETTINGS_OPEN_EVENT = 'ln:settings-open';

/**
 * 技能目录可能变了（启停、导入、删除）。首页输入区的技能条据此重新拉一次，
 * 否则刚在设置里打开的技能要刷新页面才出现。
 */
export const SKILLS_CHANGED_EVENT = 'ln:skills-changed';

export function isSettingsSection(value: unknown): value is SettingsSection {
  return typeof value === 'string' && (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

export function openSettings(section: SettingsSection = 'pref-theme'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<{ section: SettingsSection }>(SETTINGS_OPEN_EVENT, { detail: { section } }),
  );
}