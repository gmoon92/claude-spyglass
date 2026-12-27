/**
 * 기간 안 모델 호출의 합 — api_calls·usage_by_session_hour(Migration 094)에서 읽는다.
 *
 * 꽉 찬 시간은 (세션, 모델) 합계 줄로, 정각이 아닌 앞뒤 조각은 호출 하나씩 준다. 아직 비우지 않은 대기열의 호출은 원본에서 정해
 * 옛 값을 빼는 줄(calls = −1)과 새 값을 더하는 줄로 준다 — 방금 저장한 기록이 바로 보인다. 그래서 부르는 쪽은 더하기만 한다.
 * 시작이 없으면 원본이 남아 있는 기간 전체다(합계 표는 더 오래 남지만, 다른 화면의 「전체」와 맞춘다).
 */
import type { Database } from 'bun:sqlite';
import { getMetadata } from '../metadata';
import { API_CALLS_COVERED_KEY, HOUR_MS, resolveCalls, type ApiCall } from './api-calls';
import type { QueueRow } from './recount-queue';

export interface UsageRow {
  /** null = 세션을 모르는 프록시 기록. */
  sessionId: string | null;
  /** 호출 시각. 합계 줄은 그 시간의 정각이다. */
  timestamp: number;
  model: string | null;
  calls: number;
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
  /** 훅 기록으로 센 것. */
  estimated: boolean;
}

interface Row { session_id: string; ts: number; model: string; calls: number; i: number; o: number; cc: number; cr: number; estimated: number }

const TOKENS = 'tokens_input AS i, tokens_output AS o, cache_creation_tokens AS cc, cache_read_tokens AS cr, estimated';
const FACTS = `SELECT session_id, ts, model, 1 AS calls, ${TOKENS} FROM api_calls`;
const HOURS = `SELECT session_id, hour AS ts, model, calls, ${TOKENS} FROM usage_by_session_hour`;

const toUsage = (r: Row): UsageRow => ({
  sessionId: r.session_id || null, timestamp: r.ts, model: r.model || null, calls: r.calls,
  input: r.i, output: r.o, cacheCreation: r.cc, cacheRead: r.cr, estimated: r.estimated === 1,
});
const fromCall = (c: ApiCall, sign: 1 | -1): UsageRow =>
  toUsage({ session_id: c.session_id, ts: c.ts, model: c.model, calls: sign, i: sign * c.i, o: sign * c.o, cc: sign * c.cc, cr: sign * c.cr, estimated: c.estimated });

function covers(db: Database, fromTs: number): boolean {
  const covered = getMetadata(db, API_CALLS_COVERED_KEY);
  return covered !== null && Number(covered) <= fromTs;
}

/** 아직 비우지 않은 호출의 차이 줄. */
function pending(db: Database, keep: (c: ApiCall) => boolean): UsageRow[] {
  const queue = db.query("SELECT session_id, item FROM recount_queue WHERE kind = 'usage'").all() as QueueRow[];
  if (queue.length === 0) return [];
  return resolveCalls(db, queue).flatMap(({ before, after }) => [
    ...(before && keep(before) ? [fromCall(before, -1)] : []),
    ...(after && keep(after) ? [fromCall(after, 1)] : []),
  ]);
}

/** [fromTs, toTs] 의 호출. 아직 그 기간을 채우지 않았으면 null — 원본에서 센다. */
export function usageRows(db: Database, fromTs?: number, toTs?: number): UsageRow[] | null {
  if (!covers(db, fromTs ?? 0)) return null;
  const read = db.transaction((): UsageRow[] => {
    const oldest = (db.query('SELECT MIN(ts) AS t FROM api_calls').get() as { t: number | null }).t ?? 0;
    const from = Math.max(fromTs ?? 0, oldest);
    const end = (toTs ?? Number.MAX_SAFE_INTEGER - 1) + 1; // 끝은 포함한다
    const first = Math.ceil(from / HOUR_MS) * HOUR_MS;
    const last = Math.floor(end / HOUR_MS) * HOUR_MS;
    const facts = db.query(`${FACTS} WHERE ts >= ? AND ts < ?`);
    const rows = first < last
      ? [...facts.all(from, first), ...db.query(`${HOURS} WHERE hour >= ? AND hour < ?`).all(first, last), ...facts.all(last, end)]
      : facts.all(from, end);
    return [...(rows as Row[]).map(toUsage), ...pending(db, (c) => c.ts >= from && c.ts < end)];
  });
  return read();
}

/** 이 세션들의 호출(원본이 남아 있는 기간 전체). 아직 다 채우지 않았으면 null. */
export function sessionUsageRows(db: Database, sessionIds: string[]): UsageRow[] | null {
  if (!covers(db, 0)) return null;
  const read = db.transaction((): UsageRow[] => {
    const wanted = new Set(sessionIds);
    const rows = db.query(`${FACTS} WHERE session_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(sessionIds)) as Row[];
    return [...rows.map(toUsage), ...pending(db, (c) => wanted.has(c.session_id))];
  });
  return read();
}
