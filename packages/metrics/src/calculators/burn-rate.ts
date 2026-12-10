/**
 * Burn Rate 계산기 — 24h × 1h 버킷 + 어제 동시각 비교.
 *
 * @description
 *   srp-redesign Phase 3: server/metrics.ts(561줄) 분해 결과.
 *   변경 이유: "Burn Rate 알고리즘·비교 윈도우 정책 변경".
 *
 *   left-panel-observability-revamp ADR-003 기반.
 *   storage 계층(getTokenUsageHourly)이 1h 버킷 raw 데이터를 반환하면,
 *   이 계산기가 (1) 빈 슬롯 채움 (2) 어제 동시각 비교 (3) delta% 계산을 담당.
 *
 *   ux-clarity A6: 토큰 = 프록시 실측 API 호출 기준, 캐시 포함 전체(상단 '토큰'과 같은 정의).
 *   프록시를 거치지 않은 세션의 훅 추정 몫은 estimated·estimated_tokens 로 알린다.
 */

import type { Database } from 'bun:sqlite';
import { getTokenUsageHourly, type ProjectScope } from '@spyglass/storage';
import { fillHourSlots, periodStartMs, type TimeWindow } from '../_shared';

export interface BurnRatePayload {
  buckets: Array<{ hour_ts: number; tokens: number; requests: number }>;
  current_total: number;
  yesterday_same_window: number;
  delta_pct: number | null;
  /** 오늘 윈도우 중 훅 추정으로 센 토큰(프록시를 거치지 않은 세션 몫). */
  estimated_tokens: number;
  /** 추정이 섞였으면 true — 카드에 '추정' 표시. */
  estimated: boolean;
}

/** scope 가 있으면 그 프로젝트 세션의 호출만(?project=, 프로젝트 선택 전체 적용). */
export function computeBurnRate(db: Database, window: TimeWindow, scope?: ProjectScope | null): BurnRatePayload {
  const now = Date.now();
  const toMs   = window.to   ?? now;
  // from 이 없으면('전체') 보관 기간 전체 — periodStartMs.
  const todayRaw = getTokenUsageHourly(db, window.from, toMs, scope);
  const fromMs = periodStartMs(window, todayRaw, toMs);
  const spanMs = toMs - fromMs;

  const buckets: BurnRatePayload['buckets'] = fillHourSlots(todayRaw, fromMs, toMs, (hour_ts, r) => ({
    hour_ts,
    tokens: r?.tokens ?? 0,
    requests: r?.requests ?? 0,
  }));

  const current_total = buckets.reduce((s, b) => s + b.tokens, 0);
  const estimated_tokens = todayRaw.reduce((s, r) => s + r.estimated_tokens, 0);

  // 어제 동시각 윈도우 (정확히 24h 이전)
  const yFrom = fromMs - 24 * 3_600_000;
  const yTo   = toMs   - 24 * 3_600_000;
  // 동일 spanMs 보장 (윈도우가 24h 미만이어도 같은 길이)
  if (yFrom + spanMs !== yTo) {
    // no-op: 안전하게 yFrom..yFrom+spanMs 사용
  }
  // '전체' 에는 '어제 같은 시간' 이 없다 — 비교하지 않는다(delta_pct null).
  const yesterday_same_window = window.from === undefined
    ? 0
    : getTokenUsageHourly(db, yFrom, yTo, scope).reduce((s, r) => s + r.tokens, 0);

  let delta_pct: number | null = null;
  if (yesterday_same_window > 0) {
    delta_pct = Math.round(
      ((current_total - yesterday_same_window) / yesterday_same_window) * 1000
    ) / 10;
  } else if (current_total > 0) {
    delta_pct = null; // 어제 0 → 비교 의미 없음
  }

  return { buckets, current_total, yesterday_same_window, delta_pct, estimated_tokens, estimated: estimated_tokens > 0 };
}
