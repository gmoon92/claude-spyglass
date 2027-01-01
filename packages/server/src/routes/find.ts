/**
 * /api/find, /api/files/history 라우트 — 내가 친 말, Claude 의 답, 내가 정한 것, 고친 파일을 글로 찾는다.
 *
 *   - GET /api/find?q=&kind=mine|answer|decision|file&scope=all&before=&limit=50  → { success, data: FindResponse } (@spyglass/types find.ts)
 *       q      : 찾을 낱말. 여럿이면 모두 든 글만. 영문은 크고 작음을 가리지 않는다. % 와 _ 도 글자다. 비면 빈 목록
 *       kind   : 없으면 네 종류를 섞어 준다
 *       scope  : all 이면 워커의 답, 턴 중간의 답, 임시 폴더의 파일까지
 *       before : 앞 쪽의 next, 또는 시각(ms)
 *       limit  : 1~200
 *
 *   - GET /api/files/history?path=<경로>  → { success, data: FileHistoryResponse } — 편집 도구로 고친 때와 그때 한 부탁. path 가 없으면 400
 *
 * 의존성: @spyglass/storage findTexts·getFileHistory, routes/sessions.ts firstHumanPrompt(대화 이름), domain/session-title.ts(부탁의 글)
 */
import type { Database } from 'bun:sqlite';
import { findTexts, getFileHistory, parseBefore } from '@spyglass/storage';
import { FIND_KINDS, type FindKind } from '@spyglass/types';
import { titleText } from '../domain/session-title';
import { jsonResponse, parseListLimit, type RouteHandler } from './_shared';
import { firstHumanPrompt } from './sessions';

const MAX_LIMIT = 200;
const isKind = (v: string): v is FindKind => (FIND_KINDS as readonly string[]).includes(v);

export const findRouter: RouteHandler = (_req, db, url, path, method) => {
  if (method !== 'GET') return null;
  if (path === '/api/files/history') return fileHistory(db, url.searchParams.get('path'));
  if (path !== '/api/find') return null;
  const param = (key: string): string | undefined => url.searchParams.get(key) || undefined;
  const kind = param('kind');
  const scope = param('scope');
  const before = param('before');
  const limit = parseListLimit(url, 50, MAX_LIMIT);
  if (limit instanceof Response) return limit;
  const bad = (error: string): Response => jsonResponse({ success: false, error }, 400);
  if (kind !== undefined && !isKind(kind)) return bad(`kind must be one of ${FIND_KINDS.join(', ')}`);
  if (scope !== undefined && scope !== 'all') return bad('scope must be all');
  if (before !== undefined && !parseBefore(before)) return bad('before must be a ms epoch integer or the next of the previous page');

  const found = findTexts(db, { q: param('q') ?? '', kind, all: scope === 'all', before, limit: limit.limit });
  return jsonResponse({ success: true, data: { ...found, rows: named(db, found.rows) } });
};

/** 줄마다 대화 이름을 붙인다. */
function named<T extends { sessionId: string }>(db: Database, rows: T[]): Array<T & { name: string | null }> {
  const names = new Map<string, string | null>();
  return rows.map((r) => {
    if (!names.has(r.sessionId)) names.set(r.sessionId, firstHumanPrompt(db, r.sessionId)?.text ?? null);
    return { ...r, name: names.get(r.sessionId)! };
  });
}

function fileHistory(db: Database, file: string | null): Response {
  if (!file) return jsonResponse({ success: false, error: 'path is required' }, 400);
  const history = getFileHistory(db, file);
  // 그림만 붙인 부탁처럼 글이 남지 않으면 null 이다. 누가 했는지는 그대로 둔다.
  const rows = named(db, history.rows).map((r) => ({ ...r, ask: r.ask === null ? null : titleText(r.ask) || null }));
  return jsonResponse({ success: true, data: { ...history, rows } });
}
