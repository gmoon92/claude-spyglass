/**
 * /api/now 라우트 — 지금 내가 움직일 일과 하다 만 일.
 *
 *   - GET /api/now?since=<ms>  → { success, data: NowResponse } (@spyglass/types now.ts)
 *       since: 마지막으로 본 때. 그 뒤에 끝난 대화를 준다. 없으면 하루, 이레보다 앞이면 이레. 정수가 아니면 400.
 *   - GET /api/now/left        → { success, data: NowLeftResponse }
 *
 * 앞의 것은 첫 화면이 기다리므로 목록 줄, 뒤의 것은 이레를 훑으므로 집계 줄(runtime/read-runner.ts)에서 돈다.
 * 의존성: @spyglass/storage getNow·listLeft, domain/session-title.ts(이름과 마지막 부탁)
 */
import type { Database } from 'bun:sqlite';
import type { NowLeftResponse, NowResponse } from '@spyglass/types';
import { getLastPromptPreviews, getNow, listLeft } from '@spyglass/storage';
import { pickFirstHumanPrompt } from '../domain/session-title';
import { jsonResponse, parseMsParam, type RouteHandler } from './_shared';
import { firstHumanPrompt } from './sessions';

const DAY_MS = 24 * 60 * 60_000;
const SINCE_MAX_DAYS = 7;

export const nowRouter: RouteHandler = (_req, db, url, path, method) => {
  if (method !== 'GET') return null;
  if (path === '/api/now/left') return jsonResponse({ success: true, data: readLeft(db, Date.now()) });
  if (path !== '/api/now') return null;
  const since = parseMsParam(url.searchParams.get('since'));
  if (since === undefined) return jsonResponse({ success: false, error: 'since must be a ms epoch integer' }, 400);
  const now = Date.now();
  return jsonResponse({ success: true, data: readNow(db, now, Math.max(since ?? now - DAY_MS, now - SINCE_MAX_DAYS * DAY_MS)) });
};

const nameOf = (db: Database, sessionId: string): string | null => firstHumanPrompt(db, sessionId)?.text ?? null;

function readLeft(db: Database, now: number): NowLeftResponse {
  return { asOf: now, rows: listLeft(db, now).map((r) => ({ ...r, name: nameOf(db, r.sessionId) })) };
}

function readNow(db: Database, now: number, since: number): NowResponse {
  const { waiting, finished, running, settling, asOf } = getNow(db, { now, since });
  const name = (sessionId: string): string | null => nameOf(db, sessionId);
  return {
    asOf,
    waiting: waiting.map((w) => ({
      ...w, name: name(w.sessionId), ask: pickFirstHumanPrompt(getLastPromptPreviews(db, w.sessionId, w.at))?.text ?? null,
    })),
    finished: { ...finished, rows: finished.rows.map((r) => ({ ...r, name: name(r.sessionId) })) },
    running: running.map((r) => ({ ...r, name: name(r.sessionId) })),
    settling,
  };
}
