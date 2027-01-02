/**
 * alerts/log.ts — 알린 것의 기록(최근 50개)과 「그만 보기」. metadata 표에 둔다.
 *
 * - 세션 이름은 적지 않는다. 읽을 때 sessions 에서 찾는다 — 정리로 지워진 세션의 이름이 여기 남지 않게.
 * - 물음의 글도 적지 않는다. 앱이 /api/now 에서 가져다 쓴다.
 * - 5분 안에 같은 종류가 3개를 넘으면 하나로 묶는다(물음은 저마다 답해야 하므로 묶지 않는다). 묶음은 번호를 지켜, 세션이 더해져도 앱이 다시 띄우지 않는다.
 * - 「그만 보기」한 종류는 기록도 하지 않는다. 다시 켜면 그때 이어지고 있는 일부터 알린다.
 * - 컨텍스트는 나누는 값을 자동 압축 기준으로 바꾼 뒤 처음 볼 때 이미 찬 대화를 알린 것으로 적기만 한다. 업데이트하자마자 한꺼번에 울리지 않게.
 *
 * 호출 흐름: alerts/watch.ts → recordAlerts · routes/alerts.ts → listAlerts·setMuted · routes/status.ts → recentAlerts(앱이 OS 알림으로 띄운다)
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, setMetadata } from '@spyglass/storage';
import { ALERT_KINDS, type AlertCandidate, type AlertDetail, type AlertKind } from './judge';

const KEY_LOG = 'alerts.log';
const KEY_MUTED = 'alerts.muted';
const KEY_CONTEXT_SEEN = 'alerts.context_seen';
const MAX_ALERTS = 50;
const GROUP_WINDOW_MS = 5 * 60_000;
const GROUP_OVER = 3;
/** 앱이 /api/status 를 2분마다 읽는다. 몇 번 놓쳐도 받을 수 있게 넉넉히 준다. */
const RECENT_MS = 15 * 60_000;

interface LoggedAlert extends AlertDetail {
  id: number;
  at: number;
  kind: AlertKind;
  /** 묶은 세션 수. 묶지 않았으면 1. */
  count: number;
}
interface AlertLog { lastId: number; alerts: LoggedAlert[]; sent: Record<string, number> }

/** 화면과 앱이 받는 모양. session 은 하나짜리 세션 알림에만 있다. */
export interface AlertView extends Omit<LoggedAlert, 'session_id'> {
  session: { id: string; project_name: string | null; alias_no: number | null } | null;
}

function readLog(db: Database): AlertLog {
  const raw = getMetadata(db, KEY_LOG);
  return raw ? JSON.parse(raw) as AlertLog : { lastId: 0, alerts: [], sent: {} };
}

export function getMuted(db: Database): AlertKind[] {
  const names = (getMetadata(db, KEY_MUTED) ?? '').split(',');
  return ALERT_KINDS.filter((k) => names.includes(k));
}

export function setMuted(db: Database, kind: AlertKind, muted: boolean): void {
  const others = getMuted(db).filter((k) => k !== kind);
  setMetadata(db, KEY_MUTED, (muted ? [...others, kind] : others).join(','));
}

export function recordAlerts(db: Database, candidates: AlertCandidate[], now: number): void {
  const log = readLog(db);
  const muted = getMuted(db);
  const sent = Object.fromEntries(Object.entries(log.sent).filter(([, until]) => until > now));
  const firstLook = getMetadata(db, KEY_CONTEXT_SEEN) === null;
  const fresh: AlertCandidate[] = [];
  for (const c of candidates) {
    if (muted.includes(c.kind) || c.once.some((o) => sent[o.key] !== undefined)) continue;
    for (const o of c.once) sent[o.key] = o.until;
    if (!(firstLook && c.kind === 'context')) fresh.push(c);
  }
  if (firstLook) setMetadata(db, KEY_CONTEXT_SEEN, '1');
  if (fresh.length === 0 && !firstLook) return;

  let { lastId, alerts } = log;
  for (const [kind, found] of Map.groupBy(fresh, (c) => c.kind)) {
    const recent = alerts.filter((a) => a.kind === kind && now - a.at < GROUP_WINDOW_MS);
    const count = recent.reduce((n, a) => n + a.count, 0) + found.length;
    if (kind !== 'waiting' && found[0].detail.session_id && count > GROUP_OVER) {
      const group = recent.find((a) => a.count > 1);
      alerts = [...alerts.filter((a) => !recent.includes(a)), { id: group?.id ?? ++lastId, at: group?.at ?? now, kind, count }];
    } else {
      alerts = [...alerts, ...found.map((c) => ({ id: ++lastId, at: now, kind, count: 1, ...c.detail }))];
    }
  }
  setMetadata(db, KEY_LOG, JSON.stringify({ lastId, alerts: alerts.slice(-MAX_ALERTS), sent }));
}

/** 새것부터. 그만 보기로 한 종류는 뺀다. */
export function listAlerts(db: Database): AlertView[] {
  const muted = getMuted(db);
  const session = db.query('SELECT id, project_name, alias_no FROM sessions WHERE id = ?');
  return readLog(db).alerts.filter((a) => !muted.includes(a.kind)).reverse().map(({ session_id, ...a }) => ({
    ...a,
    session: session_id ? (session.get(session_id) as AlertView['session']) ?? { id: session_id, project_name: null, alias_no: null } : null,
  }));
}

export function recentAlerts(db: Database, now: number): AlertView[] {
  return listAlerts(db).filter((a) => now - a.at < RECENT_MS);
}
