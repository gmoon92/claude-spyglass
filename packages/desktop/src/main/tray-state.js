/**
 * tray-state.js — 메뉴 막대 아이콘의 판정(순수, electron 무관).
 *
 * 모양은 셋이다: 보통, 나를 기다림, 한도가 가까움. 둘이 겹치면 나를 기다림이 먼저다.
 * 기록이 멈추면 모양은 그대로 두고 표 전체가 옅어진다. 도는 중은 하루 내내 바뀌므로 싣지 않고 작은 창이 말한다.
 *
 * 의존성: desktop-text.js. 호출 흐름: tray.js(poller 스냅샷·서버 이벤트) → judgeTray → 아이콘 · 곁의 글자 · 작은 창의 쪽
 */
import { desktopText } from './desktop-text.js';

/** 켠 뒤 첫 답을 기다리는 시간. 넘으면 서버가 멈춘 것으로 본다. */
export const STARTING_MS = 30_000;
/** 한 번 실패만으로는 멈췄다고 하지 않는다. */
const STOPPED_AFTER_FAILURES = 2;
/** 서버는 답하지만 기록이 들어오지 않는 까닭. 웹 features/now/use-now-feed.ts 와 같다. */
const CUT = new Set(['settings-broken', 'not-registered', 'script-missing', 'not-receiving']);
/** 한도가 가깝다고 보는 사용률(%). */
const NEAR_LIMIT = 85;

/**
 * @typedef {'normal' | 'asking' | 'limit'} TrayIcon
 * @typedef {'up' | 'checking' | 'updating' | 'stopped' | 'restart-failed' | 'external-down'} ServerState
 *   external-down 은 앱이 다시 띄우지 않는 서버(brew services·개발 서버)가 멈춘 것.
 * @typedef {{ icon: TrayIcon, stopped: boolean, unconnected: boolean, server: ServerState, beside: string, since: number | null }} TrayJudgement
 *   stopped 면 옅게 그린다. unconnected 면 멈춘 것이 아니라 아직 받은 기록이 없는 것이다. since 는 서버가 마지막으로 답한 때.
 */

function serverState({ now, startedAt, updating, serverOwner, serverExited, restartFailed, health }) {
  if (updating) return 'updating';
  if (serverExited) return restartFailed ? 'restart-failed' : 'stopped';
  const failing = health.consecutiveFailures >= STOPPED_AFTER_FAILURES;
  if (health.lastOkAt === null && !failing && now - startedAt < STARTING_MS) return 'checking';
  if (health.lastOkAt === null || failing) return serverOwner === 'external' ? 'external-down' : 'stopped';
  return 'up';
}

/** 지금 창에서 더 많이 찬 한도(%). 리셋이 지난 창은 뺀다. */
function fullest(items, now) {
  const limits = items.find((it) => it.id === 'limits')?.detail;
  const used = [limits?.five_hour, limits?.seven_day].filter((w) => w?.resets_at > now).map((w) => w.used_percentage);
  return used.length > 0 ? Math.round(Math.max(...used)) : 0;
}

/**
 * @param {{
 *   now: number, startedAt: number, updating: boolean, serverOwner: 'app' | 'external' | 'none', serverExited: boolean, restartFailed: boolean,
 *   health: { lastOkAt: number | null, consecutiveFailures: number },
 *   talks: { waiting?: Array<{ kind: string }> } | null,
 *   status: { items?: Array<{ id: string, level: string, reason: string, detail?: Record<string, any> }> } | null,
 * }} s talks 는 GET /api/now, status 는 GET /api/status 의 data
 * @returns {TrayJudgement}
 */
export function judgeTray(s) {
  const server = serverState(s);
  const items = s.status?.items ?? [];
  const hooks = items.find((it) => it.id === 'hooks');
  const cut = hooks?.level === 'error' && CUT.has(hooks.reason);
  // 거듭 막힌 대화(stuck)는 내 답을 기다리는 것이 아니다.
  const asks = (s.talks?.waiting ?? []).filter((w) => w.kind !== 'stuck').length;
  const full = fullest(items, s.now);
  const icon = asks > 0 ? 'asking' : full >= NEAR_LIMIT ? 'limit' : 'normal';
  const stopped = server === 'up' ? cut : server !== 'checking' && server !== 'updating';
  const beside = server !== 'up' ? '' : icon === 'limit' ? `${full}%` : asks > 1 ? String(asks) : '';
  const unconnected = server === 'up' && cut && hooks.detail?.lastEventAt === null;
  return { icon, stopped, unconnected, server, beside, since: s.health.lastOkAt };
}

/** 아이콘에 마우스를 올렸을 때. VoiceOver 도 이것을 읽는다. */
export function trayTooltip(j, locale) {
  const t = desktopText(locale).tray;
  const key = j.server === 'checking' || j.server === 'updating' ? j.server : j.unconnected ? 'unconnected' : j.stopped ? 'stopped' : j.icon;
  return t.tooltip(t[key]);
}
