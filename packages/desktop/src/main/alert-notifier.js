/**
 * alert-notifier.js — 서버가 고른 알림(/api/status 의 alerts, 최근 15분)을 시스템 알림으로 한 번씩 띄운다(순수 — notify·open 을 받는다).
 *
 * 무엇을 알릴지, 묶을지, 그만 볼지는 서버(alerts/)가 정한다. 여기서는 앱이 켜진 뒤 처음 보는 것만 가려 문구를 붙인다.
 * 켤 때 이미 있던 것은 띄우지 않는다 — 앱을 다시 열 때마다 지난 알림이 쏟아진다. 놓친 것은 화면의 알림 목록에 있다.
 * 가리기가 켜졌거나 아직 모르면 프로젝트 이름 대신 「세션 n」을 쓴다.
 *
 * 의존성: desktop-text.js, tray-state.js(resetLabel·화면 주소). 호출 흐름: tray.js poller onUpdate → show(status.alerts)
 */
import { desktopText } from './desktop-text.js';
import { LIMITS_PATH, resetLabel, SESSIONS_PATH, sessionPath } from './tray-state.js';

/**
 * @param {{ id: number, at: number, kind: string, count: number, session: { id: string, project_name: string | null, alias_no: number | null } | null,
 *   pct?: number, tool?: string, streak?: number, window?: string, status?: string, resets_at?: number, full_at?: number | null }} a
 * @param {{ now: number, locale: string, masked: boolean }} ctx
 * @returns {{ title: string, body: string, path: string } | null} 이 앱이 모르는 종류면 null
 */
export function alertMessage(a, { now, locale, masked }) {
  const { alerts: t, tray } = desktopText(locale);
  const name = () => {
    if (masked) return a.session.alias_no ? tray.maskedSession(a.session.alias_no) : t.session;
    return a.session.project_name || a.session.id.slice(0, 8);
  };
  const about = (value) => (a.session ? `${name()} · ${value}` : t.sessions(a.count));
  const path = a.session ? sessionPath(a.session.id) : SESSIONS_PATH;
  switch (a.kind) {
    case 'context': return { title: t.context, body: about(`${a.pct}%`), path };
    case 'failures': return { title: t.failures, body: about(t.failuresDetail(a.tool, a.streak)), path };
    case 'limit': {
      const reset = tray.resetAt(resetLabel(a.resets_at, now, locale));
      const full = a.full_at ? t.fullAt(resetLabel(a.full_at, now, locale)) : null;
      const names = a.window === 'five_hour' ? [t.limitFive, tray.quotaRejectedFive] : [t.limitWeek, tray.quotaRejectedWeek];
      return a.status === 'rejected'
        ? { title: names[1], body: reset, path: LIMITS_PATH }
        : { title: names[0], body: [`${a.pct}%`, full ?? reset].join(' · '), path: LIMITS_PATH };
    }
    case 'silence': return { title: t.silence, body: t.silenceBody, path: '/settings#hooks' };
    case 'usage': return { title: t.usage, body: t.usageBody, path: '/usage' };
    default: return null;
  }
}

/**
 * @param {{ notify: (title: string, body: string, onClick: () => void) => void, open: (path: string) => void,
 *   isMasked: () => boolean, getLocale: () => string, now?: () => number }} deps
 */
export function createAlertNotifier({ notify, open, isMasked, getLocale, now = Date.now }) {
  let seen = null;
  return {
    show(alerts) {
      if (!Array.isArray(alerts)) return;
      const first = seen === null;
      seen ??= new Set();
      for (const a of [...alerts].reverse()) { // 서버는 새것부터 준다
        const key = `${a.id}:${a.at}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const m = first ? null : alertMessage(a, { now: now(), locale: getLocale(), masked: isMasked() });
        if (m) notify(m.title, m.body, () => open(m.path));
      }
    },
  };
}
