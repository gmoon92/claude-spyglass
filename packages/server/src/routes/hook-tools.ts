/**
 * /api/hook-tools 라우트 — 훅·도구별 시간과 토큰(L24), 30일.
 *
 *   - GET /api/hook-tools → { success, data: HookToolsAnswer } (@spyglass/types hook-tools.ts). 모아 둔 표만 읽는다.
 *     모으기는 이 주소를 처음 부른 때부터 한다(api.ts 가 표시한다). 그래서 첫 답은 늘 filling 이다.
 *
 * 의존성: @spyglass/storage getHookTools
 */
import { getHookTools } from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';

export const hookToolsRouter: RouteHandler = (_req, db, _url, path, method) =>
  (method === 'GET' && path === '/api/hook-tools' ? jsonResponse({ success: true, data: getHookTools(db) }) : null);
