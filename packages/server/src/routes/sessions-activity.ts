/**
 * 세션 목록용 한 일 요약 일괄 조회 라우트 (4.17 F08, ADR-007).
 *
 * @description
 *   사이드바 세션 행 둘째 줄("파일 12개 수정", "명령 40번", "웹 3번")을 그리려고, 보이는 세션 id 묶음으로 한 번에 받는다.
 *   세션 목록 API(/api/sessions)는 바꾸지 않는다 — 500행 전부를 매번 집계하지 않게.
 *
 *   - GET /api/sessions/activity?ids=a,b,c   (최대 MAX_IDS 개)
 *       data: { [session_id]: { files_edited, commands, web, duration_ms } }
 *       기록이 없는 세션은 맵에서 빠진다. 파일 경로 원문은 싣지 않는다(CON-024).
 *
 *   `/api/sessions/:id` catch-all 보다 먼저 등록해야 한다(api.ts).
 *   소비자: web features/browse/use-sessions-activity.ts → SessionRow 둘째 줄.
 *   의존: @spyglass/storage getSessionActivity(정의·집계 규칙)
 */
import { getSessionActivity } from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';

/** 한 번에 받을 세션 수 상한 — /api/sessions/context 와 같다(사이드바 한 프로젝트 분량). */
export const MAX_IDS = 100;

export const sessionsActivityRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/sessions/activity' || method !== 'GET') return null;
  const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) return jsonResponse({ success: false, error: 'ids is required' }, 400);
  if (ids.length > MAX_IDS) return jsonResponse({ success: false, error: `ids must be at most ${MAX_IDS}` }, 400);
  return jsonResponse({ success: true, data: getSessionActivity(db, ids) });
};
