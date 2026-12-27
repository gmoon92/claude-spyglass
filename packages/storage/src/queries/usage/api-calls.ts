/**
 * 모델 호출 사실 표(api_calls)를 원본에서 정한다 (Migration 094).
 *
 * 규칙 — 호출 하나에 한 행:
 *  1. 응답 번호가 같으면 같은 호출이다. 프록시 기록이 있으면 그 값과 시각을 쓰고, 없으면 훅 행을 쓴다(estimated).
 *     같은 번호의 행끼리 값이 다르면 토큰이 가장 큰 행, 시각은 가장 이른 행이다.
 *  2. 번호 없는 훅 행은 같은 세션의 토큰 네 값으로 묶는다. 그 네 값을 가진 호출이나 번호 있는 훅 행이 있으면 같은 호출로 본다.
 *     훅 행까지 보는 까닭: 번호가 같은 응답도 훅과 프록시의 네 값이 다를 수 있다(약 10%). 표에는 프록시 값이 있어 짝을 놓친다.
 *  3. 프록시 기록에 msg_ 번호가 없으면(오류·끊긴 응답) 훅의 번호와 맞지 않으므로 2 와 같이 네 값으로 견준다.
 *
 * resolveCalls 는 읽기만 한다. 대기열을 비울 때(recountUsage)와, 아직 비우지 못한 표시를 조회가 메울 때 같은 함수를 쓴다.
 * 호출 흐름: server runtime/usage-sync.ts → drainRecountQueue([USAGE_RECOUNT]) / request/token-usage.ts → resolveCalls
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, setMetadata } from '../metadata';
import type { QueueRow, RecountKind } from './recount-queue';

export const HOUR_MS = 3_600_000;
/** 이 시각부터의 원본만 남아 있다 — 그 앞의 합계는 다시 세지 않는다. */
export const USAGE_KEPT_FROM_KEY = 'usage_kept_from';

export interface CallTokens { i: number; o: number; cc: number; cr: number }
interface CallFacts extends CallTokens {
  session_id: string; ts: number; model: string; agent_id: string;
  is_error: number; response_ms: number | null; first_token_ms: number | null; cost_usd: number | null;
}
export interface ApiCall extends CallFacts { call_key: string; estimated: number }
/** 바뀐 호출 — before 는 표에 있는 것, after 는 원본에서 정한 것. */
export interface CallChange { before: ApiCall | null; after: ApiCall | null }

const TOKENS = `COALESCE(tokens_input, 0) AS i, COALESCE(tokens_output, 0) AS o,
  COALESCE(cache_creation_tokens, 0) AS cc, COALESCE(cache_read_tokens, 0) AS cr`;
const SOURCE = `COALESCE(session_id, '') AS session_id, timestamp AS ts, COALESCE(model, '') AS model, ${TOKENS}`;
const HOOK_ROW = `${SOURCE}, COALESCE(agent_id, '') AS agent_id, 0 AS is_error, NULL AS response_ms, NULL AS first_token_ms, NULL AS cost_usd`;
const PROXY_ROW = `${SOURCE}, '' AS agent_id, (COALESCE(status_code, 0) >= 400 OR error_type IS NOT NULL) AS is_error,
  response_time_ms AS response_ms, first_token_ms, cost_usd`;
const CALL = `session_id, call_key, ts, model, tokens_input AS i, tokens_output AS o, cache_creation_tokens AS cc, cache_read_tokens AS cr, agent_id, estimated,
  is_error, response_ms, first_token_ms, cost_usd`;
const HOOK = `event_type IN ('tool', 'assistant_response')`;

export const hourOf = (ts: number): number => Math.floor(ts / HOUR_MS) * HOUR_MS;
const total = (t: CallTokens): number => t.i + t.o + t.cc + t.cr;
const usageKey = (t: CallTokens): string => `u|${t.i}|${t.o}|${t.cc}|${t.cr}`;
const sameTokens = (a: CallTokens, b: CallTokens): boolean => usageKey(a) === usageKey(b);
/** 표에 적힌 것과 같은가 — 열마다 견준다(두 곳에서 온 값이라 열 순서가 다르다). */
const sameCall = (a: ApiCall | null, b: ApiCall | null): boolean =>
  a === b || (a !== null && b !== null && (Object.keys(a) as Array<keyof ApiCall>).every((k) => a[k] === b[k]));
const isMessageId = (key: string): boolean => key.startsWith('msg_');
/** 토큰이 가장 큰 행(같으면 먼저 온 행)의 값에 가장 이른 시각. rows 는 (시각, id) 순이다. */
const merge = (rows: CallFacts[]): CallFacts => ({
  ...rows.reduce((a, b) => (total(b) > total(a) ? b : a)),
  ts: rows[0].ts,
  agent_id: rows.find((r) => r.agent_id)?.agent_id ?? '',
});

/** 표시가 가리키는 호출을 원본에서 다시 정한다. 표와 달라진 것만 돌려준다. */
export function resolveCalls(db: Database, rows: QueueRow[]): CallChange[] {
  const stored = db.query(`SELECT ${CALL} FROM api_calls WHERE session_id = ? AND call_key = ?`);
  const storedSame = db.query(`SELECT ${CALL} FROM api_calls
    WHERE session_id = ? AND tokens_input = ? AND tokens_output = ? AND cache_creation_tokens = ? AND cache_read_tokens = ?`);
  const proxyById = db.query(`SELECT ${PROXY_ROW} FROM proxy_requests WHERE api_request_id = ? ORDER BY timestamp, id`);
  const proxyByRow = db.query(`SELECT ${PROXY_ROW} FROM proxy_requests WHERE id = ? AND COALESCE(api_request_id, '') = ''`);
  const hooksById = db.query(`SELECT ${HOOK_ROW} FROM requests WHERE api_request_id = ? AND ${HOOK} ORDER BY timestamp, id`);
  const hookByRow = db.query(`SELECT ${HOOK_ROW} FROM requests WHERE id = ? AND COALESCE(api_request_id, '') = '' AND ${HOOK}`);
  const hooksByUsage = db.query(`SELECT ${HOOK_ROW} FROM requests INDEXED BY idx_requests_session_usage
    WHERE session_id = ? AND COALESCE(api_request_id, '') = '' AND ${HOOK}
      AND COALESCE(tokens_input, 0) = ? AND COALESCE(tokens_output, 0) = ?
      AND COALESCE(cache_creation_tokens, 0) = ? AND COALESCE(cache_read_tokens, 0) = ? ORDER BY timestamp, id`);

  const numberedHook = db.query(`SELECT 1 FROM requests INDEXED BY idx_requests_session_usage
    WHERE session_id = ? AND COALESCE(api_request_id, '') <> '' AND ${HOOK}
      AND COALESCE(tokens_input, 0) = ? AND COALESCE(tokens_output, 0) = ?
      AND COALESCE(cache_creation_tokens, 0) = ? AND COALESCE(cache_read_tokens, 0) = ? LIMIT 1`);

  const seen = new Map<string, CallChange>();
  const entry = (s: string, key: string): CallChange => {
    const at = JSON.stringify([s, key]);
    let e = seen.get(at);
    if (!e) {
      const before = stored.get(s, key) as ApiCall | null;
      e = { before, after: before };
      seen.set(at, e);
    }
    return e;
  };
  /** 이 세션에서 같은 네 값을 가진 호출(지금까지 정한 것까지 넣어서). */
  const sameUsage = (s: string, t: CallTokens): ApiCall[] => {
    for (const c of storedSame.all(s, t.i, t.o, t.cc, t.cr) as ApiCall[]) entry(s, c.call_key);
    return [...seen.values()].flatMap((e) => (e.after && e.after.session_id === s && sameTokens(e.after, t) ? [e.after] : []));
  };
  const put = (s: string, key: string, row: CallFacts | null, estimated: number): void => {
    const e = entry(s, key);
    const was = e.after;
    e.after = row && { ...row, session_id: s, call_key: key, estimated };
    if (key.startsWith('u|') || key.startsWith('r|')) return;
    // 네 값이 바뀌거나 사라졌으면 그 값에 가려져 있던 번호 없는 행이 드러나고, 새 값은 번호 없는 행을 가린다.
    if (was && total(was) > 0 && !(e.after && sameTokens(was, e.after))) byUsage(s, usageKey(was));
    if (e.after && total(e.after) > 0) {
      for (const c of sameUsage(s, e.after)) {
        if (c.call_key === key || c.estimated === 0) continue;
        if (c.call_key.startsWith('u|') || (estimated === 0 && !isMessageId(key))) entry(s, c.call_key).after = null;
      }
    }
  };
  const byUsage = (s: string, key: string): void => {
    const [i, o, cc, cr] = key.slice(2).split('|').map(Number);
    const covered = sameUsage(s, { i, o, cc, cr }).some((c) => c.call_key !== key) || numberedHook.get(s, i, o, cc, cr) !== null;
    const hooks = covered ? [] : hooksByUsage.all(s, i, o, cc, cr) as CallFacts[];
    put(s, key, hooks.length > 0 ? merge(hooks) : null, 1);
  };
  const byId = (s: string, key: string): void => {
    const proxies = proxyById.all(key) as CallFacts[];
    const hooks = hooksById.all(key) as CallFacts[];
    const sessions = new Set([s, ...proxies.map((r) => r.session_id), ...hooks.map((r) => r.session_id)]);
    let owner: string | null = null;
    let call: CallFacts | null = null;
    if (proxies.length > 0) {
      call = merge(proxies);
      owner = call.session_id || hooks[0]?.session_id || '';
      call.model ||= hooks.find((h) => h.model)?.model ?? '';
      call.agent_id = hooks.find((h) => h.agent_id)?.agent_id ?? '';
    }
    for (const one of sessions) {
      if (call) {
        put(one, key, one === owner ? call : null, 0);
        continue;
      }
      const mine = hooks.filter((h) => h.session_id === one);
      const row = mine.length > 0 ? merge(mine) : null;
      const inProxy = row && total(row) > 0 && sameUsage(one, row).some((c) => c.estimated === 0 && !isMessageId(c.call_key));
      put(one, key, inProxy ? null : row, 1);
    }
  };

  // 번호 있는 것부터 — 번호 없는 행은 그 결과를 보고 정한다.
  const order = (key: string): number => (isMessageId(key) ? 0 : key.startsWith('u|') || key.startsWith('r|') ? 2 : 1);
  for (const { session_id: s, item } of [...rows].sort((a, b) => order(a.item) - order(b.item))) {
    if (item.startsWith('u|')) byUsage(s, item);
    else if (item.startsWith('r|')) {
      const row = hookByRow.get(item.slice(2)) as CallFacts | null;
      put(s, item, row && row.session_id === s && total(row) === 0 ? row : null, 1);
    } else if (item.startsWith('p|')) {
      const row = proxyByRow.get(item.slice(2)) as CallFacts | null;
      put(s, item, row && row.session_id === s ? row : null, 0);
    } else byId(s, item);
  }
  return [...seen.values()].filter((e) => !sameCall(e.before, e.after));
}

/** (정각, 세션) 칸을 호출 표에서 다시 더한다. 원본이 지워진 때의 칸은 그대로 둔다. */
function sumCells(db: Database, cells: Iterable<{ hour: number; session: string }>): void {
  const keptFrom = Number(getMetadata(db, USAGE_KEPT_FROM_KEY) ?? 0);
  const named = db.query('SELECT project_name FROM usage_by_session_hour WHERE hour = ? AND session_id = ? AND project_name IS NOT NULL LIMIT 1');
  const clear = db.query('DELETE FROM usage_by_session_hour WHERE hour = ? AND session_id = ?');
  const sum = db.query(`INSERT INTO usage_by_session_hour
      (hour, session_id, model, estimated, project_name, calls, errors, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens,
       response_ms_sum, response_ms_count, first_token_ms_sum, first_token_ms_count, cost_usd)
    SELECT ?1, session_id, model, estimated, COALESCE((SELECT project_name FROM sessions WHERE id = ?2), ?3), COUNT(*), SUM(is_error),
      SUM(tokens_input), SUM(tokens_output), SUM(cache_creation_tokens), SUM(cache_read_tokens),
      COALESCE(SUM(response_ms), 0), COUNT(response_ms), COALESCE(SUM(first_token_ms), 0), COUNT(first_token_ms), COALESCE(SUM(cost_usd), 0)
    FROM api_calls WHERE session_id = ?2 AND ts >= ?1 AND ts < ?1 + ${HOUR_MS} GROUP BY model, estimated`);
  for (const { hour, session } of cells) {
    if (hour < keptFrom) continue;
    const name = (named.get(hour, session) as { project_name: string } | null)?.project_name ?? null;
    clear.run(hour, session);
    sum.run(hour, session, name);
  }
}

/** 표시가 가리키는 호출을 다시 정해 api_calls 에 적고, 그 호출이 들었던 칸과 든 칸의 합계를 다시 더한다. */
function recountUsage(db: Database, rows: QueueRow[]): QueueRow[] {
  const remove = db.query('DELETE FROM api_calls WHERE session_id = ? AND call_key = ?');
  const write = db.query(`INSERT OR REPLACE INTO api_calls (session_id, call_key, ts, model, tokens_input, tokens_output,
    cache_creation_tokens, cache_read_tokens, agent_id, estimated, is_error, response_ms, first_token_ms, cost_usd)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const cells = new Map<string, { hour: number; session: string }>();
  for (const { before, after } of resolveCalls(db, rows)) {
    if (after) write.run(after.session_id, after.call_key, after.ts, after.model, after.i, after.o, after.cc, after.cr,
      after.agent_id, after.estimated, after.is_error, after.response_ms, after.first_token_ms, after.cost_usd);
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
  const keptFrom = Number(getMetadata(db, USAGE_KEPT_FROM_KEY) ?? 0);
  if (beforeTs > keptFrom) setMetadata(db, USAGE_KEPT_FROM_KEY, String(beforeTs));
  db.run('DELETE FROM api_calls WHERE ts < ?', [beforeTs]);
}

/** 어디까지 채웠나 — 이 시각부터의 호출은 모두 표에 있다(0 = 모두). 그보다 앞은 원본에서 센다. */
export const API_CALLS_COVERED_KEY = 'api_calls_covered_from';
export function covers(db: Database, fromTs: number): boolean {
  const covered = getMetadata(db, API_CALLS_COVERED_KEY);
  return covered !== null && Number(covered) <= fromTs;
}

const HAS_TOKENS = `COALESCE(tokens_input, 0) + COALESCE(tokens_output, 0) + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0) > 0`;
const USAGE_KEY = `'u|' || COALESCE(tokens_input, 0) || '|' || COALESCE(tokens_output, 0) || '|' || COALESCE(cache_creation_tokens, 0) || '|' || COALESCE(cache_read_tokens, 0)`;
const HOOK_KEY = `CASE WHEN COALESCE(api_request_id, '') <> '' THEN api_request_id WHEN ${HAS_TOKENS} THEN ${USAGE_KEY} ELSE 'r|' || id END`;
const PROXY_KEY = `COALESCE(NULLIF(api_request_id, ''), 'p|' || id)`;

/**
 * 채우지 않은 것 중 가장 최신부터 원본 stepRows 행쯤을 센다. 다 채웠으면 true.
 * 트리거와 같은 열쇠를 적고 같은 함수로 비운다 — 채우기에만 있는 규칙은 없다.
 */
export function backfillApiCalls(db: Database, stepRows = 200): boolean {
  if (covers(db, 0)) return true; // 다 채운 뒤에는 쓰기 잠금을 잡지 않는다
  const step = db.transaction(() => {
    const covered = getMetadata(db, API_CALLS_COVERED_KEY);
    const upper = covered === null ? Number.MAX_SAFE_INTEGER : Number(covered);
    const edge = (table: string): number => (db.query(`SELECT timestamp AS t FROM ${table} WHERE timestamp < ? ORDER BY timestamp DESC LIMIT 1 OFFSET ?`)
      .get(upper, stepRows - 1) as { t: number } | null)?.t ?? 0;
    const lower = Math.max(edge('requests'), edge('proxy_requests'));
    db.query(`INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(session_id, ''), ${HOOK_KEY}
      FROM requests WHERE timestamp >= ? AND timestamp < ? AND ${HOOK}`).run(lower, upper);
    db.query(`INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(session_id, ''), ${PROXY_KEY}
      FROM proxy_requests WHERE timestamp >= ? AND timestamp < ?`).run(lower, upper);
    recountUsage(db, db.query("SELECT session_id, item FROM recount_queue WHERE kind = 'usage'").all() as QueueRow[]);
    db.run("DELETE FROM recount_queue WHERE kind = 'usage'");
    if (lower <= 0) replaceUnknownSessions(db);
    setMetadata(db, API_CALLS_COVERED_KEY, String(lower));
    return lower <= 0;
  });
  // 읽고 나서 쓰므로 처음부터 쓰기 잠금을 잡는다.
  return step.immediate();
}

/** 094 가 옛 요약에서 옮겨 온 「세션을 모르는 몫」을, 원본이 있는 기간에서는 다시 센 것으로 바꾼다. */
function replaceUnknownSessions(db: Database): void {
  const { t } = db.query('SELECT MIN(ts) AS t FROM api_calls').get() as { t: number | null };
  if (t === null) return;
  db.run("DELETE FROM usage_by_session_hour WHERE session_id = '' AND hour >= ?", [hourOf(t)]);
  const hours = db.query("SELECT DISTINCT ts / ?1 * ?1 AS hour FROM api_calls WHERE session_id = ''").all(HOUR_MS) as Array<{ hour: number }>;
  sumCells(db, hours.map(({ hour }) => ({ hour, session: '' })));
}
