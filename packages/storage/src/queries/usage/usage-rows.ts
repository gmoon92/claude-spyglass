/**
 * 기간 안 모델 호출의 합 — api_calls·usage_by_session_hour(Migration 094)에서 읽는다.
 *
 * 꽉 찬 시간은 (세션, 모델) 합계 줄로, 정각이 아닌 앞뒤 조각은 호출 하나씩 준다. 아직 비우지 않은 대기열의 호출은 원본에서 정해
 * 옛 값을 빼는 줄(calls = −1)과 새 값을 더하는 줄로 준다 — 방금 저장한 기록이 바로 보인다. 그래서 부르는 쪽은 더하기만 한다.
 * 시작이 없으면 원본이 남아 있는 기간 전체다(합계 표는 더 오래 남지만, 다른 화면의 「전체」와 맞춘다).
 */
import type { Database } from 'bun:sqlite';
import { getMetadata } from '../metadata';
import { covers, HOUR_MS, hourOf, resolveCalls, USAGE_KEPT_FROM_KEY, type ApiCall } from './api-calls';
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

/** 아직 비우지 않은 호출의 차이 — 옛 값은 −1, 새 값은 +1. */
function pendingCalls(db: Database, keep: (c: ApiCall) => boolean): Array<{ call: ApiCall; sign: 1 | -1 }> {
  const queue = db.query("SELECT session_id, item FROM recount_queue WHERE kind = 'usage'").all() as QueueRow[];
  if (queue.length === 0) return [];
  return resolveCalls(db, queue).flatMap(({ before, after }) => [
    ...(before && keep(before) ? [{ call: before, sign: -1 as const }] : []),
    ...(after && keep(after) ? [{ call: after, sign: 1 as const }] : []),
  ]);
}
const pending = (db: Database, keep: (c: ApiCall) => boolean): UsageRow[] => pendingCalls(db, keep).map(({ call, sign }) => fromCall(call, sign));

const CELL_COLUMNS = ['hour', 'session_id', 'model', 'estimated', 'project_name', 'calls', 'errors', 'tokens_input', 'tokens_output',
  'cache_creation_tokens', 'cache_read_tokens', 'response_ms_sum', 'response_ms_count', 'first_token_ms_sum', 'first_token_ms_count', 'cost_usd'];

/**
 * 시간 합계(usage_by_session_hour)를 FROM 에 쓸 SQL — 원본이 지워진 기간까지 있고, 아직 비우지 않은 기록도 든다.
 * 고친 기록은 옛 값을 빼는 줄로 오므로 늘 더해서 쓰고, 더한 calls 가 0 인 묶음은 버린다. param 을 이 자리에 묶는다.
 * 표와 대기열을 따로 읽으므로 부르는 쪽이 한 트랜잭션 안에서 부른다.
 */
export function usageCells(db: Database): { sql: string; param: string } {
  // 원본이 지워진 시간의 합계는 비우기도 고치지 않는다.
  const keptFrom = Number(getMetadata(db, USAGE_KEPT_FROM_KEY) ?? 0);
  const rows = pendingCalls(db, (c) => hourOf(c.ts) >= keptFrom).map(({ call: c, sign }) => [
    hourOf(c.ts), c.session_id, c.model, c.estimated, null, sign, sign * c.is_error, sign * c.i, sign * c.o, sign * c.cc, sign * c.cr,
    sign * (c.response_ms ?? 0), c.response_ms === null ? 0 : sign, sign * (c.first_token_ms ?? 0), c.first_token_ms === null ? 0 : sign, sign * (c.cost_usd ?? 0),
  ]);
  return {
    sql: `(SELECT ${CELL_COLUMNS.join(', ')} FROM usage_by_session_hour
      UNION ALL SELECT ${CELL_COLUMNS.map((c, i) => `value ->> ${i} AS ${c}`).join(', ')} FROM json_each(?))`,
    param: JSON.stringify(rows),
  };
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
