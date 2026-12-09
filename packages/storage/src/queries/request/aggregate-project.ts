/**
 * aggregate-project — 시간 단위 요약 표(stats_hourly)를 쓰는 집계의 "한 프로젝트" 판 (프로젝트 선택 전체 적용).
 *
 * 책임: getRequestStats·getRequestStatsByType·getCacheStats 가 scope 를 받으면 여기로 온다. stats_hourly 에는
 *  프로젝트 축이 없어서 같은 값을 원본 requests(Hot SQL) + 보관 원행(JS)에서 범위 세션만 골라 다시 센다.
 *
 * stats_hourly 와 같은 행을 세도록 맞춘 규칙(migrations 028·030 트리거):
 *  - type 이 있고 진행 중(pre_tool) 이 아닌 행. 보관 원행은 loadArchivedRequestRows 가 이미 진행 중 행을 뺀다.
 *  - high_* 는 tokens_confidence='high' 행만, duration 평균은 duration_ms > 0 행만.
 * 차이: 요약 표는 시(hour) 단위로 기간을 자르고 여기는 ms 그대로 자른다 — 범위 경계 시간의 일부만큼 다를 수 있다.
 *
 * 의존성: project-scope(scopeSql·inScope), read.loadArchivedRequestRows.
 * 호출 흐름: aggregate-general.getRequestStats/getRequestStatsByType, aggregate-cache.getCacheStats (scope 있을 때만).
 */

import type { Database } from 'bun:sqlite';
import { inScope, scopeSql, type ProjectScope } from '../project-scope';
import { loadArchivedRequestRows } from './read';

/** 범위 행 한 줄 — 집계에 쓰는 열만. */
interface ScopedRow {
  type: string;
  event_type: string | null;
  tokens_input: number;
  tokens_output: number;
  tokens_total: number;
  tokens_confidence: string | null;
  duration_ms: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
}

/** 범위 세션의 집계 대상 행(Hot + 보관). 진행 중(pre_tool)·type 없는 행 제외. */
function scopedRows(db: Database, scope: ProjectScope, fromTs?: number, toTs?: number): ScopedRow[] {
  const sc = scopeSql(scope);
  const conds = ['type IS NOT NULL', "(event_type IS NULL OR event_type != 'pre_tool')", sc.sql];
  const params: (number | string)[] = [...sc.params];
  if (fromTs !== undefined) { conds.push('timestamp >= ?'); params.push(fromTs); }
  if (toTs !== undefined) { conds.push('timestamp <= ?'); params.push(toTs); }
  const hot = db.query(`
    SELECT type, event_type,
           COALESCE(tokens_input, 0) AS tokens_input, COALESCE(tokens_output, 0) AS tokens_output,
           COALESCE(tokens_total, 0) AS tokens_total, tokens_confidence, COALESCE(duration_ms, 0) AS duration_ms,
           COALESCE(cache_read_tokens, 0) AS cache_read_tokens, COALESCE(cache_creation_tokens, 0) AS cache_creation_tokens
    FROM requests
    WHERE ${conds.join(' AND ')}
  `).all(...params) as ScopedRow[];
  const archived: ScopedRow[] = [];
  for (const r of loadArchivedRequestRows(db, { fromTs, toTs })) {
    if (!r.type || !inScope(scope, r.session_id)) continue;
    archived.push({
      type: r.type,
      event_type: r.event_type ?? null,
      tokens_input: r.tokens_input ?? 0,
      tokens_output: r.tokens_output ?? 0,
      tokens_total: r.tokens_total ?? 0,
      tokens_confidence: r.tokens_confidence ?? null,
      duration_ms: r.duration_ms ?? 0,
      cache_read_tokens: r.cache_read_tokens ?? 0,
      cache_creation_tokens: r.cache_creation_tokens ?? 0,
    });
  }
  return [...hot, ...archived];
}

/** getRequestStats 와 같은 모양 — 도구 완료 행(event_type 없음 또는 'tool')만. */
export function scopedRequestStats(db: Database, scope: ProjectScope, fromTs?: number, toTs?: number) {
  let total = 0, hi = 0, ho = 0, ht = 0, hc = 0, dsum = 0, dcount = 0;
  for (const r of scopedRows(db, scope, fromTs, toTs)) {
    if (r.event_type != null && r.event_type !== 'tool') continue;
    total++;
    if (r.tokens_confidence === 'high') { hi += r.tokens_input; ho += r.tokens_output; ht += r.tokens_total; hc++; }
    if (r.duration_ms > 0) { dsum += r.duration_ms; dcount++; }
  }
  return {
    total_requests: total,
    total_tokens_input: hi,
    total_tokens_output: ho,
    total_tokens: ht,
    avg_tokens_per_request: hc > 0 ? ht / hc : 0,
    avg_duration_ms: dcount > 0 ? dsum / dcount : 0,
  };
}

/** getRequestStatsByType 와 같은 모양 — 토큰 많은 순. */
export function scopedTypeStats(db: Database, scope: ProjectScope, fromTs?: number, toTs?: number) {
  const by = new Map<string, { count: number; total_tokens: number }>();
  for (const r of scopedRows(db, scope, fromTs, toTs)) {
    const g = by.get(r.type) ?? { count: 0, total_tokens: 0 };
    g.count++;
    g.total_tokens += r.tokens_total;
    by.set(r.type, g);
  }
  return [...by.entries()]
    .map(([type, g]) => ({ type, count: g.count, total_tokens: g.total_tokens, avg_tokens: g.count > 0 ? g.total_tokens / g.count : 0 }))
    .sort((a, b) => b.total_tokens - a.total_tokens);
}

/** getCacheStats 의 입력 합계 — prompt·tool_call·response 행. */
export function scopedCacheTotals(db: Database, scope: ProjectScope, fromTs?: number, toTs?: number) {
  const t = { tokens_input: 0, cache_creation_tokens: 0, cache_read_tokens: 0 };
  for (const r of scopedRows(db, scope, fromTs, toTs)) {
    if (r.type !== 'prompt' && r.type !== 'tool_call' && r.type !== 'response') continue;
    t.tokens_input += r.tokens_input;
    t.cache_creation_tokens += r.cache_creation_tokens;
    t.cache_read_tokens += r.cache_read_tokens;
  }
  return t;
}
