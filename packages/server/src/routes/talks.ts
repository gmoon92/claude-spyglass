/**
 * /api/talks 라우트 — 「대화」 목록과 상세.
 *
 *   - GET /api/talks?before=&limit=20  → { success, data: TalksResponse } (@spyglass/types talks.ts). before 는 앞 쪽의 next
 *   - GET /api/talks?id=<대화>         → 그 대화 한 줄. 없으면 404. 목록에서 빼는 대화도 준다 — 다른 화면의 링크로 연다
 *
 * 의존성: @spyglass/storage listTalks·getTalk, domain/session-title.ts(이름과 마지막 부탁)
 */
import type { Database } from 'bun:sqlite';
import { foundSpan, getLastPromptPreviews, getTalk, listTalks, parseTalkPosition, type TalkRow } from '@spyglass/storage';
import type { Talk, TalksResponse } from '@spyglass/types';
import { pickFirstHumanPrompt } from '../domain/session-title';
import { jsonResponse, parseListLimit, type RouteHandler } from './_shared';
import { firstHumanPrompt } from './sessions';

const MAX_LIMIT = 100;

export const talksRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/talks' || method !== 'GET') return null;
  const asOf = Date.now();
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
  const { rows, next } = listTalks(db, { now: asOf, before, limit: limit.limit });
  return answer(rows, next);
};

function named(db: Database, row: TalkRow, now: number): Talk {
  const name = firstHumanPrompt(db, row.sessionId)?.text ?? null;
  const askBefore = (at: number): string | null => pickFirstHumanPrompt(getLastPromptPreviews(db, row.sessionId, at))?.text ?? null;
  return { ...row, name, lastAsk: askBefore(now), waiting: row.waiting && { ...row.waiting, name, ask: askBefore(row.waiting.at) } };
}
