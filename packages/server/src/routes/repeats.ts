/**
 * /api/repeats 라우트 — 여러 날에 걸쳐 되풀이한 부탁.
 *
 *   - GET /api/repeats  → { success, data: RepeatsResponse } (@spyglass/types repeats.ts). 뺄 때는 POST /api/now/away { key, kind: 'repeat', at }
 *
 * 모든 말을 서로 견주는 집계라, 서버에서는 마지막 답을 먼저 주고 뒤에서 새로 묶는다(runtime/answer-cache.ts). 켠 뒤에 미리 한 번 묶어 둔다.
 *
 * 의존성: @spyglass/storage getRepeats·foundSpan
 */
import { foundSpan, getRepeats } from '@spyglass/storage';
import type { RepeatsResponse } from '@spyglass/types';
import { jsonResponse, type RouteHandler } from './_shared';

export const repeatsRouter: RouteHandler = (_req, db, _url, path, method) => {
  if (path !== '/api/repeats' || method !== 'GET') return null;
  const { filling } = foundSpan(db);
  const data: RepeatsResponse = { asOf: Date.now(), filling, rows: filling ? [] : getRepeats(db) };
  return jsonResponse({ success: true, data });
};
