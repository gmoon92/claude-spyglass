/**
 * 토큰 사용량 — 대시보드 '요청·토큰'·24시간 토큰 카드의 단일 출처 (ux-clarity A6).
 *
 * @description
 *   정의(사용자 결정):
 *    - 요청 = 모델 API 호출 수. 토큰 = 입력 + 출력 + 캐시 쓰기 + 캐시 읽기(캐시 포함 전체).
 *    - 프록시를 거친 세션은 proxy_requests(API 호출 1건 = 1행, 실측)를 쓴다.
 *    - 프록시 기록이 없는 세션은 훅 행(requests)으로 추정하고 `estimated_*` 로 따로 알린다.
 *
 *   훅 추정 규칙(예전 집계가 틀린 이유를 피한다):
 *    - transcript 는 한 API 응답의 블록마다 같은 usage 를 반복해 적는다. 그래서 병렬 도구 행들이 같은 usage 를
 *      갖는다 → api_request_id(message id)가 같으면 한 번만 센다. id 가 없는 행은 행마다 1건.
 *    - prompt 행 usage 는 UserPromptSubmit 시점 transcript 의 마지막 assistant 값(= 직전 턴 마지막 호출)이라
 *      그 프롬프트의 값이 아니고, 직전 response 행과 겹친다 → 제외한다.
 *    - pre_tool(진행 중) 행은 usage 가 0 이라 제외한다.
 *
 *   의존성: requests(Hot) + archive 원행(loadArchivedRequestRows), proxy_requests(보관 이주 대상 아님 — 원행 유지).
 *
 *   호출 흐름:
 *    - server routes/dashboard.ts → summary.totalRequests·totalTokens·tokensEstimated
 *    - metrics calculators/burn-rate.ts → 좌하단 24시간 토큰 카드(시간 버킷)
 *    - metrics calculators/cache-trend.ts → 캐시 적중률 카드(getCacheUsageHourly — 같은 호출 목록의 입력·캐시 토큰)
 */

import type { Database } from 'bun:sqlite';
import { loadArchivedRequestRows } from './read';
import { inScope, type ProjectScope } from '../project-scope';

/** 기간 합계. */
export interface TokenUsageTotals {
  /** 모델 API 호출 수(프록시 행 수 + 훅 추정 고유 응답 수). */
  requests: number;
  tokens_input: number;
  tokens_output: number;
  cache_creation_tokens: number;
  cache_read_tokens: number;
  /** 입력 + 출력 + 캐시 쓰기 + 캐시 읽기. */
  tokens_total: number;
  /** 훅 추정으로 센 호출 수·토큰(프록시를 거치지 않은 세션 몫). */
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
  /** 이 시간의 호출 중 훅 추정(프록시 없는 세션)으로 센 수. */
  estimated_requests: number;
}

/** 집계 입력 1건 — API 호출 하나. */
interface UsageCall {
  timestamp: number;
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
  estimated: boolean;
}

const HOUR_MS = 3_600_000;

function rangeClause(col: string, fromTs?: number, toTs?: number): { sql: string; params: number[] } {
  const conds: string[] = [];
  const params: number[] = [];
  if (fromTs !== undefined) { conds.push(`${col} >= ?`); params.push(fromTs); }
  if (toTs !== undefined) { conds.push(`${col} <= ?`); params.push(toTs); }
  return { sql: conds.length ? conds.join(' AND ') : '1=1', params };
}

/** 기간 안의 API 호출 목록 — 프록시 실측 + 프록시 없는 세션의 훅 추정(중복 제거). */
function collectCalls(db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null): UsageCall[] {
  const pr = rangeClause('timestamp', fromTs, toTs);
  const proxyRows = db.query(`
    SELECT session_id, timestamp,
           COALESCE(tokens_input, 0) AS i, COALESCE(tokens_output, 0) AS o,
           COALESCE(cache_creation_tokens, 0) AS cc, COALESCE(cache_read_tokens, 0) AS cr
    FROM proxy_requests
    WHERE ${pr.sql}
  `).all(...pr.params) as Array<{ session_id: string | null; timestamp: number; i: number; o: number; cc: number; cr: number }>;

  const calls: UsageCall[] = [];
  const proxied = new Set<string>();
  for (const r of proxyRows) {
    // 프로젝트 범위 — 세션을 모르는 프록시 행은 어느 프로젝트인지 몰라 뺀다.
    if (!inScope(scope, r.session_id)) continue;
    if (r.session_id) proxied.add(r.session_id);
    calls.push({ timestamp: r.timestamp, input: r.i, output: r.o, cacheCreation: r.cc, cacheRead: r.cr, estimated: false });
  }

  const hr = rangeClause('timestamp', fromTs, toTs);
  const hot = db.query(`
    SELECT id, session_id, timestamp, api_request_id,
           tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens
    FROM requests
    WHERE event_type IN ('tool', 'assistant_response') AND ${hr.sql}
  `).all(...hr.params) as Array<{
    id: string; session_id: string; timestamp: number; api_request_id: string | null;
    tokens_input: number | null; tokens_output: number | null;
    cache_creation_tokens: number | null; cache_read_tokens: number | null;
  }>;
  const archived = loadArchivedRequestRows(db, { fromTs, toTs })
    .filter((r) => r.event_type === 'tool' || r.event_type === 'assistant_response');

  const seen = new Set<string>();
  for (const r of [...hot, ...(archived as unknown as typeof hot)]) {
    if (proxied.has(r.session_id) || !inScope(scope, r.session_id)) continue;
    const key = r.api_request_id ? `${r.session_id}|${r.api_request_id}` : `row|${r.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    calls.push({
      timestamp: r.timestamp,
      input: r.tokens_input ?? 0,
      output: r.tokens_output ?? 0,
      cacheCreation: r.cache_creation_tokens ?? 0,
      cacheRead: r.cache_read_tokens ?? 0,
      estimated: true,
    });
  }
  return calls;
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
 * 프록시 없는 세션은 훅 추정·중복 제거, prompt 행 제외). 빈 시간 채우기·적중률 계산은 호출처(metrics cache-trend) 몫.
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
