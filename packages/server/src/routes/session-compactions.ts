/**
 * 세션 압축 이력 라우트 — GET /api/sessions/:id/compactions
 *
 * 책임: 세션에서 일어난 압축(/compact·자동 압축)의 시각·trigger·전후 컨텍스트 토큰을 시간순으로 돌려준다.
 *   계산은 @spyglass/storage getSessionCompactions 가 단일 출처이고, 이 파일은 HTTP 계약만 맡는다.
 *
 * 의존성: @spyglass/storage (getSessionById, getSessionCompactions), ./_shared (jsonResponse).
 *
 * 호출 흐름: 웹 컨텍스트 차트(features/dashboard/ContextChart)가 선택 세션의 압축 경계를 그릴 때 호출한다.
 *   routes/sessions.ts 의 `/api/sessions/:id` catch-all 보다 먼저 등록한다(api.ts).
 *
 * 응답: { success, data: SessionCompaction[], meta: { total } }. 세션이 없으면 404.
 */

import { getSessionById, getSessionCompactions } from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';

export const sessionCompactionsRouter: RouteHandler = (_req, db, _url, path, method) => {
  if (method !== 'GET') return null;
  const m = path.match(/^\/api\/sessions\/([^/]+)\/compactions$/);
  if (!m) return null;

  const sessionId = decodeURIComponent(m[1]);
  if (!getSessionById(db, sessionId)) {
    return jsonResponse({ success: false, error: 'Session not found' }, 404);
  }
  const data = getSessionCompactions(db, sessionId);
  return jsonResponse({ success: true, data, meta: { total: data.length } });
};
