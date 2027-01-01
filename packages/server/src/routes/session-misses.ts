/**
 * 세션 턴별 놓침 라우트 — GET /api/sessions/:id/misses (5.2 턴별 놓침, 시안 S20)
 *
 * 책임: 세션 하나에서 규칙 기반 놓침이 있는 턴과 놓친 문서를 돌려준다.
 *   계산은 hit-rate/session-misses buildSessionMisses 가 단일 출처이고 문서 건강 Worker 에서만 돈다. 이 파일은 HTTP 계약만 맡는다.
 *
 * 호출 흐름: 웹 세션 [흐름] 탭(web lib/session-misses-api.ts)이 턴 옆에 「push 스킬 놓침 · 손으로 git push」 를 그릴 때.
 *   routes/sessions.ts 의 `/api/sessions/:id` catch-all 보다 먼저 등록한다(api.ts).
 *
 * 응답: { success, data: { session_id, judged_to, turns[{ turn_id, turn_at, misses[{ doc, kind, excerpt }] }], rules_unread }, meta: { total } }.
 *   rules_unread: 읽지 못한 규칙이 있어 놓침이 틀릴 수 있다 — 다 읽을 때까지 상태는 stale 이다.
 *   turns 는 놓침이 있는 턴만. judged_to 뒤 턴은 판정 전(놓침 없음이 아니다). 세션이 없으면 404.
 *
 * 계산 상태: 200 ready·stale(지난 값, judged_to 가 그 시각), 202 computing, 500 — _shared workerStateResponse.
 */

import { getSessionById } from '@spyglass/storage';
import { getSessionMissesState } from '../hit-rate/session-misses';
import { jsonResponse, pathPart, workerStateResponse, type RouteHandler } from './_shared';

export const sessionMissesRouter: RouteHandler = (_req, db, _url, path, method) => {
  if (method !== 'GET') return null;
  const m = path.match(/^\/api\/sessions\/([^/]+)\/misses$/);
  if (!m) return null;

  const sessionId = pathPart(m[1]);
  if (!getSessionById(db, sessionId)) {
    return jsonResponse({ success: false, error: 'Session not found' }, 404);
  }
  return workerStateResponse(getSessionMissesState(db, sessionId), (data) => ({ meta: { total: data.turns.length } }));
};
