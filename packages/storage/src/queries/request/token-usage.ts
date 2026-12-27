/**
 * 토큰 사용량 — 대시보드 '요청·토큰'·24시간 토큰 카드의 단일 출처 (ux-clarity A6).
 *
 * @description
 *   정의(사용자 결정):
 *    - 요청 = 모델 API 호출 수. 토큰 = 입력 + 출력 + 캐시 쓰기 + 캐시 읽기(캐시 포함 전체).
 *    - 프록시를 거친 호출은 proxy_requests(API 호출 1건 = 1행, 실측)를 쓴다.
 *    - 프록시 기록이 없는 호출은 훅 행(requests)으로 추정하고 `estimated_*` 로 따로 알린다. 세션이 아니라 호출마다 정한다 —
 *      프록시를 도중에 켜거나 끈 세션에는 둘이 섞여 있다.
 *
 *   훅 추정 규칙(예전 집계가 틀린 이유를 피한다):
 *    - transcript 는 한 API 응답의 블록마다 같은 usage 를 반복해 적는다. 그래서 병렬 도구 행들이 같은 usage 를
 *      갖는다 → api_request_id(message id)가 같으면 한 번만 센다. 훅이 프록시 없이도 transcript 의 응답 id 를
 *      도구 행에 남긴다(server hook/persist.ts).
 *    - id 가 없는 행(그 수정 전에 쌓인 프록시 없는 세션 행)은 같은 세션 + 같은 usage 4값(입력·출력·캐시 쓰기·읽기)이면
 *      같은 응답으로 본다. 한 응답의 줄들은 usage 가 모두 같고(실제 transcript 240건 확인), 다른 응답이 4값까지 같을
 *      일은 사실상 없다. 토큰이 모두 0 인 행은 묶지 않는다(행마다 1건).
 *    - prompt 행 usage 는 UserPromptSubmit 시점 transcript 의 마지막 assistant 값(= 직전 턴 마지막 호출)이라
 *      그 프롬프트의 값이 아니고, 직전 response 행과 겹친다 → 제외한다.
 *    - pre_tool(진행 중) 행은 usage 가 0 이라 제외한다.
 *    - 프록시 기록이 있는가: 번호가 있으면 번호로만 본다(훅의 usage 는 답이 끝나기 전 값일 수 있어 프록시와 다르다).
 *      번호가 없으면 같은 세션 + 같은 usage 4값으로 본다.
 *
 *   의존성: requests(Hot) + archive 원행(loadArchivedRequestRows), proxy_requests(보관 이주 대상 아님 — 원행 유지).
 *
 *   한 번 읽어 공유: 대시보드 한 화면이 요약·24시간 카드(오늘·어제)·캐시 카드로 같은 행을 4번 올리던 것을 막는다.
 *   읽은 행을 DB 연결마다 잠깐(SHARE_TTL_MS) 들고 있고, 그 사이 쓰기(changeMark)가 없으면 묻는 기간의 행만 걸러
 *   쓴다. 최근 48시간까지 넓혀 한 번에 올린다. 공유하는 것은 행이지 센 결과가 아니다 — 겹침 판정과
 *   중복 제거는 늘 묻는 기간의 행으로만 정한다. 그래야 직전에 무엇을 물었든 같은 질문의 답이 같다.
 *   세션 목록의 무게(getSessionUsageWeights)는 이 목록을 쓰지 않고 보이는 세션만 읽는다(scanSessionCalls).
 *
 *   호출 흐름:
 *    - server routes/dashboard.ts → summary.totalRequests·totalTokens·tokensEstimated
 *    - metrics calculators/burn-rate.ts → 좌하단 24시간 토큰 카드(시간 버킷)
 *    - metrics calculators/cache-trend.ts → 캐시 적중률 카드(getCacheUsageHourly — 같은 호출 목록의 입력·캐시 토큰)
 *    - storage aggregate-cache.ts getCacheStats → 오른쪽 캐시 패널(getCacheUsageTotals — 같은 호출 목록, 기간 합)
 *    - storage stats/session-daily.ts·session/summary.ts → 허브용 세션 합계(getUnproxiedHourly — 요약 표에 없는 몫)
 *    - storage metrics/usage.ts → 모델 도넛·모델별 캐시 표(getTokenUsageByModel — 같은 호출 목록, 모델별 합)
 */

import type { Database } from 'bun:sqlite';
import { loadArchivedRequestRows } from './read';
import { inScope, type ProjectScope } from '../project-scope';
import { usageWeight } from '../../domain/usage-weight';

/** 기간 합계. */
export interface TokenUsageTotals {
  /** 모델 API 호출 수(프록시 행 수 + 프록시에 없는 훅 응답 수). */
  requests: number;
  tokens_input: number;
  tokens_output: number;
  cache_creation_tokens: number;
  cache_read_tokens: number;
  /** 입력 + 출력 + 캐시 쓰기 + 캐시 읽기. */
  tokens_total: number;
  /** 훅 추정으로 센 호출 수·토큰(프록시를 거치지 않은 호출 몫). */
  estimated_requests: number;
  estimated_tokens: number;
  /** 추정이 섞였으면 true — 화면에 '추정' 표시. */
  estimated: boolean;
}

/** 시간 버킷 1칸. hour_ts 는 ms(시 단위 내림). */
export interface TokenUsageHourRow {
  hour_ts: number;
  tokens: number;
  requests: number;
  estimated_tokens: number;
}

/** 캐시 적중률용 시간 버킷 1칸. hour_ts 는 ms(시 단위 내림). */
export interface CacheUsageHourRow {
  hour_ts: number;
  tokens_input: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  /** 이 시간의 호출 중 훅 추정(프록시 기록이 없는 호출)으로 센 수. */
  estimated_requests: number;
}

/** 집계 입력 1건 — API 호출 하나. */
interface UsageCall {
  /** 프로젝트 범위 거르기용. 세션을 모르는 프록시 행은 null. */
  sessionId: string | null;
  timestamp: number;
  /** 모델 이름 — 모델 도넛·모델별 캐시 표(getTokenUsageByModel). 모르면 null. */
  model: string | null;
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
  estimated: boolean;
}

const HOUR_MS = 3_600_000;

const PROXY_CALL_COLUMNS = `session_id, timestamp, model,
           COALESCE(tokens_input, 0) AS i, COALESCE(tokens_output, 0) AS o,
           COALESCE(cache_creation_tokens, 0) AS cc, COALESCE(cache_read_tokens, 0) AS cr`;

interface ProxyRow { session_id: string | null; timestamp: number; model: string | null; i: number; o: number; cc: number; cr: number }

function rangeClause(col: string, fromTs?: number, toTs?: number): { sql: string; params: number[] } {
  const conds: string[] = [];
  const params: number[] = [];
  if (fromTs !== undefined) { conds.push(`${col} >= ?`); params.push(fromTs); }
  if (toTs !== undefined) { conds.push(`${col} <= ?`); params.push(toTs); }
  return { sql: conds.length ? conds.join(' AND ') : '1=1', params };
}

/** 집계의 원래 행 — 호출 목록은 toCalls 가 만든다. */
interface UsageRows {
  proxy: ProxyRow[];
  hooks: HookRow[];
  /** 훅 행의 번호 가운데 프록시 기록이 있는 것 — 묻는 기간마다 다시 찾지 않게 행과 함께 들고 있는다. */
  proxiedIds: Set<string>;
}

/**
 * 기간 안의 프록시 행과 훅 행.
 * 프로젝트 범위는 여기서 거르지 않는다(공유하는 행이라) — collectCalls 가 sessionId 로 거른다.
 */
function scanRows(db: Database, fromTs?: number, toTs?: number): UsageRows {
  const pr = rangeClause('timestamp', fromTs, toTs);
  const proxyRows = db.query(`
    SELECT ${PROXY_CALL_COLUMNS}
    FROM proxy_requests
    WHERE ${pr.sql}
    ORDER BY timestamp, rowid
  `).all(...pr.params) as ProxyRow[];

  const hr = rangeClause('timestamp', fromTs, toTs);
  // 091 의 덮는 색인을 통째로 훑는다 — 플래너가 고르는 시각 색인은 행마다 본문을 디스크에서 찾아, 파일 캐시가
  // 비면 14일에 10초가 넘는다. 순서는 중복 응답에서 채택하는 행을 정한다: 전체 기간은 저장 순서, 기간 조회는 시각 색인이 주던 순서.
  const order = fromTs === undefined && toTs === undefined ? 'rowid' : 'timestamp DESC, rowid';
  const hot = db.query(`
        SELECT session_id, timestamp, api_request_id, model,
               tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens
        FROM requests INDEXED BY idx_requests_session_usage
        WHERE event_type IN ('tool', 'assistant_response') AND ${hr.sql}
        ORDER BY ${order}
      `).all(...hr.params) as HookRow[];
  const hooks = [...hot, ...archivedHookRows(db, { fromTs, toTs })];
  return { proxy: proxyRows, hooks, proxiedIds: findProxiedIds(db, hooks) };
}

/**
 * 세션 몇 개의 API 호출 목록(보관 기록 전체) — 전체 기간의 collectCalls 를 이 세션들로 거른 것과 같다.
 * 목록 한 화면을 위해 기록 전체를 훑지 않는다. 두 쿼리 모두 091 의 덮는 색인만 읽는다.
 */
function scanSessionCalls(db: Database, sessionIds: string[]): UsageCall[] {
  const proxyRows = db.query(`
    SELECT ${PROXY_CALL_COLUMNS}
    FROM proxy_requests
    WHERE session_id IN (SELECT value FROM json_each(?))
    ORDER BY timestamp, rowid
  `).all(JSON.stringify(sessionIds)) as ProxyRow[];

  // 저장 순서(rowid)로 읽어 중복 응답의 첫 행을 유지한다.
  const hot = db.query(`
    SELECT session_id, timestamp, api_request_id, model,
           tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens
    FROM requests
    WHERE session_id IN (SELECT value FROM json_each(?)) AND event_type IN ('tool', 'assistant_response')
    ORDER BY rowid
  `).all(JSON.stringify(sessionIds)) as HookRow[];
  const hooks = [...hot, ...archivedHookRows(db, { sessionIds })];
  return toCalls({ proxy: proxyRows, hooks, proxiedIds: findProxiedIds(db, hooks) });
}

function archivedHookRows(db: Database, opts: Parameters<typeof loadArchivedRequestRows>[1]): HookRow[] {
  return loadArchivedRequestRows(db, opts)
    .filter((r) => r.event_type === 'tool' || r.event_type === 'assistant_response') as unknown as HookRow[];
}

/** 프록시 행 + 프록시 기록이 없는 훅 응답(중복 제거) → 호출 목록, 시각 오름차순. */
function toCalls(rows: UsageRows): UsageCall[] {
  const calls: UsageCall[] = [];
  for (const r of rows.proxy) {
    calls.push({ sessionId: r.session_id, timestamp: r.timestamp, model: r.model, input: r.i, output: r.o, cacheCreation: r.cc, cacheRead: r.cr, estimated: false });
  }
  for (const r of withoutProxied(rows, dedupeHookRows(rows.hooks))) {
    calls.push({
      sessionId: r.session_id,
      timestamp: r.timestamp,
      model: r.model ?? null,
      input: r.tokens_input ?? 0,
      output: r.tokens_output ?? 0,
      cacheCreation: r.cache_creation_tokens ?? 0,
      cacheRead: r.cache_read_tokens ?? 0,
      estimated: true,
    });
  }
  return calls.sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * 훅 행의 번호를 기간과 상관없이 프록시 기록 전체에서 찾는다 — 프록시 행은 훅 행보다 먼저 찍혀, 기간이 그 사이에서 시작하면
 * 묻는 기간의 행만으로는 거치지 않은 호출로 보인다.
 */
function findProxiedIds(db: Database, hooks: HookRow[]): Set<string> {
  const ids = [...new Set(hooks.flatMap((h) => h.api_request_id || []))];
  return new Set((db.query(`
    SELECT p.api_request_id AS id FROM json_each(?) AS j CROSS JOIN proxy_requests AS p ON p.api_request_id = j.value
  `).all(JSON.stringify(ids)) as Array<{ id: string }>).map((r) => r.id));
}

/**
 * 프록시 기록이 없는 훅 응답만 남긴다.
 * 훅끼리의 중복을 먼저 없앤 목록을 받는다(프록시와 번호가 같은 훅 행도 번호 없는 행의 짝이 된다).
 * 프록시 행의 번호가 응답 번호(msg_)가 아니라 요청 번호(req_)이면 짝을 찾지 못해 두 번 센다(운영 30일에 많아야 183건).
 */
function withoutProxied({ proxy, proxiedIds }: UsageRows, hooks: HookRow[]): HookRow[] {
  const sessions = new Set<string | null>();
  const usages = new Set<string>();
  for (const p of proxy) {
    sessions.add(p.session_id);
    usages.add(`${p.session_id}|${p.i}|${p.o}|${p.cc}|${p.cr}`);
  }
  return hooks.filter((h) => {
    if (h.api_request_id && proxiedIds.has(h.api_request_id)) return false;
    if (!sessions.has(h.session_id)) return true;
    const usage = usageKey(h);
    // 프록시를 거친 세션의 토큰 0 인 행은 모델이 만들지 않은 안내 글이나 값을 못 읽은 행이다.
    return usage !== null && (!!h.api_request_id || !usages.has(usage));
  });
}

interface HookRow {
  session_id: string; timestamp: number; api_request_id: string | null; model?: string | null;
  tokens_input: number | null; tokens_output: number | null;
  cache_creation_tokens: number | null; cache_read_tokens: number | null;
}

/** 같은 세션의 같은 usage 4값. 토큰이 모두 0 이면 null. */
function usageKey(r: HookRow): string | null {
  const i = r.tokens_input ?? 0, o = r.tokens_output ?? 0, cc = r.cache_creation_tokens ?? 0, cr = r.cache_read_tokens ?? 0;
  return i + o + cc + cr > 0 ? `${r.session_id}|${i}|${o}|${cc}|${cr}` : null;
}

/**
 * 훅 행을 API 호출 단위로 줄인다. id 있는 행을 먼저 id 로 묶고(usage 지문도 기록), id 없는 옛 행은 같은 세션의
 * usage 지문이 이미 있으면 같은 응답으로 본다. 토큰이 모두 0 인 id 없는 행은 묶지 않는다.
 */
function dedupeHookRows(rows: HookRow[]): HookRow[] {
  const out: HookRow[] = [];
  const seenId = new Set<string>();
  const seenUsage = new Set<string>();
  for (const r of rows) {
    if (!r.api_request_id) continue;
    const key = `${r.session_id}|${r.api_request_id}`;
    if (seenId.has(key)) continue;
    seenId.add(key);
    const u = usageKey(r);
    if (u) seenUsage.add(u);
    out.push(r);
  }
  for (const r of rows) {
    if (r.api_request_id) continue;
    const u = usageKey(r);
    if (u) {
      if (seenUsage.has(u)) continue;
      seenUsage.add(u);
    }
    out.push(r);
  }
  return out;
}

/** 공유 목록을 들고 있는 시간. 이 안에서도 쓰기가 있으면 새로 올린다. */
const SHARE_TTL_MS = 5_000;
/**
 * 시작을 최근 이만큼까지 넓혀 올린다 — 24시간 카드의 '어제 같은 시간'(48시간 전부터)까지 한 번에.
 * 1시간 여유: 호출처마다 Date.now() 를 따로 읽어 '48시간 전' 이 몇 ms 씩 어긋나도 다시 올리지 않게.
 */
const SHARE_WIDEN_MS = 49 * HOUR_MS;

interface SharedRows {
  fromTs: number | undefined; builtAt: number; changes: string; rows: UsageRows;
  /** 이 행으로 이미 센 기간 — 한 화면의 여러 카드가 같은 기간을 묻는다. */
  counted: Map<string, UsageCall[]>;
}
const shared = new WeakMap<Database, SharedRows>();

/** 이 연결의 쓰기 수와 다른 연결이 쓴 표시(data_version) — 읽기만 하는 연결(server 의 조회 Worker)은 앞의 것이 늘 0 이다. */
function changeMark(db: Database): string {
  const row = db.query('SELECT total_changes() AS own, (SELECT data_version FROM pragma_data_version) AS others').get() as { own: number; others: number };
  return `${row.own}|${row.others}`;
}

/**
 * 기간 안의 API 호출 목록 — 프록시 실측 + 프록시 기록이 없는 호출의 훅 추정(중복 제거), 시각 오름차순.
 * 들고 있는 행이 기간 시작을 덮고, 시간·쓰기 조건이 맞으면 그 행을 걸러 쓴다. 행은 읽은 시각까지의 것이라,
 * 그 뒤 to 가 미래여도 새 행이 없다는 것은 changeMark 로 확인한다.
 */
function collectCalls(db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null): UsageCall[] {
  const now = Date.now();
  const changes = changeMark(db);
  let entry = shared.get(db);
  // 전체 기간은 저장 순서로 읽어, 중복 응답에서 채택하는 행이 기간 조회와 다를 수 있다 — 전체를 물을 때만 쓴다.
  const covers = entry
    && now - entry.builtAt < SHARE_TTL_MS
    && entry.changes === changes
    && (entry.fromTs === undefined ? fromTs === undefined && toTs === undefined : fromTs !== undefined && fromTs >= entry.fromTs);
  if (!covers) {
    // 시작을 넓히고 끝은 열어 둔다 — 같은 화면의 다른 기간(오늘·어제·요약)이 이 행을 함께 쓴다.
    const scanFrom = fromTs === undefined ? undefined : Math.min(fromTs, now - SHARE_WIDEN_MS);
    entry = { fromTs: scanFrom, builtAt: now, changes, rows: scanRows(db, scanFrom, fromTs === undefined ? toTs : undefined), counted: new Map() };
    // 시작 없이 끝만 있는 기간의 행은 다른 물음에 쓸 수 없다.
    if (fromTs !== undefined || toTs === undefined) shared.set(db, entry);
  }
  const key = `${fromTs}|${toTs}`;
  let calls = entry!.counted.get(key);
  if (!calls) {
    const inRange = (r: { timestamp: number }): boolean => (fromTs === undefined || r.timestamp >= fromTs) && (toTs === undefined || r.timestamp <= toTs);
    const { proxy, hooks, proxiedIds } = entry!.rows;
    calls = toCalls({ proxy: proxy.filter(inRange), hooks: hooks.filter(inRange), proxiedIds });
    entry!.counted.set(key, calls);
  }
  // 프로젝트 범위 — 세션을 모르는 프록시 행은 어느 프로젝트인지 몰라 뺀다(inScope).
  return scope ? calls.filter((c) => inScope(scope, c.sessionId)) : calls;
}

/** 프록시 기록이 없는 호출의 세션 × 시간 × 모델 합 1칸. */
export interface UnproxiedHourRow {
  /** 시 단위 내림, 초 — 요약 표 stats_session_hourly 와 같은 단위. */
  hour_ts: number;
  session_id: string;
  /** 모르면 ''. */
  model: string;
  request_count: number;
  tokens_input: number;
  tokens_output: number;
  cache_creation_tokens: number;
  cache_read_tokens: number;
}

/**
 * 프록시 기록이 없는 호출의 시간 합계 — 프록시 행만 더해 둔 요약 표(stats_session_hourly)를 읽는 곳이 여기에 더해 쓴다
 * (세션 일별 통계·세션 요약·기간 활동). 원본에서 세므로 원본 보존 기간(기본 30일) 안의 호출만 나온다.
 * sessionId 를 주면 그 세션의 행만 읽는다.
 */
export function getUnproxiedHourly(
  db: Database, opts: { fromTs?: number; toTs?: number; sessionId?: string | null } = {},
): UnproxiedHourRow[] {
  const { fromTs, toTs, sessionId } = opts;
  const calls = sessionId ? scanSessionCalls(db, [sessionId]) : collectCalls(db, fromTs, toTs);
  const rows = new Map<string, UnproxiedHourRow>();
  for (const c of calls) {
    if (!c.estimated || !c.sessionId || (fromTs !== undefined && c.timestamp < fromTs) || (toTs !== undefined && c.timestamp > toTs)) continue;
    const hour_ts = Math.floor(c.timestamp / HOUR_MS) * 3600;
    const model = c.model ?? '';
    const key = `${hour_ts}|${c.sessionId}|${model}`;
    let r = rows.get(key);
    if (!r) {
      r = { hour_ts, session_id: c.sessionId, model, request_count: 0, tokens_input: 0, tokens_output: 0, cache_creation_tokens: 0, cache_read_tokens: 0 };
      rows.set(key, r);
    }
    r.request_count++;
    r.tokens_input += c.input;
    r.tokens_output += c.output;
    r.cache_creation_tokens += c.cacheCreation;
    r.cache_read_tokens += c.cacheRead;
  }
  return [...rows.values()];
}

function callTotal(c: UsageCall): number {
  return c.input + c.output + c.cacheCreation + c.cacheRead;
}

/** 기간 합계(from/to 생략 = 전체). scope 가 있으면 그 프로젝트 세션의 호출만. */
export function getTokenUsageTotals(db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null): TokenUsageTotals {
  const t: TokenUsageTotals = {
    requests: 0, tokens_input: 0, tokens_output: 0, cache_creation_tokens: 0, cache_read_tokens: 0,
    tokens_total: 0, estimated_requests: 0, estimated_tokens: 0, estimated: false,
  };
  for (const c of collectCalls(db, fromTs, toTs, scope)) {
    const total = callTotal(c);
    t.requests++;
    t.tokens_input += c.input;
    t.tokens_output += c.output;
    t.cache_creation_tokens += c.cacheCreation;
    t.cache_read_tokens += c.cacheRead;
    t.tokens_total += total;
    if (c.estimated) { t.estimated_requests++; t.estimated_tokens += total; }
  }
  t.estimated = t.estimated_requests > 0;
  return t;
}

/** 모델별 합계 1행 — 모델 도넛·모델별 캐시 표. */
export interface TokenUsageByModelRow {
  model: string;
  requests: number;
  tokens_input: number;
  tokens_output: number;
  cache_creation_tokens: number;
  cache_read_tokens: number;
  /** 입력 + 출력 + 캐시 쓰기 + 캐시 읽기. */
  tokens_total: number;
}

/**
 * 모델별 합계(호출 수 내림차순) — 기간 합과 같은 호출 목록이라 도넛·모델별 캐시 표·대시보드 숫자가 맞는다.
 * 모델을 모르는 호출과 `<synthetic>` 같은 꺾쇠 이름(실제 모델 호출이 아님)은 뺀다(예전 도넛과 같은 규칙).
 */
export function getTokenUsageByModel(db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null): TokenUsageByModelRow[] {
  const byModel = new Map<string, TokenUsageByModelRow>();
  for (const c of collectCalls(db, fromTs, toTs, scope)) {
    if (!c.model || /^<.*>$/.test(c.model)) continue;
    let m = byModel.get(c.model);
    if (!m) {
      m = { model: c.model, requests: 0, tokens_input: 0, tokens_output: 0, cache_creation_tokens: 0, cache_read_tokens: 0, tokens_total: 0 };
      byModel.set(c.model, m);
    }
    m.requests++;
    m.tokens_input += c.input;
    m.tokens_output += c.output;
    m.cache_creation_tokens += c.cacheCreation;
    m.cache_read_tokens += c.cacheRead;
    m.tokens_total += callTotal(c);
  }
  return [...byModel.values()].sort((a, b) => b.requests - a.requests || b.tokens_total - a.tokens_total);
}

/** 시간 버킷 합계(데이터 있는 시간만, 오름차순). 빈 시간 채우기는 호출처(metrics fillHourSlots) 몫. */
export function getTokenUsageHourly(db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null): TokenUsageHourRow[] {
  const byHour = new Map<number, TokenUsageHourRow>();
  for (const c of collectCalls(db, fromTs, toTs, scope)) {
    const h = Math.floor(c.timestamp / HOUR_MS) * HOUR_MS;
    const row = byHour.get(h) ?? { hour_ts: h, tokens: 0, requests: 0, estimated_tokens: 0 };
    const total = callTotal(c);
    row.tokens += total;
    row.requests++;
    if (c.estimated) row.estimated_tokens += total;
    byHour.set(h, row);
  }
  return [...byHour.values()].sort((a, b) => a.hour_ts - b.hour_ts);
}

/**
 * 캐시 적중률용 시간 버킷(데이터 있는 시간만, 오름차순) — getTokenUsageHourly 와 같은 호출 목록(프록시 실측 우선,
 * 프록시 기록이 없는 호출은 훅 추정·중복 제거, prompt 행 제외). 빈 시간 채우기·적중률 계산은 호출처(metrics cache-trend) 몫.
 */
export function getCacheUsageHourly(db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null): CacheUsageHourRow[] {
  const byHour = new Map<number, CacheUsageHourRow>();
  for (const c of collectCalls(db, fromTs, toTs, scope)) {
    const h = Math.floor(c.timestamp / HOUR_MS) * HOUR_MS;
    const row = byHour.get(h) ?? { hour_ts: h, tokens_input: 0, cache_read_tokens: 0, cache_creation_tokens: 0, estimated_requests: 0 };
    row.tokens_input += c.input;
    row.cache_read_tokens += c.cacheRead;
    row.cache_creation_tokens += c.cacheCreation;
    if (c.estimated) row.estimated_requests++;
    byHour.set(h, row);
  }
  return [...byHour.values()].sort((a, b) => a.hour_ts - b.hour_ts);
}

/** 캐시 적중률용 기간 합계. */
export interface CacheUsageTotals {
  tokens_input: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  /** 훅 추정(프록시 기록이 없는 호출)으로 센 호출이 섞였는가. */
  estimated: boolean;
}

/**
 * 캐시 적중률용 기간 합계 — getCacheUsageHourly 와 같은 호출 목록을 기간 경계(ms) 그대로 합한다.
 * 오른쪽 캐시 패널과 왼쪽 캐시 카드가 같은 기간이면 같은 값을 내게 하는 출처(ux-clarity D-9·D-21·X3).
 */
export function getCacheUsageTotals(
  db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null,
): CacheUsageTotals {
  const t: CacheUsageTotals = { tokens_input: 0, cache_read_tokens: 0, cache_creation_tokens: 0, estimated: false };
  for (const c of collectCalls(db, fromTs, toTs, scope)) {
    t.tokens_input += c.input;
    t.cache_read_tokens += c.cacheRead;
    t.cache_creation_tokens += c.cacheCreation;
    if (c.estimated) t.estimated = true;
  }
  return t;
}

/** 오늘 사용량과 평소 대비(GET /api/usage/today). */
export interface UsageToday {
  /** 오늘 자정(로컬)부터 지금까지 사용량(비용 무게, 소수 첫째 자리). */
  weight: number;
  /** 같은 범위의 토큰 4종 합(원 토큰 — 2차 글자). */
  tokens: number;
  /** 지난 14일 중 쓴 날의 "같은 시각까지 누적" 중앙값. 쓴 날이 7일 미만이면 null. */
  typical_weight: number | null;
  /** weight / typical_weight(소수 둘째 자리). typical 이 null 이거나 0 이면 null — 화면은 오늘 값만. */
  ratio: number | null;
  /** 지난 14일 중 쓴 날 수. */
  days_of_history: number;
  /** 계산 기준 시각(ms). */
  as_of: number;
  /** 오늘 시작(로컬 자정, ms). */
  day_start: number;
  /** 최근 14일 일별(오늘 포함, 오래된 순) — 홈 14일 막대. 쓰지 않은 날도 0 으로 칸이 있다. 오늘은 지금까지. */
  days: UsageDay[];
  /** 오늘 사용량이 큰 세션 3개(세션을 모르는 프록시 호출은 뺀다) — 홈 비싼 세션. */
  top_sessions: UsageTopSession[];
}

export interface UsageDay {
  day_start: number;
  weight: number;
  tokens: number;
  /** 그날 호출이 있었던 세션 수(세션을 모르는 호출은 세지 않는다). */
  sessions: number;
}

export interface UsageTopSession {
  session_id: string;
  weight: number;
  tokens: number;
}

/** 홈 14일 막대 칸 수(오늘 포함). */
const USAGE_CHART_DAYS = 14;
/** 홈 비싼 세션 수. */
const USAGE_TOP_SESSIONS = 3;

/**
 * 기간 안 사용량(비용 무게)이 큰 세션 — 홈 「비싼 세션」(5.2 4b-2, 컨펌 K3·B2). 기간 단추(오늘·7일·30일·전체·직접 지정)를 따른다.
 * 호출 목록은 다른 토큰 숫자와 같은 collectCalls, 무게는 오늘 사용량과 같은 usageWeight. 세션을 모르는 프록시 호출은 뺀다.
 * from/to 생략 = 보관 기록 전체. 무게 큰 순, 같으면 세션 id 순(순서가 흔들리지 않게).
 */
export function getTopUsageSessions(
  db: Database,
  range: { fromTs?: number; toTs?: number } = {},
  limit: number = USAGE_TOP_SESSIONS,
  scope: ProjectScope | null = null,
): UsageTopSession[] {
  return [...sumBySession(collectCalls(db, range.fromTs, range.toTs, scope)).entries()]
    .filter(([, v]) => v.weight > 0)
    .sort((a, b) => b[1].weight - a[1].weight || (a[0] < b[0] ? -1 : 1))
    .slice(0, limit)
    .map(([id, v]) => ({ session_id: id, weight: round(v.weight, 1), tokens: v.tokens }));
}

/**
 * 세션별 사용량(비용 무게, 보관 기록 전체) — 세션 목록 「사용량」 칸(5.2, 기획 D3 「1차 숫자는 비용 무게」).
 * 홈 「비싼 세션」 의 기간 없는 값과 같은 규칙(toCalls + usageWeight, 같은 반올림)이라 같은 세션이면 숫자가 같다.
 * 넘긴 세션의 행만 한 번에 읽는다. 호출이 없는 세션은 0.
 */
export function getSessionUsageWeights(db: Database, sessionIds: Iterable<string>): Map<string, number> {
  const ids = [...sessionIds];
  const sums = sumBySession(scanSessionCalls(db, ids));
  const out = new Map<string, number>();
  for (const id of ids) out.set(id, round(sums.get(id)?.weight ?? 0, 1));
  return out;
}

/** 호출 목록 → 세션별 무게·토큰 합. 세션을 모르는 프록시 호출은 뺀다. */
function sumBySession(calls: UsageCall[]): Map<string, { weight: number; tokens: number }> {
  const bySession = new Map<string, { weight: number; tokens: number }>();
  for (const c of calls) {
    if (!c.sessionId) continue;
    const s = bySession.get(c.sessionId) ?? { weight: 0, tokens: 0 };
    s.weight += usageWeight(c);
    s.tokens += callTotal(c);
    bySession.set(c.sessionId, s);
  }
  return bySession;
}


/** 평소 비교에 쓰는 지난 날 수. */
const USAGE_TODAY_DAYS = 14;
/** 쓴 날이 이보다 적으면 평소와 비교하지 않는다(ADR-002 CON-007). */
const USAGE_TODAY_MIN_DAYS = 7;

/** 서버가 도는 Mac 의 로컬 자정(ms). 서버·화면·메뉴 막대가 같은 기기라 로컬 시간대가 사용자 시간대다. */
function localDayStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const round = (n: number, digits: number): number => Math.round(n * 10 ** digits) / 10 ** digits;

/**
 * 오늘 사용량과 평소 대비 — 홈 "오늘" 카드·메뉴 막대 ③ "오늘 평소의 1.3배" 의 단일 출처(ADR-002 결정 3).
 *
 * 평소 = 지난 14일 중 쓴 날(그날 하루 사용량 > 0)들의 "자정부터 지금과 같은 시각까지" 누적 사용량의 중앙값.
 *   하루 전체 평균과 비교하면 아침에 열 때 늘 "평소보다 적음" 이 되므로 같은 시각까지만 잰다.
 *   평균이 아니라 중앙값 — 하루 크게 쓴 날 하나가 평소를 끌어올리지 않게.
 *   "지금과 같은 시각" 은 자정부터 지난 시간(ms)으로 잰다. 일광 절약 시간이 바뀌는 날은 한 시간 어긋난다.
 * 호출 목록은 다른 토큰 숫자와 같은 collectCalls(프록시 실측 + 훅 추정, 중복 제거)다.
 */
/** 지난 날 하루치 — 하루 합계와 "자정부터 지난 시간 → 누적 사용량" 곡선(같은 시각까지 비교용). */
interface PastDay {
  full: number;
  tokens: number;
  sessions: number;
  /** 자정부터 지난 시간(ms), 오름차순. */
  offs: number[];
  /** offs[i] 까지의 누적 사용량. */
  cum: number[];
}

/**
 * 지난 날(어제까지) 메모 — DB 연결마다 오늘 날짜로 묶어 1시간 들고 있다(회의 M7).
 * 왜: 공유 호출 목록(collectCalls)은 5초·쓰기마다 만료라, 60초마다 묻는 메뉴 막대가 부를 때마다 14일을 다시 읽었다
 *   (운영 사본 실측 약 350ms). 지난 날은 바뀌지 않으니(늦게 들어온 백필만 예외 — 1시간 안에 반영) 한 번 만들어 쓰고
 *   오늘만 매번 센다.
 */
const PAST_TTL_MS = HOUR_MS;
const pastMemo = new WeakMap<Database, Map<string, { dayStart: number; builtAt: number; days: Map<number, PastDay> }>>();

function pastDays(db: Database, dayStart: number, from: number, now: number, scope: ProjectScope | null): Map<number, PastDay> {
  // 프로젝트마다 따로 둔다(범위 없음 = '').
  const byScope = pastMemo.get(db) ?? new Map();
  pastMemo.set(db, byScope);
  const memoKey = scope?.project ?? '';
  const memo = byScope.get(memoKey);
  if (memo && memo.dayStart === dayStart && now - memo.builtAt < PAST_TTL_MS) return memo.days;
  const acc = new Map<number, { full: number; tokens: number; sessions: Set<string>; pts: Array<[number, number]> }>();
  for (const c of collectCalls(db, from, dayStart - 1, scope)) {
    const start = localDayStart(c.timestamp);
    const d = acc.get(start) ?? { full: 0, tokens: 0, sessions: new Set<string>(), pts: [] };
    const w = usageWeight(c);
    d.full += w;
    d.tokens += callTotal(c);
    if (c.sessionId) d.sessions.add(c.sessionId);
    d.pts.push([c.timestamp - start, w]);
    acc.set(start, d);
  }
  const days = new Map<number, PastDay>();
  for (const [start, d] of acc) {
    d.pts.sort((a, b) => a[0] - b[0]);
    let run = 0;
    const offs: number[] = [];
    const cum: number[] = [];
    for (const [off, w] of d.pts) { run += w; offs.push(off); cum.push(run); }
    days.set(start, { full: d.full, tokens: d.tokens, sessions: d.sessions.size, offs, cum });
  }
  byScope.set(memoKey, { dayStart, builtAt: now, days });
  return days;
}

/** 자정부터 elapsed 까지의 누적 사용량(이진 탐색). */
function upTo(day: PastDay, elapsed: number): number {
  let lo = 0;
  let hi = day.offs.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (day.offs[mid] <= elapsed) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans < 0 ? 0 : day.cum[ans];
}

/**
 * 오늘 사용량과 평소 대비 — 홈 "오늘" 카드·메뉴 막대 ③ "오늘 평소의 1.3배" 의 단일 출처(ADR-002 결정 3).
 *
 * 평소 = 지난 14일 중 쓴 날(그날 하루 사용량 > 0)들의 "자정부터 지금과 같은 시각까지" 누적 사용량의 중앙값.
 *   하루 전체 평균과 비교하면 아침에 열 때 늘 "평소보다 적음" 이 되므로 같은 시각까지만 잰다.
 *   평균이 아니라 중앙값 — 하루 크게 쓴 날 하나가 평소를 끌어올리지 않게.
 *   "지금과 같은 시각" 은 자정부터 지난 시간(ms)으로 잰다. 일광 절약 시간이 바뀌는 날은 한 시간 어긋난다.
 * 호출 목록은 다른 토큰 숫자와 같은 collectCalls(프록시 실측 + 훅 추정, 중복 제거)다. 지난 날은 메모(pastDays).
 * 함께 주는 것: 최근 14일 일별(days, 홈 14일 막대), 오늘 사용량 큰 세션 3개(top_sessions, 홈 비싼 세션).
 * scope 가 있으면 그 프로젝트 세션의 호출만 센다(홈 프로젝트 필터 — 세션을 모르는 프록시 호출은 빠진다).
 */
export function getUsageToday(db: Database, now: number = Date.now(), scope: ProjectScope | null = null): UsageToday {
  const dayStart = localDayStart(now);
  const elapsed = now - dayStart;
  const from = new Date(dayStart);
  from.setDate(from.getDate() - USAGE_TODAY_DAYS);

  // 오늘 — 매번 센다. 공유 목록(collectCalls)은 5초 만료라 60초 폴링에서는 늘 다시 만들고, 그때 범위를 49시간으로
  //   넓혀 읽는다(실측 약 150ms). 오늘은 공유할 이유가 없어 오늘 자정부터만 직접 읽는다.
  let weight = 0;
  let tokens = 0;
  const todaySessions = new Set<string>();
  const todayBySession = new Map<string, { weight: number; tokens: number }>();
  for (const c of toCalls(scanRows(db, dayStart, now))) {
    if (!inScope(scope, c.sessionId)) continue;
    const w = usageWeight(c);
    const total = callTotal(c);
    weight += w;
    tokens += total;
    if (c.sessionId) {
      todaySessions.add(c.sessionId);
      const s = todayBySession.get(c.sessionId) ?? { weight: 0, tokens: 0 };
      s.weight += w;
      s.tokens += total;
      todayBySession.set(c.sessionId, s);
    }
  }

  const past = pastDays(db, dayStart, from.getTime(), now, scope);
  const used = [...past.values()].filter((d) => d.full > 0);
  const typical = used.length >= USAGE_TODAY_MIN_DAYS ? round(median(used.map((d) => upTo(d, elapsed))), 1) : null;

  // 14칸 — 날짜는 Date 로 하루씩 거슬러 간다(일광 절약 시간 날도 로컬 자정이 맞게).
  const days: UsageDay[] = [];
  for (let i = USAGE_CHART_DAYS - 1; i >= 1; i--) {
    const d = new Date(dayStart);
    d.setDate(d.getDate() - i);
    const v = past.get(d.getTime());
    days.push({ day_start: d.getTime(), weight: round(v?.full ?? 0, 1), tokens: v?.tokens ?? 0, sessions: v?.sessions ?? 0 });
  }
  days.push({ day_start: dayStart, weight: round(weight, 1), tokens, sessions: todaySessions.size });

  const topSessions = [...todayBySession.entries()]
    .sort((a, b) => b[1].weight - a[1].weight)
    .slice(0, USAGE_TOP_SESSIONS)
    .map(([id, v]) => ({ session_id: id, weight: round(v.weight, 1), tokens: v.tokens }));

  return {
    weight: round(weight, 1),
    tokens,
    typical_weight: typical,
    ratio: typical ? round(weight / typical, 2) : null,
    days_of_history: used.length,
    as_of: now,
    day_start: dayStart,
    days,
    top_sessions: topSessions,
  };
}
