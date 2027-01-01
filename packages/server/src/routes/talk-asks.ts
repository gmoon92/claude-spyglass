/**
 * /api/talks/* 라우트 — 대화의 「자세히」. 답의 모양은 @spyglass/types talk-asks.ts.
 *
 *   - GET /api/talks/asks?id=          → 내가 한 부탁 모두, 새것부터
 *   - GET /api/talks/did?id=           → 부탁마다 한 일. 긴 대화를 처음 읽을 때 느려서 글과 나눴다
 *   - GET /api/talks/steps?id=&turn=   → 펼친 부탁의 단계. turn 은 턴이나 부탁의 id. 모르는 턴이면 404
 *   - GET /api/talks/length?id=        → 대화 길이
 *   - GET /api/talks/raw?id=           → 마지막으로 보낸 글의 끝부분
 *
 * 의존성: domain/talk-asks.ts
 */
import { didOf, lengthOf, listAsks, rawOf, stepsOf } from '../domain/talk-asks';
import { jsonResponse, type RouteHandler } from './_shared';

export const talkAsksRouter: RouteHandler = (_req, db, url, path, method) => {
  const what = /^\/api\/talks\/(asks|did|steps|length|raw)$/.exec(path)?.[1];
  if (!what || method !== 'GET') return null;
  const id = url.searchParams.get('id');
  const turn = url.searchParams.get('turn');
  if (!id || (what === 'steps' && !turn)) return jsonResponse({ success: false, error: what === 'steps' ? 'id and turn are required' : 'id is required' }, 400);
  const answer = (data: object | null): Response =>
    data ? jsonResponse({ success: true, data }) : jsonResponse({ success: false, error: 'Turn not found' }, 404);
  switch (what) {
    case 'asks': return answer({ rows: listAsks(db, id).reverse() });
    case 'did': return answer({ did: didOf(db, id, Date.now()) });
    case 'steps': return answer(stepsOf(db, id, turn!, Date.now()));
    case 'length': return answer(lengthOf(db, id));
    default: return answer(rawOf(db, id));
  }
};
