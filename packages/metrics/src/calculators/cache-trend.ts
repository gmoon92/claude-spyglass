/**
 * Cache Trend 계산기 — 24h × 1h 버킷 hit_rate + 절감 토큰 합.
 *
 * @description
 *   srp-redesign Phase 3: server/metrics.ts(561줄) 분해 결과.
 *   변경 이유: "Cache Trend 알고리즘 변경 (hit_rate 정의·null 처리·집계 단위)".
 *
 *   데이터 기준(ux-clarity A6 과 같은 단일 출처): storage getCacheUsageHourly — 프록시 실측 우선,
 *   프록시 기록이 없는 세션은 훅 추정(같은 API 응답은 한 번). prompt 행은 세지 않는다(직전 턴 값).
 *   예전에는 stats_hourly 의 type='prompt' 행만 세어 직전 턴 값으로 적중률·절감을 냈다.
 *   hit_rate = cache_read / (tokens_input + cache_creation + cache_read) — 전체 입력 중 캐시에서 읽은 비율.
 *     캐시 쓰기를 빼면 늘 99.9%대라 정보가 없었다(2026-12-09 결정). savings_tokens = cache_read.
 *   estimated: 창 안에 훅 추정이 섞였으면 true — 화면이 '추정' 을 붙인다.
 *
 *   흐름: getCacheUsageHourly raw → fillHourSlots → 마지막 valid hit_rate 추출.
 */

import type { Database } from 'bun:sqlite';
import { getCacheUsageHourly } from '@spyglass/storage';
import { fillHourSlots, type TimeWindow } from '../_shared';

export interface CacheTrendPayload {
  buckets: Array<{ hour_ts: number; hit_rate: number | null; savings_tokens: number }>;
  hit_rate_now: number | null;
  savings_tokens_total: number;
  /** 프록시를 거치지 않은 세션의 훅 추정이 섞였는가. */
  estimated: boolean;
}

export function computeCacheTrend(db: Database, window: TimeWindow): CacheTrendPayload {
  const now = Date.now();
  const toMs   = window.to   ?? now;
  const fromMs = window.from ?? (toMs - 24 * 3_600_000);

  const raw = getCacheUsageHourly(db, fromMs, toMs).map((r) => {
    const denom = r.tokens_input + r.cache_creation_tokens + r.cache_read_tokens;
    const hit = denom > 0 ? r.cache_read_tokens / denom : null;
    return {
      hour_ts: r.hour_ts,
      hit_rate: hit !== null ? Math.round(hit * 10_000) / 10_000 : null,
      savings_tokens: r.cache_read_tokens,
      estimated: r.estimated_requests > 0,
    };
  });
  const buckets: CacheTrendPayload['buckets'] = fillHourSlots(raw, fromMs, toMs, (hour_ts, r) => ({
    hour_ts,
    hit_rate: r?.hit_rate ?? null,
    savings_tokens: r?.savings_tokens ?? 0,
  }));

  // 마지막 valid hit_rate (= 최신)
  let hit_rate_now: number | null = null;
  for (let i = buckets.length - 1; i >= 0; i--) {
    if (buckets[i].hit_rate !== null) { hit_rate_now = buckets[i].hit_rate; break; }
  }
  const savings_tokens_total = buckets.reduce((s, b) => s + b.savings_tokens, 0);

  return { buckets, hit_rate_now, savings_tokens_total, estimated: raw.some((r) => r.estimated) };
}
