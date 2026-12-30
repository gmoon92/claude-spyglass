/**
 * routes/alerts.ts — 알림 목록과 종류별 「그만 보기」.
 *
 *  - GET  /api/alerts      : { alerts, muted } — 최근 50개(새것부터)와 그만 보기로 한 종류. 모양은 alerts/log.ts AlertView.
 *  - POST /api/alerts/mute : { kind, muted } → 바뀐 뒤의 { alerts, muted }. 설정 키가 아니라 이 목록의 상태다.
 */
import type { Database } from 'bun:sqlite';
import { getMuted, listAlerts, setMuted } from '../alerts/log';
import { ALERT_KINDS } from '../alerts/judge';
import { jsonResponse } from './_shared';

export async function alertsRouter(req: Request, db: Database): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  const current = (): Response => jsonResponse({ success: true, data: { alerts: listAlerts(db), muted: getMuted(db) } });
  if (pathname === '/api/alerts' && req.method === 'GET') return current();
  if (pathname === '/api/alerts/mute' && req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as { kind?: unknown; muted?: unknown } | null;
    const kind = ALERT_KINDS.find((k) => k === body?.kind);
    if (!kind || typeof body?.muted !== 'boolean') {
      return jsonResponse({ success: false, error: `kind must be one of ${ALERT_KINDS.join(', ')} and muted must be a boolean` }, 400);
    }
    setMuted(db, kind, body.muted);
    return current();
  }
  return null;
}
