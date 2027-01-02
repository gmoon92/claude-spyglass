/**
 * alert-notifier.js — 서버가 고른 알림(/api/status 의 alerts, 최근 15분)을 시스템 알림으로 한 번씩 띄운다(순수 — notify·open 을 받는다).
 *
 * 무엇을 알릴지, 묶을지, 그만 볼지는 서버(alerts/)가 정한다. 여기서는 앱이 켜진 뒤 처음 보는 것만 가려 문구를 붙인다.
 * 켤 때 이미 있던 것은 띄우지 않는다 — 앱을 다시 열 때마다 지난 알림이 쏟아진다. 놓친 것은 화면의 알림 목록에 있다.
 * 가리기가 켜졌거나 아직 모르면 프로젝트 이름 대신 「대화 n」을 쓰고 물음의 글도 적지 않는다.
 * 물음의 알림은 그 물음이 /api/now 의 기다리는 줄에서 사라지면(답했거나 치웠으면) 거둔다.
 *
 * 의존성: desktop-text.js, when.js. 호출 흐름: tray.js poller onUpdate → show(status.alerts, now.waiting)
 */
import { desktopText } from './desktop-text.js';
import { clockLabel } from './when.js';

/** 화면 주소. 웹 app/browse-route.ts 와 같은 모양. */
const SESSIONS_PATH = '/sessions';
const LIMITS_PATH = '/?panel=limit';
/** 맥이 보이는 것은 이보다 짧다. */
const BODY_MAX = 300;
/** 맥은 글의 뒤를 자른다. 할 일이 남도록 이름을 줄인다. */
const NAME_MAX = 32;
const shortName = (name) => { const letters = Array.from(name); return letters.length > NAME_MAX ? `${letters.slice(0, NAME_MAX - 1).join('')}…` : name; };
const sessionPath = (id) => `${SESSIONS_PATH}/${encodeURIComponent(id)}`;

/** 「90%」. 모델의 한도로 나눈 것이면 그 수도 적는다. 말은 웹 components/picture/context-words.ts 와 같다. */
const ofModel = ({ pct, basis }, t, locale) => (basis?.why === 'model' || basis?.why === 'unknown'
  ? t.contextOfModel(new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(basis.max), pct) : `${pct}%`);

/**
 * @param {{ id: number, at: number, kind: string, count: number, session: { id: string, project_name: string | null, alias_no: number | null } | null,
 *   asked_at?: number, pct?: number, basis?: { max: number, why: string } | null, tool?: string, streak?: number, window?: string, status?: string, resets_at?: number, full_at?: number | null }} a
 * @param {{ now: number, locale: string, masked: boolean, ask?: { name: string | null, text: string | null } }} ctx ask 는 그 물음의 /api/now 줄. 비밀번호와 키는 서버가 가렸다
 * @returns {{ title: string, body: string, path: string } | null} 이 앱이 모르는 종류면 null
 */
export function alertMessage(a, { now, locale, masked, ask }) {
  const t = desktopText(locale).alerts;
  const name = () => {
    if (masked) return a.session.alias_no ? t.maskedSession(a.session.alias_no) : t.session;
    return a.session.project_name || a.session.id.slice(0, 8);
  };
  const about = (value) => (a.session ? `${name()} · ${value}` : t.sessions(a.count));
  const path = a.session ? sessionPath(a.session.id) : SESSIONS_PATH;
  switch (a.kind) {
    case 'context': return { title: t.context, body: a.session ? `${shortName(name())} · ${ofModel(a, t, locale)} · ${t.contextDo}` : t.sessions(a.count), path };
    case 'failures': return { title: t.failures, body: about(t.failuresDetail(a.tool, a.streak)), path };
    case 'limit': {
      const reset = t.resetAt(clockLabel(a.resets_at, now, locale, 'weekday'));
      const full = a.full_at ? t.fullAt(clockLabel(a.full_at, now, locale, 'weekday')) : null;
      const names = a.window === 'five_hour' ? [t.limitFive, t.limitFiveFull] : [t.limitWeek, t.limitWeekFull];
      return a.status === 'rejected'
        ? { title: names[1], body: reset, path: LIMITS_PATH }
        : { title: names[0], body: [`${a.pct}%`, full ?? reset].join(' · '), path: LIMITS_PATH };
    }
    case 'silence': return { title: t.silence, body: t.silenceBody, path: '/settings#hooks' };
    case 'waiting': {
      if (masked || !ask) return { title: t.waiting, body: name(), path };
      return { title: t.waiting, body: [ask.name ?? name(), ask.text].filter(Boolean).join(' · ').replace(/\s+/g, ' ').slice(0, BODY_MAX), path };
    }
    case 'usage': return { title: t.usage, body: t.usageBody, path: '/' };
    default: return null;
  }
}

/**
 * @param {{ notify: (title: string, body: string, onClick: () => void) => (() => void), open: (path: string) => void,
 *   isMasked: () => boolean, getLocale: () => string, now?: () => number }} deps
 */
export function createAlertNotifier({ notify, open, isMasked, getLocale, now = Date.now }) {
  let seen = null;
  /** 떠 있는 물음의 알림 { a, close }. */
  let asked = [];
  return {
    /** @param {unknown} alerts @param {Array<{ sessionId: string, at: number, name: string | null, text: string | null }> | undefined} waiting 모르면 undefined */
    show(alerts, waiting) {
      const askOf = (a) => waiting?.find((w) => w.sessionId === a.session?.id && w.at === a.asked_at);
      if (waiting) asked = asked.filter((n) => askOf(n.a) || n.close());
      if (!Array.isArray(alerts)) return;
      const first = seen === null;
      seen ??= new Set();
      for (const a of [...alerts].reverse()) { // 서버는 새것부터 준다
        const key = `${a.id}:${a.at}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const ask = askOf(a);
        if (first || (a.kind === 'waiting' && waiting && !ask)) continue; // 그사이 답했다
        const m = alertMessage(a, { now: now(), locale: getLocale(), masked: isMasked(), ask });
        if (!m) continue;
        const close = notify(m.title, m.body, () => open(m.path));
        if (a.kind === 'waiting') asked.push({ a, close });
      }
    },
  };
}
