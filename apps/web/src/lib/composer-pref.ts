/**
 * 输入框的「回车直接发送」是设备级偏好，不进数据库。
 *
 * 理由：它跟着键盘与输入习惯走——同一个人在学校台式机上想回车发送，
 * 在家用笔记本外接键盘时可能想回车换行。存到账号上会让两台机器互相打架。
 */

export const ENTER_SEND_KEY = 'ln:enter-to-send';

/** 默认开启：聊天框里回车发送是多数人的肌肉记忆 */
export function readEnterSend(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(ENTER_SEND_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeEnterSend(value: boolean): void {
  try {
    window.localStorage.setItem(ENTER_SEND_KEY, value ? '1' : '0');
  } catch {
    // 隐私模式里写不进去就只影响这一次会话，不值得打断用户
  }
}