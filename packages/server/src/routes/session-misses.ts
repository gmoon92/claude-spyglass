/**
 * 세션 턴별 놓침 라우트 — GET /api/sessions/:id/misses (5.2 턴별 놓침, 시안 S20)
 *
 * 책임: 세션 하나에서 규칙 기반 놓침이 있는 턴과 놓친 문서를 돌려준다.
 *   계산은 hit-rate/session-misses buildSessionMisses 가 단일 출처(getSessionMisses 가 5초 메모)이고, 이 파일은 HTTP 계약만 맡는다.
 *
 * 호출 흐름: 웹 세션 [흐름] 탭(web lib/session-misses-api.ts)이 턴 옆에 「push 스킬 놓침 · 손으로 git push」 를 그릴 때.
 *   routes/sessions.ts 의 `/api/sessions/:id` catch-all 보다 먼저 등록한다(api.ts).
 *
 * 응답: { success, data: { session_id, judged_to, turns[{ turn_id, turn_at, misses[{ doc, kind, excerpt }] }] }, meta: { total } }.
 *   turns 는 놓침이 있는 턴만. judged_to 뒤 턴은 판정 전(놓침 없음이 아니다). 세션이 없으면 404.
 */

import { getSessionById } from '@spyglass/storage';
import { getSessionMisses } from '../hit-rate/session-misses';
import { jsonResponse, type RouteHandler } from './_shared';

export const sessionMissesRouter: RouteHandler = (_req, db, _url, path, method) => {
  if (method !== 'GET') return null;
  const m = path.match(/^\/api\/sessions\/([^/]+)\/misses$/);
  if (!m) return null;

  const sessionId = decodeURIComponent(m[1]);
  if (!getSessionById(db, sessionId)) {
    return jsonResponse({ success: false, error: 'Session not found' }, 404);
  }
  const data = getSessionMisses(db, sessionId);
  return jsonResponse({ success: true, data, meta: { total: data.turns.length } });
};
