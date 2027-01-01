/**
 * 기간 안 모델 호출의 합 — api_calls·usage_by_session_hour(Migration 094)에서 읽는다.
 *
 * 꽉 찬 시간은 (세션, 모델) 합계 줄로, 정각이 아닌 앞뒤 조각은 호출 하나씩 준다. 아직 비우지 않은 대기열의 호출은 원본에서 정해
 * 옛 값을 빼는 줄(calls = −1)과 새 값을 더하는 줄로 준다 — 방금 저장한 기록이 바로 보인다. 그래서 부르는 쪽은 더하기만 하고,
 * 더한 calls 가 0 인 묶음은 없는 것으로 본다.
 * 원본이 남아 있는 첫 호출보다 앞은 세지 않는다. 홈 「모델별 사용량」·「비싼 세션」·14일 추이와 「평소」(keptSums), 세션의 「사용량」(sessionUsageRows)만
 * 정리 뒤에도 남는 합계까지 센다.
 * 표를 아직 채우지 않은 기간은 원본에서 센다(source-calls.ts) — 업데이트한 뒤 몇 분 동안만이다.
 */
import type { Database } from 'bun:sqlite';
import { getMetadata } from '../metadata';
import { covers, HOOK_ITEM, HOUR_MS, hourOf, resolveCalls, summedFrom, USAGE_KEPT_FROM_KEY, type ApiCall } from './api-calls';
import type { QueueRow } from './recount-queue';
import { sourceCalls, sourceSessionCalls } from './source-calls';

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

const CALL_TOKENS = 'tokens_input AS i, tokens_output AS o, cache_creation_tokens AS cc, cache_read_tokens AS cr';
const TOKENS = `${CALL_TOKENS}, estimated`;
const FACTS = `SELECT session_id, ts, model, 1 AS calls, ${TOKENS} FROM api_calls`;
const HOURS = `SELECT session_id, hour AS ts, model, calls, ${TOKENS} FROM usage_by_session_hour`;

const toUsage = (r: Row): UsageRow => ({
  sessionId: r.session_id || null, timestamp: r.ts, model: r.model || null, calls: r.calls,
  input: r.i, output: r.o, cacheCreation: r.cc, cacheRead: r.cr, estimated: r.estimated === 1,
});

/** 아직 비우지 않은 호출의 차이 — 옛 값은 −1, 새 값은 +1. */
function pendingCalls(db: Database, keep: (c: ApiCall) => boolean): Array<{ call: ApiCall; sign: 1 | -1 }> {
  const queue = db.query("SELECT session_id, item FROM recount_queue WHERE kind = 'usage'").all() as QueueRow[];
  if (queue.length === 0) return [];
  return resolveCalls(db, queue).flatMap(({ before, after }) => [
    ...(before && keep(before) ? [{ call: before, sign: -1 as const }] : []),
    ...(after && keep(after) ? [{ call: after, sign: 1 as const }] : []),
  ]);
}
const pending = (db: Database, keep: (c: ApiCall) => boolean): UsageRow[] => pendingCalls(db, keep).map(({ call: c, sign }) =>
  toUsage({ session_id: c.session_id, ts: c.ts, model: c.model, calls: sign, i: sign * c.i, o: sign * c.o, cc: sign * c.cc, cr: sign * c.cr, estimated: c.estimated }));

/** 원본이 남아 있는 첫 호출의 시각. */
const oldestCall = (db: Database): number => (db.query('SELECT MIN(ts) AS t FROM api_calls').get() as { t: number | null }).t ?? 0;

/** 정리로 원본이 지워진 경계. 이보다 앞서 시작한 시간은 합계만 남아 분 단위로 나눌 수 없다. 정리한 적이 없으면 0. */
export const rawKeptFrom = (db: Database): number => Number(getMetadata(db, USAGE_KEPT_FROM_KEY) ?? 0);

/** [fromTs, toTs] 의 호출(생략 = 원본이 남아 있는 기간 전체, keptSums 면 원본이 지워진 기간의 합계까지). */
export function usageRows(db: Database, fromTs?: number, toTs?: number, keptSums = false): UsageRow[] {
  const read = db.transaction((): UsageRow[] | null => {
    if (!covers(db, fromTs ?? 0)) return null;
    const from = Math.max(fromTs ?? 0, keptSums ? 0 : oldestCall(db));
    // 원본이 지워진 시간의 합계는 비우기가 고치지 않는다 — 합계까지 셀 때는 뒤늦게 온 그 시간의 기록을 빼야 비우기 전후가 같다.
    const keptFrom = keptSums ? Number(getMetadata(db, USAGE_KEPT_FROM_KEY) ?? 0) : 0;
    const end = (toTs ?? Number.MAX_SAFE_INTEGER - 1) + 1; // 끝은 포함한다
    const first = Math.ceil(from / HOUR_MS) * HOUR_MS;
    const last = Math.floor(end / HOUR_MS) * HOUR_MS;
    const facts = db.query(`${FACTS} WHERE ts >= ? AND ts < ?`);
    const rows = first < last
      ? [...facts.all(from, first), ...db.query(`${HOURS} WHERE hour >= ? AND hour < ?`).all(first, last), ...facts.all(last, end)]
      : facts.all(from, end);
    return [...(rows as Row[]).map(toUsage), ...pending(db, (c) => c.ts >= (fromTs ?? 0) && c.ts < end && hourOf(c.ts) >= keptFrom)];
  });
  return read() ?? sourceCalls(db, fromTs, toTs);
}

/** usageRows 와 합이 같지만 시간으로 묶지 않은 호출 하나씩 — 언제 불렀는지로 나눌 때 쓴다. */
export function callRows(db: Database, fromTs = 0, toTs = Number.MAX_SAFE_INTEGER): UsageRow[] {
  const read = db.transaction((): UsageRow[] | null => (covers(db, fromTs)
    ? [...(db.query(`${FACTS} WHERE ts >= ? AND ts <= ?`).all(fromTs, toTs) as Row[]).map(toUsage), ...pending(db, (c) => c.ts >= fromTs && c.ts <= toTs)]
    : null));
  return read() ?? sourceCalls(db, fromTs, toTs);
}

/** 이 세션들의 호출 — 원본이 지워진 기간의 합계까지. 기간 없는 usageRows(keptSums)에서 이 세션들만 고른 것과 합이 같다. */
export function sessionUsageRows(db: Database, sessionIds: string[]): UsageRow[] {
  const read = db.transaction((): UsageRow[] | null => {
    if (!covers(db, 0)) return null;
    const wanted = new Set(sessionIds);
    const rows = db.query(`${HOURS} WHERE session_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(sessionIds)) as Row[];
    const keptFrom = Number(getMetadata(db, USAGE_KEPT_FROM_KEY) ?? 0);
    return [...rows.map(toUsage), ...pending(db, (c) => wanted.has(c.session_id) && hourOf(c.ts) >= keptFrom)];
  });
  return read() ?? sourceSessionCalls(db, sessionIds);
}

/** 서브에이전트가 부른 호출 하나. */
export type AgentCall = Pick<ApiCall, 'agent_id' | 'model' | 'estimated' | 'i' | 'o' | 'cc' | 'cr'>;

/** [fromTs, toTs] 에 서브에이전트가 부른 호출. 표를 아직 채우지 않은 기간은 서브에이전트의 훅 행이 가리키는 호출만 원본에서 정한다. */
export function agentCalls(db: Database, { fromTs = 0, toTs = Number.MAX_SAFE_INTEGER, sessionId }: CellRange = {}): AgentCall[] {
  const read = db.transaction((): AgentCall[] => {
    const keep = (c: ApiCall): boolean => c.agent_id !== '' && c.ts >= fromTs && c.ts <= toTs && (!sessionId || c.session_id === sessionId);
    const inSession = sessionId ? 'AND session_id = ?3' : '';
    const params = sessionId ? [fromTs, toTs, sessionId] : [fromTs, toTs];
    const marked = db.query("SELECT session_id, item FROM recount_queue WHERE kind = 'usage'").all() as QueueRow[];
    if (!covers(db, fromTs)) {
      marked.push(...db.query(`SELECT DISTINCT session_id, ${HOOK_ITEM} AS item FROM requests
        WHERE agent_id IS NOT NULL AND timestamp >= ?1 AND timestamp <= ?2 ${inSession} AND event_type IN ('tool', 'assistant_response')`).all(...params) as QueueRow[]);
    }
    const calls = new Map((db.query(`SELECT session_id, call_key, ts, model, agent_id, estimated, ${CALL_TOKENS}
      FROM api_calls ${sessionId ? '' : 'INDEXED BY idx_api_calls_agent'} WHERE agent_id <> '' AND ts >= ?1 AND ts <= ?2 ${inSession}`).all(...params) as ApiCall[]).map((c) => [`${c.session_id} ${c.call_key}`, c]));
    for (const { before, after } of resolveCalls(db, marked)) {
      const c = (after ?? before)!;
      calls.delete(`${c.session_id} ${c.call_key}`);
      if (after && keep(after)) calls.set(`${c.session_id} ${c.call_key}`, after);
    }
    return [...calls.values()];
  });
  return read();
}

const CELL_COLUMNS = ['hour', 'session_id', 'model', 'estimated', 'project_name', 'calls', 'errors', 'streams', 'tokens_input', 'tokens_output',
  'cache_creation_tokens', 'cache_read_tokens', 'response_ms_sum', 'response_ms_count', 'first_token_ms_sum', 'first_token_ms_count', 'cost_usd'];

/** 읽을 칸을 좁힌다 — 아직 채우지 않은 기간을 원본에서 셀 때만 쓴다. 거르기는 부르는 쪽의 WHERE 몫이다. */
export interface CellRange { fromTs?: number; toTs?: number; sessionId?: string | null }

/**
 * 시간 합계(usage_by_session_hour)를 FROM 에 쓸 SQL — 원본이 지워진 기간까지 있고, 아직 비우지 않은 기록도 든다.
 * 고친 기록은 옛 값을 빼는 줄로 오므로 늘 더해서 쓰고, 더한 calls 가 0 인 묶음은 버린다. param 을 이 자리에 묶는다.
 * 표와 대기열을 따로 읽으므로 부르는 쪽이 한 트랜잭션 안에서 부른다.
 */
export function usageCells(db: Database, range: CellRange = {}): { sql: string; param: string } {
  const summed = summedFrom(db);
  // 원본이 지워진 시간의 합계는 비우기도 고치지 않는다.
  const keptFrom = Math.max(summed, Number(getMetadata(db, USAGE_KEPT_FROM_KEY) ?? 0));
  const rows = pendingCalls(db, (c) => hourOf(c.ts) >= keptFrom).map(({ call: c, sign }) => [
    hourOf(c.ts), c.session_id, c.model, c.estimated, null, sign, sign * c.is_error, sign * c.is_stream, sign * c.i, sign * c.o, sign * c.cc, sign * c.cr,
    sign * (c.response_ms ?? 0), c.response_ms === null ? 0 : sign, sign * (c.first_token_ms ?? 0), c.first_token_ms === null ? 0 : sign, sign * (c.cost_usd ?? 0),
  ]);
  if (summed > 0) rows.push(...unsummedHooks(db, summed, range));
  return {
    sql: `(SELECT ${CELL_COLUMNS.join(', ')} FROM usage_by_session_hour
      UNION ALL SELECT ${CELL_COLUMNS.map((c, i) => `value ->> ${i} AS ${c}`).join(', ')} FROM json_each(?))`,
    param: JSON.stringify(rows),
  };
}

/** 아직 채우지 않은 시간의 칸에는 옛 요약에서 옮긴 프록시 몫만 있다 — 훅으로 세는 몫을 원본에서 더한다. */
function unsummedHooks(db: Database, summed: number, { fromTs, toTs, sessionId }: CellRange): Array<Array<number | string | null>> {
  const from = fromTs === undefined ? undefined : hourOf(fromTs);
  const to = Math.min(summed, toTs === undefined ? summed : hourOf(toTs) + HOUR_MS) - 1;
  if (from !== undefined && from > to) return [];
  const calls = sessionId ? sourceSessionCalls(db, [sessionId]) : sourceCalls(db, from, to);
  return calls.filter((c) => c.estimated && c.timestamp >= (from ?? 0) && c.timestamp <= to).map((c) => [
    hourOf(c.timestamp), c.sessionId ?? '', c.model ?? '', 1, null, 1, 0, 0, c.input, c.output, c.cacheCreation, c.cacheRead, 0, 0, 0, 0, 0,
  ]);
}
