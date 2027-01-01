/**
 * /api/again 라우트 — 「또」: Claude 가 또 막힌 것과 내가 또 한 말.
 *
 *   - GET /api/again          → { success, data: AgainResponse } (@spyglass/types again.ts). 센 표만 읽는다.
 *   - GET /api/again/one?id=  → { success, data: AgainOne }. 연 것 하나만 원본을 읽는다. 세어 둔 적이 없는 번호면 404.
 *
 * 의존성: @spyglass/storage getAgain·getAgainOne, routes/sessions.ts firstHumanPrompt(대화 이름)
 */
import { getAgain, getAgainOne } from '@spyglass/storage';
import { hideSecrets, type AgainOne } from '@spyglass/types';
import { jsonResponse, type RouteHandler } from './_shared';
import { firstHumanPrompt } from './sessions';

export const againRouter: RouteHandler = (_req, db, url, path, method) => {
  if (method !== 'GET') return null;
  if (path === '/api/again') return jsonResponse({ success: true, data: getAgain(db) });
  if (path !== '/api/again/one') return null;
  const id = url.searchParams.get('id');
  if (!id) return jsonResponse({ success: false, error: 'id is required' }, 400);
  const one = getAgainOne(db, id);
  if (!one) return jsonResponse({ success: false, error: 'Not found' }, 404);
  const names = new Map([...new Set(one.hits.map((h) => h.sessionId))].map((talk) => [talk, hideSecrets(firstHumanPrompt(db, talk)?.text ?? '') || null]));
  const data: AgainOne = { ...one, hits: one.hits.map((h) => ({ ...h, name: names.get(h.sessionId)! })) };
  return jsonResponse({ success: true, data });
};
