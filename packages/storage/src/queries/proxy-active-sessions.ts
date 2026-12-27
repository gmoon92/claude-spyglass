/**
 * proxy-active-sessions.ts — 지금 프록시를 쓰는 활성 Claude 세션 목록
 *
 * 책임:
 *   spyglass 를 끄면 끊길 Claude 세션을 센다. 프록시를 쓰는 세션은 시작할 때 받은
 *   `ANTHROPIC_BASE_URL=localhost:<port>` 를 계속 쓰므로, 서버가 꺼지면 API 호출이 실패한다.
 *   데스크톱 앱·종료 명령이 끄기 전에 "활성 세션 N개가 끊깁니다" 를 경고하는 데 쓴다.
 *
 * 활성 판정:
 *   - 창(LIVE_STALE_THRESHOLD_MS, 30분) 안에 프록시 요청이 1건 이상 있다.
 *     화면의 LIVE 세션과 같은 창이다. 실측(최근 7일 프록시 요청 간격 2,627건)에서 30분 넘게 비었다가
 *     이어진 경우는 11건(0.4%) — 그보다 오래 쉰 세션은 놓칠 수 있다.
 *   - SessionEnd 를 받지 않았다(sessions.ended_at IS NULL). 훅 없이 프록시만 지나간 세션(sessions 행 없음)도 포함.
 *   - 세션 id 가 없는 프록시 요청은 셀 수 없으므로 뺀다.
 *
 * 의존성: queries/session(LIVE_STALE_THRESHOLD_MS), queries/project-alias(canonicalProjectNameExpr)
 *
 * 호출 흐름: server routes/proxy-active-sessions.ts → getActiveProxySessions(db, now)
 */

import type { Database } from 'bun:sqlite';
import { LIVE_STALE_THRESHOLD_MS } from './session';
import { canonicalProjectNameExpr } from './project-alias';

export interface ActiveProxySession {
  session_id: string;
  /** 프로젝트 이름(별칭이면 대표 이름). 훅 기록이 없는 세션은 null. */
  project: string | null;
  /** 마지막 프록시 요청 시각(ms). */
  last_request_at: number;
}

export interface ActiveProxySessions {
  /** 활성 판정 창(초). */
  windowSeconds: number;
  /** 마지막 요청 시각 내림차순. */
  sessions: ActiveProxySession[];
}

/**
 * @param now 기준 시각(ms). 라우트에서 한 번 정한 값을 넘긴다.
 */
export function getActiveProxySessions(db: Database, now: number = Date.now()): ActiveProxySessions {
  const cutoff = now - LIVE_STALE_THRESHOLD_MS;
  const project = canonicalProjectNameExpr(db, 's.project_name');
  // `+` 는 세션 색인을 못 쓰게 한다 — 플래너가 묶는 순서를 얻으려고 최근 30분 대신 모든 프록시 행을 훑는다.
  const sessions = db
    .query(
      `SELECT p.session_id AS session_id,
              ${project} AS project,
              MAX(p.timestamp) AS last_request_at
         FROM proxy_requests p
         LEFT JOIN sessions s ON s.id = p.session_id
        WHERE p.timestamp >= ?
          AND +p.session_id IS NOT NULL
          AND s.ended_at IS NULL
        GROUP BY +p.session_id
        ORDER BY last_request_at DESC`,
    )
    .all(cutoff) as ActiveProxySession[];
  return { windowSeconds: LIVE_STALE_THRESHOLD_MS / 1000, sessions };
}
