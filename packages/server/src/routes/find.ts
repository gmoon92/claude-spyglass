/**
 * /api/find, /api/files/history 라우트 — 내가 친 말, Claude 의 답, 내가 정한 것, 고친 파일을 글로 찾는다.
 *
 *   - GET /api/find?q=&project=&kind=mine|answer|decision|file&scope=all&before=&limit=50  → { success, data: FindResponse } (@spyglass/types find.ts)
 *       q      : 찾을 낱말. 여럿이면 모두 든 글만. 영문은 크고 작음을 가리지 않는다. % 와 _ 도 글자다. 비면 빈 목록
 *       project: 그 프로젝트의 대화에서만. 없으면 모두에서 찾고, 이름이 맞는 프로젝트도 하나 준다
 *       kind   : 없으면 네 종류를 섞어 준다
 *       scope  : all 이면 워커의 답, 턴 중간의 답, 임시 폴더의 파일까지
 *       before : 앞 쪽의 next, 또는 시각(ms)
 *       limit  : 1~200
 *
 *   - GET /api/find/one?id=<줄의 id>  → { success, data: FoundOne } — 고른 줄의 답, 그다음 부탁, 고르지 않은 보기. 파일이거나 없으면 404
 *
 *   - GET /api/files/history?path=<경로>  → { success, data: FileHistoryResponse } — 편집 도구로 고친 때와 그때 한 부탁. path 가 없으면 400
 *
 * 의존성: @spyglass/storage findTexts·findTalkProject·getFoundOne·getFileHistory, routes/sessions.ts firstHumanPrompt(대화 이름), domain/session-title.ts(부탁의 글)
 */
import type { Database } from 'bun:sqlite';
import { findTalkProject, findTexts, getFileHistory, getFoundOne, parseBefore, projectAliasNumbers } from '@spyglass/storage';
import { FIND_KINDS, type FindKind } from '@spyglass/types';
import { titleText } from '../domain/session-title';
import { jsonResponse, parseListLimit, type RouteHandler } from './_shared';
import { firstHumanPrompt } from './sessions';

const MAX_LIMIT = 200;
const isKind = (v: string): v is FindKind => (FIND_KINDS as readonly string[]).includes(v);

export const findRouter: RouteHandler = (_req, db, url, path, method) => {
  if (method !== 'GET') return null;
  if (path === '/api/files/history') return fileHistory(db, url.searchParams.get('path'));
  if (path === '/api/find/one') return foundOne(db, url.searchParams.get('id'));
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

  const q = param('q') ?? '';
  const inside = param('project');
  const found = findTexts(db, { q, kind, project: inside, all: scope === 'all', before, limit: limit.limit });
  const project = inside === undefined && before === undefined ? findTalkProject(db, Date.now(), q) : null;
  const numbers = projectAliasNumbers(db);
  const rows = named(db, found.rows).map((r) => ({ ...r, projectAliasNo: (r.project !== null && numbers.get(r.project)) || null }));
  return jsonResponse({ success: true, data: { ...found, project, rows } });
};

/** 줄마다 대화 이름을 붙인다. */
export function named<T extends { sessionId: string }>(db: Database, rows: T[]): Array<T & { name: string | null }> {
  const names = new Map<string, string | null>();
  return rows.map((r) => {
    if (!names.has(r.sessionId)) names.set(r.sessionId, firstHumanPrompt(db, r.sessionId)?.text ?? null);
    return { ...r, name: names.get(r.sessionId)! };
  });
}

function foundOne(db: Database, id: string | null): Response {
  if (!id) return jsonResponse({ success: false, error: 'id is required' }, 400);
  const one = getFoundOne(db, id, Date.now());
  if (!one) return jsonResponse({ success: false, error: 'Found text not found' }, 404);
  return jsonResponse({ success: true, data: { ...one, ask: titleOf(one.ask), nextAsk: titleOf(one.nextAsk) } });
}

/** 그림만 붙인 부탁처럼 글이 남지 않으면 null 이다. */
export const titleOf = (text: string | null): string | null => (text === null ? null : titleText(text) || null);

function fileHistory(db: Database, file: string | null): Response {
  if (!file) return jsonResponse({ success: false, error: 'path is required' }, 400);
  const history = getFileHistory(db, file);
  const rows = named(db, history.rows).map((r) => ({ ...r, ask: titleOf(r.ask) }));
  return jsonResponse({ success: true, data: { ...history, rows } });
}
