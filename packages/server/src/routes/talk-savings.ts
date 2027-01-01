/**
 * GET /api/talks/savings?id= 라우트 — 줄일 수 있는 사용량(K26). 모양은 @spyglass/types talk-savings.ts. 모르는 대화면 404.
 *
 * 호출 흐름: routes/read-routes.ts → 여기 → storage queries/talk-savings.ts
 */
import { getTalkSavings } from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';

export const talkSavingsRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/talks/savings' || method !== 'GET') return null;
  const id = url.searchParams.get('id');
  if (!id) return jsonResponse({ success: false, error: 'id is required' }, 400);
  const savings = getTalkSavings(db, id);
  return savings ? jsonResponse({ success: true, data: savings }) : jsonResponse({ success: false, error: 'Talk not found' }, 404);
};
