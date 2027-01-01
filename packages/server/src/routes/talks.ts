/**
 * /api/talks 라우트 — 「대화」 목록과 상세.
 *
 *   - GET /api/talks?project=&group=&sort=&before=&limit=20  → { success, data: TalksResponse } (@spyglass/types talks.ts). sort 는 recent(기본)나 full, before 는 앞 쪽의 next, project 는 그 프로젝트의 대화만, group 은 묶음 하나(open, once, given)
 *   - GET /api/talks?id=<대화>                  → 그 대화 한 줄. 없으면 404. 목록에서 빼는 대화도 준다 — 다른 화면의 링크로 연다
 *   - GET /api/talks/folds?project=             → TalkFolds. 대화마다 살펴야 해서 목록과 따로 준다
 *
 * 의존성: @spyglass/storage listTalks·getTalk·countTalkFolds, domain/session-title.ts(이름과 마지막 부탁)
 */
import type { Database } from 'bun:sqlite';
import { countTalkFolds, foundSpan, getLastPromptPreviews, getTalk, listTalks, parseTalkPosition, type TalkRow } from '@spyglass/storage';
import type { Talk, TalkGroup, TalkSort, TalksResponse } from '@spyglass/types';
import { pickFirstHumanPrompt, pickTellingAsk } from '../domain/session-title';
import { jsonResponse, parseListLimit, type RouteHandler } from './_shared';
import { firstHumanPrompt } from './sessions';

const MAX_LIMIT = 100;
const GROUPS: readonly (string | undefined)[] = ['open', 'once', 'given', undefined] satisfies (TalkGroup | undefined)[];
const SORTS: readonly (string | undefined)[] = ['recent', 'full', undefined] satisfies (TalkSort | undefined)[];

export const talksRouter: RouteHandler = (_req, db, url, path, method) => {
  if (method !== 'GET' || (path !== '/api/talks' && path !== '/api/talks/folds')) return null;
  const asOf = Date.now();
  const project = url.searchParams.get('project') || undefined;
  if (path === '/api/talks/folds') return jsonResponse({ success: true, data: countTalkFolds(db, { now: asOf, project }) });
  const answer = (rows: TalkRow[], next: string | null): Response => {
    const data: TalksResponse = { asOf, filling: foundSpan(db).filling, rows: rows.map((r) => named(db, r, asOf)), next };
    return jsonResponse({ success: true, data });
  };
  const id = url.searchParams.get('id');
  if (id) {
    const talk = getTalk(db, asOf, id);
    return talk ? answer([talk], null) : jsonResponse({ success: false, error: 'Session not found' }, 404);
  }
  const limit = parseListLimit(url, 20, MAX_LIMIT);
  if (limit instanceof Response) return limit;
  const before = url.searchParams.get('before') || undefined;
  if (before !== undefined && !parseTalkPosition(before)) return jsonResponse({ success: false, error: 'before must be the next of the previous page' }, 400);
  const group = url.searchParams.get('group') || undefined;
  if (!GROUPS.includes(group)) return jsonResponse({ success: false, error: 'group must be open, once or given' }, 400);
  const sort = url.searchParams.get('sort') || undefined;
  if (!SORTS.includes(sort)) return jsonResponse({ success: false, error: 'sort must be recent or full' }, 400);
  const { rows, next } = listTalks(db, { now: asOf, project, group: group as TalkGroup | undefined, sort: sort as TalkSort | undefined, before, limit: limit.limit });
  return answer(rows, next);
};

function named(db: Database, row: TalkRow, now: number): Talk {
  const name = firstHumanPrompt(db, row.sessionId)?.text ?? null;
  const last = getLastPromptPreviews(db, row.sessionId, now);
  const askBefore = (at: number): string | null => pickFirstHumanPrompt(getLastPromptPreviews(db, row.sessionId, at))?.text ?? null;
  return { ...row, name, lastAsk: pickFirstHumanPrompt(last)?.text ?? null, tellingAsk: pickTellingAsk(last)?.text ?? null, waiting: row.waiting && { ...row.waiting, name, ask: askBefore(row.waiting.at) }, left: row.left && { ...row.left, name } };
}
