/**
 * collector-diagnostics — 수집기 자기 진단(4.17 F11)의 원천 수. 판정은 server status/diagnostics.ts.
 *
 * 범위(dev-plan G4 로 줄인 판): 수집 지연·버린 이벤트는 데이터가 없어(훅이 발생 시각을 안 보냄, 파싱 실패·프록시 502 미저장)
 * 4.17 은 아래 둘만 센다. 그래프 클라이언트 실패는 상태 API graph 항목(P2)이 이미 맡는다.
 *
 *  1. API 응답 이상 — 최근 1시간 /v1/messages 요청 중 429(요청 거절) · 5xx(500~599, 529 과부하 포함).
 *     count_tokens 는 사용량과 무관한 보조 호출이라 뺀다.
 *  2. 한도 정보 읽기 — 최근 6시간 판정 가능한 응답(rate_limit_json 이 NULL 아님 = /v1/messages 2xx, Migration 077)과
 *     그중 한도 헤더가 있는 응답('{}' 아님). 그리고 보관 기간 안에 구독 헤더(representative-claim)를 받은 적이 있는지 —
 *     구독 계정이었는데 헤더가 끊기면 "읽지 못함", 처음부터 없었으면 API 키 사용자라 "정보 없음"(ADR-003 결정 4).
 *
 * 호출자: server status/collect.ts collectDiagnosticInputs(F11 진단), collectStatusInputs(F04 limits 항목의 429 수·마지막 시각 —
 *   "최근 1시간 429" 의 정의가 두 곳에 생기지 않게 같은 쿼리를 쓴다)
 */

import type { Database } from 'bun:sqlite';
import { indexedBy } from './first-screen-indexes';

/** API 응답 이상을 보는 창 — 화면 문구 "최근 1시간" 과 같다. */
export const API_WINDOW_MS = 60 * 60 * 1000;
/** 한도 헤더가 끊겼다고 보는 창 — ADR-003 결정 4 의 6시간. */
export const LIMIT_HEADER_WINDOW_MS = 6 * 60 * 60 * 1000;

export interface CollectorDiagnosticCounts {
  /** lastRateLimitedAt: 창 안 마지막 429 시각(ms), 없으면 null — F04 limits 항목의 last_429_at. */
  api: { windowMs: number; total: number; rateLimited: number; serverErrors: number; lastRateLimitedAt: number | null };
  limitHeaders: { windowMs: number; responses: number; withHeaders: number; subscriberSeen: boolean };
}

export function getCollectorDiagnosticCounts(db: Database, nowMs: number): CollectorDiagnosticCounts {
  const api = db.query(`
    SELECT COUNT(*)                                                  AS total,
           COALESCE(SUM(status_code = 429), 0)                       AS rateLimited,
           COALESCE(SUM(status_code BETWEEN 500 AND 599), 0)         AS serverErrors,
           MAX(CASE WHEN status_code = 429 THEN timestamp END)       AS lastRateLimitedAt
      FROM proxy_requests
     WHERE timestamp >= ? AND timestamp <= ? AND path = '/v1/messages'
  `).get(nowMs - API_WINDOW_MS, nowMs) as { total: number; rateLimited: number; serverErrors: number; lastRateLimitedAt: number | null };

  const headers = db.query(`
    SELECT COUNT(*)                                   AS responses,
           COALESCE(SUM(rate_limit_json <> '{}'), 0)  AS withHeaders
      FROM proxy_requests ${indexedBy(db, 'idx_proxy_requests_limits', 'idx_proxy_requests_rate_limit')}
     WHERE rate_limit_json IS NOT NULL AND timestamp >= ? AND timestamp <= ?
  `).get(nowMs - LIMIT_HEADER_WINDOW_MS, nowMs) as { responses: number; withHeaders: number };

  const subscriber = db.query(`
    SELECT 1 FROM proxy_requests
     WHERE rate_limit_json IS NOT NULL AND rate_limit_json LIKE '%"representative-claim"%'
     LIMIT 1
  `).get();

  return {
    api: { windowMs: API_WINDOW_MS, ...api },
    limitHeaders: { windowMs: LIMIT_HEADER_WINDOW_MS, ...headers, subscriberSeen: subscriber != null },
  };
}
