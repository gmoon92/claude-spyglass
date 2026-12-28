/**
 * 모델 호출 사실 표(api_calls)를 원본에서 정한다 (Migration 094).
 *
 * 규칙(5.3.3 의 대시보드 합계, source-calls.ts 와 같다) — 호출 하나에 한 행:
 *  1. 프록시 행은 하나가 호출 하나다. 응답 번호가 프록시에 없는 훅 행은 번호로 묶어 호출 하나로 센다(estimated).
 *     같은 번호의 훅 행끼리 값이 다르면 토큰이 가장 큰 행, 시각은 가장 이른 행이다. 모델은 Skill·Agent 가 아닌 행의 것을 먼저 쓴다 —
 *     그 두 도구의 행에는 불러낸 쪽(자식)의 모델이 적혀 있다.
 *  2. 번호 없는 훅 행은 같은 세션의 토큰 네 값으로 묶는다. 그 네 값의 번호 있는 훅 행이나 프록시 행이 있으면 같은 호출로 본다.
 *  3. 토큰이 모두 0 인 훅 행은 모델 호출이 아니다. 프록시 행은 0 이어도 호출이다(오류 응답).
 *
 * resolveCalls 는 읽기만 하고 원본만 본다 — 어떤 순서로 몇 번을 세도 답이 같다. 대기열을 비울 때(recountUsage)와, 아직 비우지 못한
 * 표시를 조회가 메울 때(usage-rows.ts) 같은 함수를 쓴다.
 * 호출 흐름: server runtime/usage-sync.ts → drainRecountQueue([USAGE_RECOUNT])·backfillApiCalls
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, setMetadata } from '../metadata';
import type { QueueRow, RecountKind } from './recount-queue';

export const HOUR_MS = 3_600_000;
/** 이 시각부터의 원본만 남아 있다 — 그 앞의 합계는 다시 세지 않는다. */
export const USAGE_KEPT_FROM_KEY = 'usage_kept_from';
/** 어디까지 채웠나 — 이 시각부터의 호출은 모두 표에 있다(0 = 모두). 그보다 앞은 원본에서 센다. */
export const API_CALLS_COVERED_KEY = 'api_calls_covered_from';

interface CallTokens { i: number; o: number; cc: number; cr: number }
interface CallFacts extends CallTokens {
  session_id: string; ts: number; model: string; agent_id: string;
  is_error: number; is_stream: number; response_ms: number | null; first_token_ms: number | null; cost_usd: number | null;
}
interface HookFacts extends CallFacts { child: number }
export interface ApiCall extends CallFacts { call_key: string; estimated: number }
/** 바뀐 호출 — before 는 표에 있는 것, after 는 원본에서 정한 것. */
export interface CallChange { before: ApiCall | null; after: ApiCall | null }

const TOKENS = `COALESCE(tokens_input, 0) AS i, COALESCE(tokens_output, 0) AS o,
  COALESCE(cache_creation_tokens, 0) AS cc, COALESCE(cache_read_tokens, 0) AS cr`;
const SOURCE = `COALESCE(session_id, '') AS session_id, timestamp AS ts, COALESCE(model, '') AS model, ${TOKENS}`;
const HOOK_ROW = `${SOURCE}, COALESCE(agent_id, '') AS agent_id, COALESCE(tool_name, '') IN ('Skill', 'Agent') AS child, 0 AS is_error, 0 AS is_stream, NULL AS response_ms, NULL AS first_token_ms, NULL AS cost_usd`;
const PROXY_ROW = `${SOURCE}, '' AS agent_id, (COALESCE(status_code, 0) >= 400 OR error_type IS NOT NULL) AS is_error, COALESCE(is_stream, 0) = 1 AS is_stream,
  response_time_ms AS response_ms, first_token_ms, cost_usd`;
const CALL = `session_id, call_key, ts, model, tokens_input AS i, tokens_output AS o, cache_creation_tokens AS cc, cache_read_tokens AS cr, agent_id, estimated,
  is_error, is_stream, response_ms, first_token_ms, cost_usd`;
const HOOK = `event_type IN ('tool', 'assistant_response')`;
const NO_ID = `COALESCE(api_request_id, '') = ''`;
const HAS_TOKENS = 'COALESCE(tokens_input, 0) + COALESCE(tokens_output, 0) + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0) > 0';
/** 네 값 열쇠 — 트리거(094)가 적는 것, 아래 usageKey 와 같은 모양. */
const USAGE_KEY = `'u|' || COALESCE(tokens_input, 0) || '|' || COALESCE(tokens_output, 0) || '|' || COALESCE(cache_creation_tokens, 0) || '|' || COALESCE(cache_read_tokens, 0)`;

export const hourOf = (ts: number): number => Math.floor(ts / HOUR_MS) * HOUR_MS;
const hourCeil = (ts: number): number => Math.ceil(ts / HOUR_MS) * HOUR_MS;
/** 네 값이 모두 0 인 열쇠 — 모델 호출이 아니다. */
const NO_TOKENS = 'u|0|0|0|0';
const total = (t: CallTokens): number => t.i + t.o + t.cc + t.cr;
const usageKey = (t: CallTokens): string => `u|${t.i}|${t.o}|${t.cc}|${t.cr}`;
/** 표에 적힌 것과 같은가 — 열마다 견준다(두 곳에서 온 값이라 열 순서가 다르다). */
const sameCall = (a: ApiCall | null, b: ApiCall | null): boolean =>
  a === b || (a !== null && b !== null && (Object.keys(a) as Array<keyof ApiCall>).every((k) => a[k] === b[k]));
/** 토큰이 가장 큰 행(같으면 먼저 온 행)의 값에 가장 이른 시각. rows 는 (시각, id) 순이다. */
const merge = (rows: HookFacts[]): CallFacts => ({
  ...rows.reduce((a, b) => (total(b) > total(a) ? b : a)),
  ts: rows[0].ts,
  model: (rows.find((r) => r.model && !r.child) ?? rows.find((r) => r.model))?.model ?? '',
  agent_id: rows.find((r) => r.agent_id)?.agent_id ?? '',
});

/** 표시가 가리키는 호출을 원본에서 다시 정한다. 표와 달라진 것만 돌려준다. */
export function resolveCalls(db: Database, rows: QueueRow[]): CallChange[] {
  const stored = db.query(`SELECT ${CALL} FROM api_calls WHERE session_id = ? AND call_key = ?`);
  const proxyById = db.query(`SELECT 'p|' || id AS call_key, ${PROXY_ROW} FROM proxy_requests WHERE api_request_id = ? ORDER BY timestamp, id`);
  const proxyByRow = db.query(`SELECT COALESCE(api_request_id, '') AS number, ${PROXY_ROW} FROM proxy_requests WHERE id = ?`);
  const hooksById = db.query(`SELECT ${HOOK_ROW} FROM requests WHERE api_request_id = ? AND ${HOOK} ORDER BY timestamp, id`);

  const changes = new Map<string, CallChange>();
  /** 세션마다 다시 볼 네 값 — 번호 있는 행이 들고 나면 그 값의 번호 없는 행이 가려지거나 드러난다. */
  const usages = new Map<string, Set<string>>();
  const touch = (session: string, t: CallTokens | null): void => {
    if (!t || total(t) === 0) return;
    if (!usages.has(session)) usages.set(session, new Set());
    usages.get(session)!.add(usageKey(t));
  };
  const put = (session: string, key: string, row: CallFacts | null, estimated: number): void => {
    const before = stored.get(session, key) as ApiCall | null;
    if (!key.startsWith('u|')) touch(session, before);
    changes.set(JSON.stringify([session, key]), { before, after: row && { ...row, session_id: session, call_key: key, estimated } });
  };

  const ids = new Map<string, Set<string>>();
  const mark = (id: string, session: string): void => {
    if (!ids.has(id)) ids.set(id, new Set());
    ids.get(id)!.add(session);
  };
  for (const { session_id: session, item } of rows) {
    if (item === NO_TOKENS) continue;
    if (item.startsWith('u|')) {
      if (!usages.has(session)) usages.set(session, new Set());
      usages.get(session)!.add(item);
    } else if (item.startsWith('p|')) {
      const found = proxyByRow.get(item.slice(2)) as (CallFacts & { number: string }) | null;
      if (found?.session_id !== session) put(session, item, null, 0);
      if (!found) continue;
      const { number, ...row } = found;
      if (number) mark(number, row.session_id);
      else {
        put(row.session_id, item, row, 0);
        touch(row.session_id, row);
      }
    } else mark(item, session);
  }
  for (const [id, marked] of ids) {
    const proxies = proxyById.all(id) as Array<CallFacts & { call_key: string }>;
    const hooks = hooksById.all(id) as HookFacts[];
    for (const r of [...proxies, ...hooks]) touch(r.session_id, r);
    const agent = hooks.find((h) => h.agent_id)?.agent_id ?? '';
    for (const p of proxies) put(p.session_id, p.call_key, { ...p, agent_id: agent }, 0);
    for (const session of new Set([...marked, ...hooks.map((r) => r.session_id)])) {
      const mine = proxies.length > 0 ? [] : hooks.filter((h) => h.session_id === session);
      put(session, id, mine.some((h) => total(h) > 0) ? merge(mine) : null, 1);
    }
  }
  for (const [session, keys] of usages) resolveUnnumbered(db, session, [...keys], put);
  return [...changes.values()].filter((e) => !sameCall(e.before, e.after));
}

/** 번호 없는 훅 행을 네 값으로 묶는다. 세션의 색인을 값마다 훑지 않게 한 번에 읽는다. */
function resolveUnnumbered(db: Database, session: string, keys: string[],
  put: (session: string, key: string, row: CallFacts | null, estimated: number) => void): void {
  const wanted = JSON.stringify(keys);
  const hooks = db.query(`SELECT ${HOOK_ROW} FROM requests INDEXED BY idx_requests_session_usage
    WHERE session_id = ? AND ${HOOK} AND ${NO_ID} AND ${USAGE_KEY} IN (SELECT value FROM json_each(?)) ORDER BY timestamp, id`).all(session, wanted) as HookFacts[];
  const covered = new Set(hooks.length === 0 ? [] : (db.query(`
    SELECT ${USAGE_KEY} AS k FROM requests INDEXED BY idx_requests_session_usage
     WHERE session_id = ?1 AND ${HOOK} AND NOT ${NO_ID} AND ${USAGE_KEY} IN (SELECT value FROM json_each(?2))
    UNION SELECT ${USAGE_KEY} FROM proxy_requests INDEXED BY idx_proxy_requests_session_usage
     WHERE session_id = ?1 AND ${USAGE_KEY} IN (SELECT value FROM json_each(?2))`).all(session, wanted) as Array<{ k: string }>).map((r) => r.k));
  const groups = new Map<string, HookFacts[]>();
  for (const h of hooks) {
    const key = usageKey(h);
    if (!covered.has(key)) groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  for (const key of keys) {
    const group = groups.get(key);
    put(session, key, group ? merge(group) : null, 1);
  }
}

const SUM_COLUMNS = `COUNT(*), SUM(is_error), SUM(is_stream), SUM(tokens_input), SUM(tokens_output), SUM(cache_creation_tokens), SUM(cache_read_tokens),
  COALESCE(SUM(response_ms), 0), COUNT(response_ms), COALESCE(SUM(first_token_ms), 0), COUNT(first_token_ms), COALESCE(SUM(cost_usd), 0)`;
const INSERT_SUMS = `INSERT OR REPLACE INTO usage_by_session_hour
  (hour, session_id, model, estimated, project_name, calls, errors, streams, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens,
   response_ms_sum, response_ms_count, first_token_ms_sum, first_token_ms_count, cost_usd)`;

const coveredFrom = (db: Database): number => Number(getMetadata(db, API_CALLS_COVERED_KEY) ?? Number.MAX_SAFE_INTEGER);
/** 이 정각부터의 시간 칸은 모두 센 것이다. 그 앞은 옛 요약(프록시 기록만)이거나 아직 비어 있다. */
export const summedFrom = (db: Database): number => hourCeil(coveredFrom(db));
/** 이 시각부터의 호출이 모두 표에 있는가. */
export const covers = (db: Database, fromTs: number): boolean => coveredFrom(db) <= fromTs;
const keptFrom = (db: Database): number => Number(getMetadata(db, USAGE_KEPT_FROM_KEY) ?? 0);

/**
 * 프록시 원본이 지워진 시간인가 — 적어 둔 프록시 호출이 호출 표에 있는 것보다 많다. 그 몫은 다시 셀 수 없으니 두고 훅 몫만 다시 더한다.
 * 가장 이른 원본의 앞만 볼 수는 없다 — 옛 시각의 행이 뒤늦게 들어오면 지워진 날들이 그 뒤에 놓인다.
 */
const PROXIES_GONE = `(SELECT COALESCE(SUM(u.calls), 0) FROM usage_by_session_hour u WHERE u.hour = ?1 AND u.estimated = 0 AND (?2 IS NULL OR u.session_id = ?2))
  > (SELECT COUNT(*) FROM api_calls c WHERE c.ts >= ?1 AND c.ts < ?1 + ${HOUR_MS} AND c.estimated = 0 AND (?2 IS NULL OR c.session_id = ?2))`;
/** 하루 안의 프록시 행은 지워지거나 다른 세션으로 옮겨질 수 있다. 그 뒤로 주는 것은 정리뿐이다. */
const DAY_MS = 24 * HOUR_MS;

/** (정각, 세션) 칸을 호출 표에서 다시 더한다. 원본이 지워진 때와 아직 다 채우지 않은 때의 칸은 두고 간다. */
function sumCells(db: Database, cells: Iterable<{ hour: number; session: string }>): void {
  const from = Math.max(keptFrom(db), summedFrom(db));
  const named = db.query('SELECT project_name FROM usage_by_session_hour WHERE hour = ? AND session_id = ? AND project_name IS NOT NULL LIMIT 1');
  const gone = db.query(`SELECT ${PROXIES_GONE} AS gone`);
  const clear = db.query('DELETE FROM usage_by_session_hour WHERE hour = ? AND session_id = ? AND estimated >= ?');
  const sum = db.query(`${INSERT_SUMS}
    SELECT ?1, session_id, model, estimated, COALESCE((SELECT project_name FROM sessions WHERE id = ?2), ?3), ${SUM_COLUMNS}
    FROM api_calls INDEXED BY idx_api_calls_time WHERE session_id = ?2 AND ts >= ?1 AND ts < ?1 + ${HOUR_MS} AND estimated >= ?4 GROUP BY model, estimated`);
  for (const { hour, session } of cells) {
    if (hour < from) continue;
    const name = (named.get(hour, session) as { project_name: string } | null)?.project_name ?? null;
    /** 1 = 훅 몫만 다시 더한다. */
    const least = hour < Date.now() - DAY_MS && (gone.get(hour, session) as { gone: number }).gone ? 1 : 0;
    clear.run(hour, session, least);
    sum.run(hour, session, name, least);
  }
}

/** 표시가 가리키는 호출을 다시 정해 api_calls 에 적고, 그 호출이 들었던 칸과 든 칸의 합계를 다시 더한다. */
function recountUsage(db: Database, rows: QueueRow[]): QueueRow[] {
  const remove = db.query('DELETE FROM api_calls WHERE session_id = ? AND call_key = ?');
  const write = db.query(`INSERT OR REPLACE INTO api_calls (session_id, call_key, ts, model, tokens_input, tokens_output,
    cache_creation_tokens, cache_read_tokens, agent_id, estimated, is_error, is_stream, response_ms, first_token_ms, cost_usd)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const cells = new Map<string, { hour: number; session: string }>();
  for (const { before, after } of resolveCalls(db, rows)) {
    if (after) write.run(after.session_id, after.call_key, after.ts, after.model, after.i, after.o, after.cc, after.cr,
      after.agent_id, after.estimated, after.is_error, after.is_stream, after.response_ms, after.first_token_ms, after.cost_usd);
    else remove.run(before!.session_id, before!.call_key);
    for (const c of [before, after]) {
      if (c) cells.set(`${hourOf(c.ts)}|${c.session_id}`, { hour: hourOf(c.ts), session: c.session_id });
    }
  }
  sumCells(db, cells.values());
  return rows;
}

export const USAGE_RECOUNT: RecountKind = { kind: 'usage', recount: recountUsage };

/**
 * 원본을 지우기 직전에 부른다 — 이 시각 전의 호출을 표에서 지우고, 그 시간들의 합계는 더 고치지 않게 한다.
 * 경계가 앞으로 돌아가지는 않는다(보존 기간을 늘려도 지운 원본은 없다).
 */
export function forgetCallsBefore(db: Database, beforeTs: number): void {
  if (beforeTs > keptFrom(db)) setMetadata(db, USAGE_KEPT_FROM_KEY, String(beforeTs));
  db.run('DELETE FROM api_calls WHERE ts < ?', [beforeTs]);
}

/**
 * 남은 원본보다 앞선 합계를 굳힌다 — 서버가 켜질 때, 조회와 비우기보다 먼저 부른다.
 * 5.3.x 로 되돌린 동안의 정리는 경계(USAGE_KEPT_FROM_KEY)를 모르고 원본을 지운다. 그대로 비우면 지운 날의 합계가 0 이 된다.
 */
export function keepTrimmedSums(db: Database): void {
  const { call, last, source } = db.query(`SELECT (SELECT MIN(ts) FROM api_calls) AS call, (SELECT MAX(ts) FROM api_calls) AS last,
    (SELECT MIN(t) FROM (SELECT MIN(timestamp) AS t FROM requests UNION ALL SELECT MIN(timestamp) FROM proxy_requests)) AS source`)
    .get() as { call: number | null; last: number; source: number | null };
  if (call === null) return;
  const from = source ?? last + 1;
  if (call < from) db.transaction(() => forgetCallsBefore(db, from)).immediate();
}

/** 훅 행이 가리키는 호출의 열쇠. */
export const HOOK_ITEM = `COALESCE(NULLIF(api_request_id, ''), ${USAGE_KEY})`;
const PROXY_ITEM = `COALESCE(NULLIF(api_request_id, ''), 'p|' || id)`;
/** 첫 걸음이 채우는 가장 짧은 기간 — 지금 시간의 칸은 새 기록이 계속 들어와 옛 요약으로 대신할 수 없다. */
const FIRST_STEP_MS = 30 * 60_000;

/**
 * 채우지 않은 것 중 가장 최신부터 원본 stepRows 행쯤을 센다. 다 채웠으면 true.
 * 트리거와 같은 열쇠를 같은 함수로 센다 — 채우기에만 있는 규칙은 없다.
 */
export function backfillApiCalls(db: Database, stepRows = 200): boolean {
  if (covers(db, 0)) return true; // 다 채운 뒤에는 쓰기 잠금을 잡지 않는다
  const step = db.transaction(() => {
    const upper = coveredFrom(db);
    const edge = (table: string): number => (db.query(`SELECT timestamp AS t FROM ${table} WHERE timestamp < ? ORDER BY timestamp DESC LIMIT 1 OFFSET ?`)
      .get(upper, stepRows - 1) as { t: number } | null)?.t ?? 0;
    let lower = Math.max(edge('requests'), edge('proxy_requests'));
    if (upper === Number.MAX_SAFE_INTEGER) lower = Math.min(lower, hourOf(Date.now() - FIRST_STEP_MS));
    recountUsage(db, db.query(`
      SELECT COALESCE(session_id, '') AS session_id, ${HOOK_ITEM} AS item FROM requests
       WHERE timestamp >= ?1 AND timestamp < ?2 AND ${HOOK} AND (NOT ${NO_ID} OR ${HAS_TOKENS})
      UNION SELECT COALESCE(session_id, ''), ${PROXY_ITEM} FROM proxy_requests WHERE timestamp >= ?1 AND timestamp < ?2`).all(lower, upper) as QueueRow[]);
    setMetadata(db, API_CALLS_COVERED_KEY, String(lower));
    sumHours(db, hourCeil(lower), hourCeil(upper));
    return lower <= 0;
  });
  // 읽고 나서 쓰므로 처음부터 쓰기 잠금을 잡는다.
  return step.immediate();
}

/** 방금 다 채운 시간 [from, to) 의 칸을 모두 새로 더한다 — 094 가 옛 요약에서 옮겨 온 칸을 바꾼다. */
function sumHours(db: Database, from: number, to: number): void {
  const oldest = (db.query('SELECT MIN(ts) AS t FROM api_calls').get() as { t: number | null }).t;
  if (oldest === null) return;
  // 원본보다 오래된 칸은 옮겨 온 그대로 둔다.
  const start = Math.max(from, hourOf(oldest), hourOf(keptFrom(db)));
  if (start >= to) return;
  const isGone = db.query(`SELECT ${PROXIES_GONE} AS gone`);
  const gone = (db.query('SELECT DISTINCT hour FROM usage_by_session_hour WHERE hour >= ? AND hour < ?').all(start, to) as Array<{ hour: number }>)
    .map((r) => r.hour).filter((hour) => (isGone.get(hour, null) as { gone: number }).gone);
  const keep = JSON.stringify(gone);
  db.run('DELETE FROM usage_by_session_hour WHERE hour >= ? AND hour < ? AND NOT (estimated = 0 AND hour IN (SELECT value FROM json_each(?)))', [start, to, keep]);
  db.query(`${INSERT_SUMS}
    SELECT ts / ${HOUR_MS} * ${HOUR_MS} AS h, session_id, model, estimated, (SELECT project_name FROM sessions WHERE id = api_calls.session_id), ${SUM_COLUMNS}
    FROM api_calls WHERE ts >= ? AND ts < ? AND NOT (estimated = 0 AND ts / ${HOUR_MS} * ${HOUR_MS} IN (SELECT value FROM json_each(?)))
    GROUP BY h, session_id, model, estimated`).run(start, to, keep);
}
