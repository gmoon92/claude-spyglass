/**
 * 모델 호출을 원본(requests·proxy_requests)에서 바로 센다 — 호출 표(api_calls, Migration 094)를 아직 채우지 않은 기간에만 쓴다.
 *
 * 규칙과 값은 api-calls.ts resolveCalls 와 같다. 거기서는 바뀐 호출만 하나씩 보고, 여기서는 기간의 행을 한꺼번에 올려 센다.
 * 기간은 호출의 시각으로 거른다. 한 응답의 행이 기간 밖에 걸칠 수 있어 앞으로 한 시간 넓혀 읽는다.
 * 호출 흐름: usage-rows.ts(usageRows·sessionUsageRows·usageCells) → 여기
 */
import type { Database } from 'bun:sqlite';
import { loadArchivedRequestRows } from '../request/read';
import type { UsageRow } from './usage-rows';

const HOUR_MS = 3_600_000;

interface SourceRow {
  /** 훅 행만. 보관 파일에서 온 행에는 rowid 대신 tool_name 이 있다. */
  rowid?: number; tool_name?: string | null;
  session_id: string | null; timestamp: number; api_request_id: string | null; model: string | null;
  tokens_input: number | null; tokens_output: number | null; cache_creation_tokens: number | null; cache_read_tokens: number | null;
}
const VALUES = 'model, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens';
const HOOK_COLUMNS = `rowid, session_id, timestamp, api_request_id, ${VALUES}`;
/** 프록시 행은 하나가 호출 하나다. 번호를 읽으면 덮는 색인(091)을 쓰지 못해 넓은 행을 모두 읽는다. */
const PROXY_COLUMNS = `session_id, timestamp, NULL AS api_request_id, ${VALUES}`;

const total = (r: SourceRow): number => (r.tokens_input ?? 0) + (r.tokens_output ?? 0) + (r.cache_creation_tokens ?? 0) + (r.cache_read_tokens ?? 0);
const usageKey = (r: SourceRow): string => `${r.session_id}|${r.tokens_input ?? 0}|${r.tokens_output ?? 0}|${r.cache_creation_tokens ?? 0}|${r.cache_read_tokens ?? 0}`;

/**
 * 같은 열쇠의 행을 하나로 — 토큰이 가장 큰 행의 값에 가장 이른 시각, 모델은 Skill·Agent 가 아닌 행의 것을 먼저. rows 는 시각 순이다.
 * 덮는 색인에는 도구 이름이 없어, 모델이 갈리는 묶음의 행만 표에서 찾는다.
 */
function mergeBy(db: Database, rows: SourceRow[], keyOf: (r: SourceRow) => string): SourceRow[] {
  const groups = new Map<string, SourceRow[]>();
  for (const r of rows) {
    const key = keyOf(r);
    const group = groups.get(key);
    if (group) group.push(r); else groups.set(key, [r]);
  }
  const mixed = [...groups.values()].filter((g) => g.some((r) => r.model !== g[0].model)).flat();
  const children = new Set(mixed.length === 0 ? [] : (db.query(`SELECT rowid AS id FROM requests
    WHERE rowid IN (SELECT value FROM json_each(?)) AND tool_name IN ('Skill', 'Agent')`)
    .all(JSON.stringify(mixed.flatMap((r) => r.rowid ?? []))) as Array<{ id: number }>).map((r) => r.id));
  const isChild = (r: SourceRow): boolean => (r.rowid === undefined ? r.tool_name === 'Skill' || r.tool_name === 'Agent' : children.has(r.rowid));
  return [...groups.values()].map((g) => ({
    ...g.reduce((a, b) => (total(b) > total(a) ? b : a)),
    timestamp: g[0].timestamp,
    model: (g.find((r) => r.model && !isChild(r)) ?? g.find((r) => r.model))?.model ?? null,
  }));
}

/** 두 원본의 행 → 호출 목록, 시각 오름차순. */
function toCalls(db: Database, proxies: SourceRow[], hooks: SourceRow[]): UsageRow[] {
  const numbered = hooks.filter((h) => h.api_request_id);
  const proxied = findProxiedIds(db, numbered);
  const known = new Set([...proxies, ...numbered].map(usageKey));
  const toRow = (estimated: boolean) => (r: SourceRow): UsageRow => ({
    sessionId: r.session_id || null, timestamp: r.timestamp, model: r.model || null, calls: 1,
    input: r.tokens_input ?? 0, output: r.tokens_output ?? 0, cacheCreation: r.cache_creation_tokens ?? 0, cacheRead: r.cache_read_tokens ?? 0, estimated,
  });
  return [
    ...proxies.map(toRow(false)),
    ...mergeBy(db, numbered.filter((h) => !proxied.has(h.api_request_id!)), (h) => `${h.session_id}|${h.api_request_id}`).filter((h) => total(h) > 0).map(toRow(true)),
    ...mergeBy(db, hooks.filter((h) => !h.api_request_id && total(h) > 0 && !known.has(usageKey(h))), usageKey).map(toRow(true)),
  ].sort((a, b) => a.timestamp - b.timestamp);
}

/** 훅 행의 번호 가운데 프록시 기록이 있는 것 — 읽은 기간과 상관없이 프록시 기록 전체에서 찾는다. */
function findProxiedIds(db: Database, hooks: SourceRow[]): Set<string> {
  const ids = [...new Set(hooks.map((h) => h.api_request_id))];
  return new Set((db.query(`
    SELECT p.api_request_id AS id FROM json_each(?) AS j CROSS JOIN proxy_requests AS p ON p.api_request_id = j.value
  `).all(JSON.stringify(ids)) as Array<{ id: string }>).map((r) => r.id));
}

function archivedHookRows(db: Database, opts: Parameters<typeof loadArchivedRequestRows>[1]): SourceRow[] {
  return loadArchivedRequestRows(db, opts).filter((r) => r.event_type === 'tool' || r.event_type === 'assistant_response') as unknown as SourceRow[];
}
const byTime = (rows: SourceRow[]): SourceRow[] => rows.sort((a, b) => a.timestamp - b.timestamp);

function scanCalls(db: Database, fromTs: number): UsageRow[] {
  const proxies = db.query(`SELECT ${PROXY_COLUMNS} FROM proxy_requests WHERE timestamp >= ? ORDER BY timestamp`).all(fromTs) as SourceRow[];
  // 091 의 덮는 색인을 통째로 훑는다 — 플래너가 고르는 시각 색인은 행마다 본문을 디스크에서 찾아, 파일 캐시가 비면 14일에 10초가 넘는다.
  const hooks = db.query(`SELECT ${HOOK_COLUMNS} FROM requests INDEXED BY idx_requests_session_usage
    WHERE event_type IN ('tool', 'assistant_response') AND timestamp >= ? ORDER BY timestamp, rowid`).all(fromTs) as SourceRow[];
  return toCalls(db, proxies, byTime([...hooks, ...archivedHookRows(db, { fromTs })]));
}

/** 세션 몇 개의 호출(원본이 남아 있는 기간 전체). */
export function sourceSessionCalls(db: Database, sessionIds: string[]): UsageRow[] {
  const ids = JSON.stringify(sessionIds);
  const inSessions = 'session_id IN (SELECT value FROM json_each(?))';
  const proxies = db.query(`SELECT ${PROXY_COLUMNS} FROM proxy_requests WHERE ${inSessions} ORDER BY timestamp`).all(ids) as SourceRow[];
  const hooks = db.query(`SELECT ${HOOK_COLUMNS} FROM requests WHERE ${inSessions} AND event_type IN ('tool', 'assistant_response')
    ORDER BY timestamp, rowid`).all(ids) as SourceRow[];
  return toCalls(db, proxies, byTime([...hooks, ...archivedHookRows(db, { sessionIds })]));
}

/** 센 목록을 들고 있는 시간. 이 안에서도 쓰기가 있으면 새로 센다. */
const SHARE_TTL_MS = 5_000;
/** 시작을 최근 이만큼까지 넓혀 센다 — 한 화면의 여러 카드(오늘, 어제 같은 시간)가 한 번 센 것을 함께 쓴다. */
const SHARE_WIDEN_MS = 49 * HOUR_MS;
const shared = new WeakMap<Database, { fromTs: number; builtAt: number; changes: string; calls: UsageRow[] }>();

/** 이 연결의 쓰기 수와 다른 연결이 쓴 표시(data_version) — 읽기만 하는 연결(server 의 조회 Worker)은 앞의 것이 늘 0 이다. */
function changeMark(db: Database): string {
  const row = db.query('SELECT total_changes() AS own, (SELECT data_version FROM pragma_data_version) AS others').get() as { own: number; others: number };
  return `${row.own}|${row.others}`;
}

/** [fromTs, toTs] 의 호출(생략 = 원본이 남아 있는 기간 전체). */
export function sourceCalls(db: Database, fromTs = 0, toTs = Number.MAX_SAFE_INTEGER): UsageRow[] {
  const now = Date.now();
  const changes = changeMark(db);
  let entry = shared.get(db);
  if (!entry || now - entry.builtAt >= SHARE_TTL_MS || entry.changes !== changes || fromTs < entry.fromTs) {
    const from = Math.min(fromTs, now - SHARE_WIDEN_MS);
    entry = { fromTs: from, builtAt: now, changes, calls: scanCalls(db, from - HOUR_MS) };
    shared.set(db, entry);
  }
  return entry.calls.filter((c) => c.timestamp >= fromTs && c.timestamp <= toTs);
}
