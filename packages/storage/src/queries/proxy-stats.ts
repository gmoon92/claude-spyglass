/**
 * 프록시 기록의 시간 합계 통계 함수 (proxy-hourly ADR-001~005).
 *
 * 데이터 소스: usage_by_session_hour 의 프록시 기록(estimated = 0, usage/usage-rows.ts). 훅으로 센 호출에는 응답 시간·오류·비용이 없다.
 * 책임: 응답 시간·비용·에러·스트리밍 비율을 단일 호출로 제공
 */
import type { Database } from 'bun:sqlite';
import { HOUR_MS, hourOf } from './usage/api-calls';
import { usageCells } from './usage/usage-rows';

export interface ProxyHourlyStats {
  /** 전체 proxy 요청 수 */
  total_requests: number;
  /** 에러 응답 수 (status >= 400 또는 error_type 채워짐) */
  error_count: number;
  /** 스트리밍 응답 수 (is_stream=1) */
  stream_count: number;
  /** 에러율 0~1 */
  error_rate: number;
  /** 스트리밍 비율 0~1 */
  stream_rate: number;
  /** 토큰 합계 */
  total_tokens_input: number;
  total_tokens_output: number;
  total_cache_creation_tokens: number;
  total_cache_read_tokens: number;
  /** 평균 응답시간 ms (NULL 제외 모든 행) */
  avg_response_time_ms: number;
  /** 평균 TTFT ms (NULL 제외 모든 행) */
  avg_first_token_ms: number;
  /** 누적 비용 USD (소수점 6자리 반올림) */
  total_cost_usd: number;
}

export interface ProxyHourlyStatsByModel {
  model: string;
  request_count: number;
  error_count: number;
  stream_count: number;
  total_tokens_input: number;
  total_tokens_output: number;
  avg_response_time_ms: number;
  avg_first_token_ms: number;
  total_cost_usd: number;
}

interface RawProxyAgg {
  total_requests: number;
  error_count: number;
  stream_count: number;
  total_tokens_input: number;
  total_tokens_output: number;
  total_cache_creation_tokens: number;
  total_cache_read_tokens: number;
  response_time_ms_sum: number;
  response_time_ms_count: number;
  first_token_ms_sum: number;
  first_token_ms_count: number;
  cost_usd_sum: number;
}

const SUMS = `
      COALESCE(SUM(calls), 0)                  AS total_requests,
      COALESCE(SUM(errors), 0)                 AS error_count,
      COALESCE(SUM(streams), 0)                AS stream_count,
      COALESCE(SUM(tokens_input), 0)           AS total_tokens_input,
      COALESCE(SUM(tokens_output), 0)          AS total_tokens_output,
      COALESCE(SUM(cache_creation_tokens), 0)  AS total_cache_creation_tokens,
      COALESCE(SUM(cache_read_tokens), 0)      AS total_cache_read_tokens,
      COALESCE(SUM(response_ms_sum), 0)        AS response_time_ms_sum,
      COALESCE(SUM(response_ms_count), 0)      AS response_time_ms_count,
      COALESCE(SUM(first_token_ms_sum), 0)     AS first_token_ms_sum,
      COALESCE(SUM(first_token_ms_count), 0)   AS first_token_ms_count,
      COALESCE(SUM(cost_usd), 0.0)             AS cost_usd_sum`;

/** 기간(앞뒤 시간을 통째로)의 프록시 칸을 더한다. */
function sumProxyCells(db: Database, columns: string, tail: string, fromTs?: number, toTs?: number): RawProxyAgg[] {
  const read = db.transaction(() => {
    const cells = usageCells(db, { fromTs, toTs });
    return db.query(`SELECT ${columns} FROM ${cells.sql} WHERE estimated = 0 AND hour >= ? AND hour < ? ${tail}`)
      .all(cells.param, fromTs === undefined ? 0 : hourOf(fromTs), toTs === undefined ? Number.MAX_SAFE_INTEGER : hourOf(toTs) + HOUR_MS) as RawProxyAgg[];
  });
  return read();
}

/**
 * 프록시 요청 전체 통계 (대시보드 헤더용).
 * fromTs/toTs 미지정 시 전체 기간.
 */
export function getProxyHourlyStats(db: Database, fromTs?: number, toTs?: number): ProxyHourlyStats {
  const [row] = sumProxyCells(db, SUMS, '', fromTs, toTs);

  const errorRate = row.total_requests > 0 ? row.error_count / row.total_requests : 0;
  const streamRate = row.total_requests > 0 ? row.stream_count / row.total_requests : 0;
  const avgResponseTime = row.response_time_ms_count > 0
    ? row.response_time_ms_sum / row.response_time_ms_count
    : 0;
  const avgFirstToken = row.first_token_ms_count > 0
    ? row.first_token_ms_sum / row.first_token_ms_count
    : 0;

  return {
    total_requests: row.total_requests,
    error_count: row.error_count,
    stream_count: row.stream_count,
    error_rate: Math.round(errorRate * 10_000) / 10_000,
    stream_rate: Math.round(streamRate * 10_000) / 10_000,
    total_tokens_input: row.total_tokens_input,
    total_tokens_output: row.total_tokens_output,
    total_cache_creation_tokens: row.total_cache_creation_tokens,
    total_cache_read_tokens: row.total_cache_read_tokens,
    avg_response_time_ms: Math.round(avgResponseTime * 100) / 100,
    avg_first_token_ms: Math.round(avgFirstToken * 100) / 100,
    total_cost_usd: Math.round(row.cost_usd_sum * 1_000_000) / 1_000_000,
  };
}

/**
 * 모델별 프록시 통계 (GROUP BY model).
 */
export function getProxyHourlyStatsByModel(
  db: Database,
  fromTs?: number,
  toTs?: number
): ProxyHourlyStatsByModel[] {
  const rows = sumProxyCells(db, `model, ${SUMS}`, 'GROUP BY model HAVING SUM(calls) > 0 ORDER BY total_requests DESC', fromTs, toTs) as Array<RawProxyAgg & { model: string }>;

  return rows.map((r) => ({
    model: r.model,
    request_count: r.total_requests,
    error_count: r.error_count,
    stream_count: r.stream_count,
    total_tokens_input: r.total_tokens_input,
    total_tokens_output: r.total_tokens_output,
    avg_response_time_ms:
      r.response_time_ms_count > 0
        ? Math.round((r.response_time_ms_sum / r.response_time_ms_count) * 100) / 100
        : 0,
    avg_first_token_ms:
      r.first_token_ms_count > 0
        ? Math.round((r.first_token_ms_sum / r.first_token_ms_count) * 100) / 100
        : 0,
    total_cost_usd: Math.round(r.cost_usd_sum * 1_000_000) / 1_000_000,
  }));
}
