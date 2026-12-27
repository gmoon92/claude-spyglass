/**
 * collection-signals.ts — 수집이 실제로 되고 있는지 보는 신호 3개(상태 API·doctor 의 입력).
 *
 * 책임:
 *   - lastEventAt        : 마지막 훅 수신 시각(B1 — settings.json 문자열이 아니라 실제 수신으로 판정). claude_events 와 requests 중
 *                          늦은 쪽 — Claude 세션이 이미 열린 채로 spyglass 를 켜면 첫 기록이 /collect(requests)로만 와서
 *                          claude_events 만 보면 첫 Stop 전까지 '첫 기록 대기' 로 남았다(F07).
 *   - lastProxyRequestAt : 마지막 프록시 요청 시각.
 *   - bypassedSessions   : 창 안에 실제로 일한 훅 세션 중 프록시 요청이 0건인 세션 수(B2 — 프록시 미경유).
 *     "일했다" = UserPromptSubmit 또는 Stop 이 있다. SessionStart·SessionEnd 만 있는 빈 세션은 API 를 부르지 않았으므로 뺀다
 *     (운영 DB 사본 실측: 이 조건 없이는 최근 24시간 오탐 3건, 3건 모두 빈 세션).
 *   판정(정상·주의·문제)은 하지 않는다 — server status/evaluate.ts.
 *
 * 의존성: claude_events(idx_events_timestamp·idx_events_session_time), requests(idx_requests_timestamp),
 *         proxy_requests(idx_proxy_requests_timestamp·session_id) — MAX 는 모두 덮는 색인 한 번으로 끝난다.
 *
 * 호출 흐름: server status/collect.ts → getCollectionSignals(db, now)
 */

import type { Database } from 'bun:sqlite';

/** 미경유 세션을 세는 창 — 최근 하루. 내부 상수(사용자 설정 아님). */
export const BYPASS_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface CollectionSignals {
  lastEventAt: number | null;
  lastProxyRequestAt: number | null;
  bypassedSessions: number;
  windowSeconds: number;
}

/**
 * 창 안의 이벤트를 모두 읽지 않는다 — 세션 색인을 세션마다 한 칸씩 건너뛰며 이름만 모으고, 창 안에 이벤트가 있고 프록시 요청이
 * 없는 세션에서만 「일했다」 이벤트를 찾는다(창의 첫 이벤트부터라 보통 몇 행 안에 끝난다).
 */
const BYPASSED_SESSIONS_SQL = `
  WITH RECURSIVE hook_sessions(id) AS (
    SELECT MIN(session_id) FROM claude_events
    UNION ALL
    SELECT (SELECT MIN(session_id) FROM claude_events WHERE session_id > hook_sessions.id) FROM hook_sessions WHERE id IS NOT NULL
  )
  SELECT COUNT(*) AS n FROM hook_sessions h
   WHERE h.id IS NOT NULL
     AND EXISTS (SELECT 1 FROM claude_events e WHERE e.session_id = h.id AND e.timestamp >= ?)
     AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = h.id AND p.timestamp >= ?)
     AND EXISTS (SELECT 1 FROM claude_events e INDEXED BY idx_events_session_time
                  WHERE e.session_id = h.id AND e.timestamp >= ? AND e.event_type IN ('UserPromptSubmit', 'Stop'))`;

/**
 * @param now 기준 시각(ms). 라우트에서 한 번 정한 값을 넘긴다.
 */
export function getCollectionSignals(db: Database, now: number = Date.now()): CollectionSignals {
  const since = now - BYPASS_WINDOW_MS;
  const lastHookEventAt = (db.query('SELECT MAX(timestamp) AS t FROM claude_events').get() as { t: number | null }).t;
  const lastRequestAt = (db.query('SELECT MAX(timestamp) AS t FROM requests').get() as { t: number | null }).t;
  const lastEventAt = lastHookEventAt == null ? lastRequestAt : lastRequestAt == null ? lastHookEventAt : Math.max(lastHookEventAt, lastRequestAt);
  const lastProxyRequestAt = (db.query('SELECT MAX(timestamp) AS t FROM proxy_requests').get() as { t: number | null }).t;
  const bypassedSessions = (db.query(BYPASSED_SESSIONS_SQL).get(since, since, since) as { n: number }).n;
  return { lastEventAt, lastProxyRequestAt, bypassedSessions, windowSeconds: BYPASS_WINDOW_MS / 1000 };
}
