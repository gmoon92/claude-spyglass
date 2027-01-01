/**
 * 도구 실행의 시간 합계(tool_runs_by_hour, Migration 096) — 세고, 읽는다.
 *
 * 책임:
 *  - TOOL_HOURS_RECOUNT: 표시된 시간을 tool_calls 에서 통째로 다시 센다. 지금 시간은 끝날 때까지 세지 않는다.
 *  - readToolSums: 물은 기간의 합. 다 센 시간은 합계에서, 기간의 앞뒤 조각과 아직 세지 않은 시간은 tool_calls 에서 더한다.
 *  - readFailureCounts: 같은 방법으로 도구별 실패 수. 원본은 claude_events 다(tool-failure.ts).
 *
 * 두 길이 같은 함수(scan)로 세므로 값이 같다. 같은 응답의 토큰은 한 번만 더해야 하는데 응답의 도구 행이 몇 시간에 걸칠 수 있다.
 * 시간마다 따로 더하고, 앞 시간에서 이어진 응답은 직전 행의 시각을 적어 두었다가(carried) 그 행이 기간 안이면 뺀다.
 *
 * 원본이 지워진 시간의 합계는 굳은 값이다. 정리가 지우기 직전에 settleToolHours 로 밀린 시간을 마저 세고, 그 뒤로는 다시 세지 않는다.
 * 기간의 시작이 없으면 원본이 남은 기간만 센다 — 다른 화면의 「전체」와 맞춘다. 굳은 시간은 시작을 준 조회만 읽는다.
 * 호출 흐름: server runtime/usage-worker.ts → drainRecountQueue(RECOUNT_KINDS) / session/retention.ts → settleToolHours /
 *   aggregate-tool.ts → readToolSums·readFailureCounts / aggregate-strip.ts → readFailureCounts / picture-talk.ts → readTalkTools
 */

import type { Database } from 'bun:sqlite';
import { iterateRows } from '../../runtime/iterate-rows';
import { getMetadata, setMetadata } from '../metadata';
import { projectNameIn } from '../project-alias';
import { scopeSql, type ProjectScope } from '../project-scope';
import type { QueueRow, RecountKind } from '../usage/recount-queue';
import { CALL_TOKENS_COLUMN, RESPONSE_KEY_EXPR } from './response-key';
import { toolCallSource } from './tool-calls';
import { getToolFailures } from './tool-failure';

const KIND = 'tools';
/** 이 시각 앞의 원본은 정리가 지웠다 — 그 앞의 합계는 다시 세지 않는다. */
const KEPT_FROM_KEY = 'tool_hours_kept_from';
const HOUR_MS = 3_600_000;
/** 한 트랜잭션에서 다시 셀 시간 수 — 가장 바쁜 하루(2.4만 행)를 세는 데 35ms 였다. 훅 저장을 오래 막지 않는다. */
const HOURS_PER_STEP = 4;

const hourOf = (ts: number): number => Math.floor(ts / HOUR_MS) * HOUR_MS;
/** 이 시각 앞의 원본이 지워졌을 때, 다시 셀 수 있는 첫 시간. 경계 바로 다음 시간도 뺀다 — 앞 시간에서 이어진 응답인지 보려면 그 행이 있어야 한다. 대부분의 응답은 한 시간 안에 끝난다. */
const firstRecountable = (keptFrom: number): number => (keptFrom > 0 ? Math.ceil(keptFrom / HOUR_MS) * HOUR_MS + HOUR_MS : 0);
const keptFromOf = (db: Database): number => Number(getMetadata(db, KEPT_FROM_KEY) ?? 0);

/** 한 도구(·종류)의 합. */
export interface ToolSums {
  tool_name: string;
  tool_detail: string;
  runs: number;
  /** 0 보다 큰 실행 시간. 순서는 정해져 있지 않다. */
  durations: number[];
  low_runs: number;
  error_runs: number;
  tokens: number;
  token_runs: number;
  response_tokens: number;
}

interface CallRow {
  ts: number;
  session_id: string;
  tool_name: string;
  tool_detail: string;
  duration_ms: number | null;
  tokens_confidence: string | null;
  call_tokens: number;
  response: string;
}

/** 앞에도 행이 있는 응답의 몫 — [직전 행의 시각, tokens, token_runs, response_tokens]. 직전 행이 기간 안이면 이미 센 응답이다. */
type Carried = [prevTs: number, tokens: number, token_runs: number, response_tokens: number];

function emptySums(tool_name: string, tool_detail: string): ToolSums {
  return { tool_name, tool_detail, runs: 0, durations: [], low_runs: 0, error_runs: 0, tokens: 0, token_runs: 0, response_tokens: 0 };
}

function dropCounted(s: ToolSums, carried: Carried[], from: number): void {
  for (const [prevTs, tokens, tokenRuns, responseTokens] of carried) {
    if (prevTs < from) continue;
    s.tokens -= tokens;
    s.token_runs -= tokenRuns;
    s.response_tokens -= responseTokens;
  }
}

/**
 * [start, end) 의 도구 행을 센다. 응답은 이 구간 안에서 한 번만 더하고, 구간 앞([lookFrom, start))에도 행이 있으면 carry 로 알린다.
 * slot 은 그 행을 더할 자리를 고른다.
 */
function scan(
  db: Database, range: { lookFrom: number; start: number; end: number }, scope: ProjectScope | null,
  slot: (r: CallRow) => ToolSums, carry: (s: ToolSums, c: Carried) => void,
): void {
  const { lookFrom, start, end } = range;
  const sc = scope ? scopeSql(scope) : null;
  const rows = iterateRows<CallRow>(db, `
    SELECT timestamp AS ts, COALESCE(session_id, '') AS session_id, COALESCE(tool_name, '') AS tool_name,
           COALESCE(tool_detail, '') AS tool_detail, duration_ms, tokens_confidence, ${CALL_TOKENS_COLUMN}, ${RESPONSE_KEY_EXPR} AS response
      FROM tool_calls WHERE timestamp >= ? AND timestamp < ?${sc ? ` AND ${sc.sql}` : ''}
     ORDER BY timestamp, id`, start, end, ...(sc?.params ?? []));
  const earlier = db.query(`SELECT COALESCE(tool_name, '') AS tool_name, COALESCE(tool_detail, '') AS tool_detail, MAX(timestamp) AS ts
    FROM tool_calls INDEXED BY idx_tool_calls_response WHERE ${RESPONSE_KEY_EXPR} = ? AND timestamp >= ? AND timestamp < ? GROUP BY 1, 2`);
  const seen = new Set<string>();
  const firstTime = (key: string): boolean => seen.size < seen.add(key).size;
  for (const r of rows) {
    const s = slot(r);
    s.runs++;
    if (r.duration_ms !== null && r.duration_ms > 0) s.durations.push(r.duration_ms);
    if (r.tokens_confidence === 'low') s.low_runs++;
    if (r.tokens_confidence === 'error') s.error_runs++;
    const newResponse = firstTime(JSON.stringify([r.response]));
    const newForTool = firstTime(JSON.stringify([r.response, r.tool_name, r.tool_detail]));
    if (r.tokens_confidence !== 'high' || !newForTool) continue;
    s.tokens += r.call_tokens;
    s.token_runs++;
    if (newResponse) s.response_tokens += r.call_tokens;
    if (lookFrom >= start || r.response.startsWith('row|')) continue;
    const before = earlier.all(r.response, lookFrom, start) as Array<{ tool_name: string; tool_detail: string; ts: number }>;
    const same = before.find((b) => b.tool_name === r.tool_name && b.tool_detail === r.tool_detail);
    if (same) carry(s, [same.ts, r.call_tokens, 1, 0]);
    if (newResponse && before.length > 0) carry(s, [Math.max(...before.map((b) => b.ts)), 0, 0, r.call_tokens]);
  }
}

// ── 세기 ────────────────────────────────────────────────────────────────────

function recountHour(db: Database, hour: number): void {
  const cells = new Map<string, { session: string; sums: ToolSums; failures: number }>();
  const cell = (r: { session_id: string; tool_name: string; tool_detail: string }): { sums: ToolSums; failures: number } => {
    const key = JSON.stringify([r.session_id, r.tool_name, r.tool_detail]);
    let c = cells.get(key);
    if (!c) cells.set(key, c = { session: r.session_id, sums: emptySums(r.tool_name, r.tool_detail), failures: 0 });
    return c;
  };
  const carried = new Map<ToolSums, Carried[]>();
  for (const f of getToolFailures(db, { fromTs: hour, toTs: hour + HOUR_MS - 1 })) cell(f).failures++;
  scan(db, { lookFrom: 0, start: hour, end: hour + HOUR_MS }, null, (r) => cell(r).sums, (s, c) => carried.set(s, [...(carried.get(s) ?? []), c]));
  db.query('DELETE FROM tool_runs_by_hour WHERE hour = ?').run(hour);
  const insert = db.query(`INSERT INTO tool_runs_by_hour (hour, session_id, tool_name, tool_detail, project_name, runs, durations,
    low_runs, error_runs, tokens, token_runs, response_tokens, carried, failures)
    VALUES (?1, ?2, ?3, ?4, (SELECT project_name FROM sessions WHERE id = ?2), ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`);
  for (const { session, sums: s, failures } of cells.values()) {
    const durations = new Uint8Array(Uint32Array.from(s.durations).sort().buffer);
    const c = carried.get(s);
    insert.run(hour, session, s.tool_name, s.tool_detail, s.runs, durations, s.low_runs, s.error_runs, s.tokens, s.token_runs, s.response_tokens,
      c ? JSON.stringify(c) : null, failures);
  }
}

export const TOOL_HOURS_RECOUNT: RecountKind = {
  kind: KIND,
  // 최신 시간부터. 지금 시간은 계속 바뀌므로 끝난 뒤에 센다.
  pick: (db, limit) => db.query(`SELECT session_id, item FROM recount_queue
    WHERE kind = ? AND CAST(item AS INTEGER) < ? ORDER BY CAST(item AS INTEGER) DESC LIMIT ?`)
    .all(KIND, hourOf(Date.now()), Math.min(limit, HOURS_PER_STEP)) as QueueRow[],
  recount: (db, rows) => {
    recountHours(db, rows.map((r) => Number(r.item)));
    return rows;
  },
};

function recountHours(db: Database, marked: number[]): void {
  const first = firstRecountable(keptFromOf(db));
  for (const h of marked) if (h >= first) recountHour(db, h);
}

/** beforeTs 앞의 원본을 지우기 직전에, 같은 트랜잭션에서 부른다 — 그 뒤로는 셀 수 없게 될 시간의 밀린 표시를 마저 세고 합계를 굳힌다. */
export function settleToolHours(db: Database, beforeTs: number): void {
  const end = firstRecountable(beforeTs);
  const marked = db.query('SELECT CAST(item AS INTEGER) AS h FROM recount_queue WHERE kind = ? AND CAST(item AS INTEGER) < ?')
    .all(KIND, end) as Array<{ h: number }>;
  if (marked.length > 0) {
    recountHours(db, marked.map((m) => m.h));
    db.query('DELETE FROM recount_queue WHERE kind = ? AND CAST(item AS INTEGER) < ?').run(KIND, end);
  }
  if (beforeTs > keptFromOf(db)) setMetadata(db, KEPT_FROM_KEY, String(beforeTs));
}

// ── 읽기 ────────────────────────────────────────────────────────────────────

/** 물은 기간을 나눈 것 — [firstFull, fullEnd) 는 pending 을 빼고 합계에서, pieces 는 원본에서 센다. */
interface Spans { from: number; firstFull: number; fullEnd: number; pending: Set<number>; pieces: Array<[number, number]> }

/** sourceOnly 면 원본이 지워진 시간을 합계에서 읽지 않는다. */
function spansOf(db: Database, fromTs: number | undefined, toTs: number | undefined, sourceOnly = false): Spans {
  const keptFrom = keptFromOf(db);
  const settledEnd = firstRecountable(keptFrom);
  /** 원본이 지워졌거나 일부만 남은 시간인가 — 조각을 원본에서 셀 수 없어 시간째로 합계에서 읽는다. */
  const sourceGone = (ts: number): boolean => !sourceOnly && hourOf(ts) < keptFrom;
  // 5.3.3 으로 되돌린 동안 지운 것은 경계에 없으므로 남은 첫 행도 본다. 남은 행이 없으면 모두 원본에서 센다.
  const oldest = Math.max(keptFrom, (db.query('SELECT MIN(timestamp) AS t FROM tool_calls').get() as { t: number | null }).t ?? Number.MAX_SAFE_INTEGER);
  const from = fromTs === undefined ? oldest : sourceGone(fromTs) ? hourOf(fromTs) : fromTs;
  const end = toTs === undefined ? Number.MAX_SAFE_INTEGER : toTs + 1;
  const firstFull = Math.max(
    fromTs === undefined || sourceOnly ? firstRecountable(oldest) : 0, fromTs === undefined ? 0 : Math.ceil(from / HOUR_MS) * HOUR_MS);
  const fullEnd = toTs === undefined ? end : hourOf(end) + (sourceGone(end) && end > hourOf(end) ? HOUR_MS : 0);

  const pending = new Set<number>();
  for (const { h } of db.query('SELECT CAST(item AS INTEGER) AS h FROM recount_queue WHERE kind = ?').all(KIND) as Array<{ h: number }>) {
    if (h >= Math.max(firstFull, settledEnd) && h < fullEnd) pending.add(h);
  }
  const all: Array<[number, number]> = [...pending].map((h) => [h, h + HOUR_MS]);
  if (from < firstFull) all.push([from, Math.min(firstFull, end)]);
  if (fullEnd >= firstFull && fullEnd < end) all.push([fullEnd, end]);
  all.sort((a, b) => a[0] - b[0]);
  const pieces: Array<[number, number]> = [];
  for (const p of all) {
    const last = pieces[pieces.length - 1];
    if (last && last[1] >= p[0]) last[1] = Math.max(last[1], p[1]); else pieces.push(p);
  }
  return { from, firstFull, fullEnd, pending, pieces };
}

/** 합계 줄을 읽는다. 아직 다시 세지 않은 시간은 뺀다. */
function* fullHours<T>(db: Database, columns: string, where: string, spans: Spans, scope: ProjectScope | null): Generator<T> {
  if (spans.fullEnd <= spans.firstFull) return;
  const sc = scope ? sumScope(db, scope) : null;
  const rows = iterateRows<T & { hour: number }>(db, `SELECT hour, tool_name, tool_detail, ${columns} FROM tool_runs_by_hour
    WHERE hour >= ? AND hour < ? AND ${where}${sc ? ` AND ${sc.sql}` : ''}`,
    spans.firstFull, spans.fullEnd, ...(sc?.params ?? []));
  for (const r of rows) if (!spans.pending.has(r.hour)) yield r;
}

/**
 * [fromTs, toTs] 의 도구(·종류)별 합. 도구 사본이 그 기간을 아직 덮지 않으면 null(호출자가 requests 에서 센다).
 */
export function readToolSums(
  db: Database, opts: { fromTs?: number; toTs?: number; scope?: ProjectScope | null },
): ToolSums[] | null {
  const { fromTs, toTs, scope = null } = opts;
  // 표시·합계·사본을 따로 읽는 사이에 다시 세기가 끝나면 두 번 더하거나 빠뜨린다 — 한 시점으로 읽는다.
  return db.transaction((): ToolSums[] | null => {
    if (toolCallSource(db, fromTs).table !== 'tool_calls') return null;
    const spans = spansOf(db, fromTs, toTs);
    const { from } = spans;

    const out = new Map<string, ToolSums>();
    const slot = (r: { tool_name: string; tool_detail: string }): ToolSums => {
      const key = JSON.stringify([r.tool_name, r.tool_detail]);
      let s = out.get(key);
      if (!s) out.set(key, s = emptySums(r.tool_name, r.tool_detail));
      return s;
    };
    for (const [a, b] of spans.pieces) scan(db, { lookFrom: from, start: a, end: b }, scope, slot, (s, c) => dropCounted(s, [c], from));

    // 실패만 있는 줄(runs = 0)은 도구 행이 아니다.
    for (const r of fullHours<Omit<ToolSums, 'durations'> & { durations: Uint8Array; carried: string | null }>(
      db, 'runs, durations, low_runs, error_runs, tokens, token_runs, response_tokens, carried', 'runs > 0', spans, scope)) {
      const s = slot(r);
      s.runs += r.runs;
      s.low_runs += r.low_runs;
      s.error_runs += r.error_runs;
      s.tokens += r.tokens;
      s.token_runs += r.token_runs;
      s.response_tokens += r.response_tokens;
      if (r.carried !== null) dropCounted(s, JSON.parse(r.carried) as Carried[], from);
      for (const d of new Uint32Array(r.durations.slice().buffer)) s.durations.push(d);
    }
    return [...out.values()];
  })();
}

/**
 * [fromTs, toTs] 의 도구별 실패 수. 이름은 nameOf 가 정한다.
 * sourceOnly 면 원본이 남은 실패만 센다 — 완료 수를 원본에서 세는 화면(홈의 오류율)이 지워진 기간의 실패만 더하지 않게 한다.
 */
export function readFailureCounts(
  db: Database, opts: { fromTs?: number; toTs?: number; scope?: ProjectScope | null; sourceOnly: boolean },
  nameOf: (toolName: string, toolDetail: string) => string,
): Map<string, number> {
  const { fromTs, toTs, scope = null, sourceOnly } = opts;
  return db.transaction((): Map<string, number> => {
    const spans = spansOf(db, fromTs, toTs, sourceOnly);
    const out = new Map<string, number>();
    const add = (r: { tool_name: string; tool_detail: string }, n: number): void => {
      const name = nameOf(r.tool_name, r.tool_detail);
      out.set(name, (out.get(name) ?? 0) + n);
    };
    for (const [a, b] of spans.pieces) {
      // 시작이 없으면 남은 첫 도구 행보다 앞선 실패도 센다.
      const start = fromTs === undefined && a === spans.from ? undefined : a;
      for (const f of getToolFailures(db, { fromTs: start, toTs: b - 1, projectName: scope?.project })) add(f, 1);
    }
    for (const r of fullHours<{ tool_name: string; tool_detail: string; failures: number }>(db, 'failures', 'failures > 0', spans, scope)) {
      add(r, r.failures);
    }
    return out;
  })();
}

export interface TalkTools { runs: Map<string, number>; failed: number }

/** 이 대화들이 fromTs 부터 쓴 도구와 실패 수. 합계에는 대화 색인이 없어 시간으로 좁힌다. */
export function readTalkTools(db: Database, talkIds: string[], fromTs: number): Map<string, TalkTools> {
  return db.transaction((): Map<string, TalkTools> => {
    const spans = spansOf(db, fromTs, undefined);
    const out = new Map(talkIds.map((id): [string, TalkTools] => [id, { runs: new Map(), failed: 0 }]));
    const add = (id: string, tool: string, runs: number, failed: number): void => {
      const talk = out.get(id);
      if (!talk) return;
      if (runs > 0 && tool !== '') talk.runs.set(tool, (talk.runs.get(tool) ?? 0) + runs);
      talk.failed += failed;
    };
    for (const [start, end] of spans.pieces) {
      const { table, where } = toolCallSource(db, start);
      const rows = db.query(`SELECT session_id, COALESCE(tool_name, '') AS tool, COUNT(*) AS runs FROM ${table}
        WHERE timestamp >= ? AND timestamp < ? AND ${where} GROUP BY 1, 2`).all(start, end) as Array<{ session_id: string; tool: string; runs: number }>;
      for (const r of rows) add(r.session_id, r.tool, r.runs, 0);
      for (const f of getToolFailures(db, { fromTs: start, toTs: end - 1 })) add(f.session_id, f.tool_name, 0, 1);
    }
    for (const r of fullHours<{ session_id: string; tool_name: string; runs: number; failures: number }>(db, 'session_id, runs, failures', '1=1', spans, null)) {
      add(r.session_id, r.tool_name, r.runs, r.failures);
    }
    return out;
  })();
}

/** 합계 줄의 프로젝트 조건 — 세션 행이 지워진 줄만 적어 둔 이름으로 찾는다. 남아 있으면 지금 이름이 맞다. */
function sumScope(db: Database, scope: ProjectScope): { sql: string; params: string[] } {
  const ids = scopeSql(scope);
  const names = projectNameIn(db, 'project_name', scope.project);
  return {
    sql: `(${ids.sql} OR (${names.sql} AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = tool_runs_by_hour.session_id)))`,
    params: [...ids.params, ...names.params],
  };
}
