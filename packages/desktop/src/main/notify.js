/**
 * notify.js — 비모달 시스템 알림 하나. 누르면 onClick. 거두는 함수를 준다. 알림을 못 띄우는 환경이면 조용히 넘어간다.
 * 의존성: electron(Notification). 호출 흐름: auto-updater.js(업데이트) · tray.js → alert-notifier.js(알림 여섯 종류)
 */
import { Notification } from 'electron';

export function notify(title, body, onClick) {
  try {
    if (!Notification.isSupported()) return () => {};
    const n = new Notification({ title, body, silent: true });
    if (onClick) n.on('click', onClick);
    n.show();
    return () => n.close();
  } catch { /* 알림이 안 떠도 앱의 다른 일은 그대로다 */ }
  return () => {};
}
