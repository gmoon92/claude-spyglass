/**
 * features/dashboard/cache-stats.ts — Cache Intelligence Panel 순수 로직 (P3-09)
 *
 * 원본: assets/js/cache-panel.js.
 *  - computeSessionCacheStats: 세션 내 모든 LLM 호출 합산 hit-rate(서버 aggregate-cache.ts SSoT). 순수.
 *  - renderCachePanel 의 "표시 산술"(hit% 라벨 경계 >99/<1, 톤 클래스, creation/read 비율)을
 *    뷰모델로 추출한다(원본은 getElementById+style.width 직접 변형 → CachePanel.tsx 가 JSX 로).
 *
 * @module features/dashboard/cache-stats
 */

import { hitRateTone, HIT_RATE_DS_TONE, type HitRateTone } from './hit-rate-tone';

/** 캐시 패널 막대 클래스(cache-panel.css .cache-bar-fill.is-*) — 톤은 공용 hitRateTone. */
const PANEL_TONE_CLS: Record<HitRateTone, string> = { good: 'is-high', warn: 'is-mid', bad: 'is-low' };

/** 세션 요청 1건(필요 필드만). 원본 _detailAllRequests 항목. */
export interface CacheRequestLike {
  event_type?: string;
  type?: string;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
  tokens_input?: number;
}

/** renderCachePanel 입력 형태. */
export interface CacheStats {
  hitRate: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  /** 세션 계산(computeSessionCacheStats)에만 있다 — 전체 /api/stats/cache 응답에는 없다. */
  totalInputTokens?: number;
}

/**
 * 적중률을 말할 근거가 있는가 — 캐시 읽기·쓰기·일반 입력 토큰이 하나라도 있다.
 * 없으면 적중률 '0%' 는 측정값이 아니라 분모 0 이다(5.0.0 빈 DB 대조 E2: '기록 없음' 으로 보인다).
 */
export function hasCacheRecords(data: CacheStats): boolean {
  return (data.cacheReadTokens || 0) + (data.cacheCreationTokens || 0) + (data.totalInputTokens || 0) > 0;
}

/**
 * 세션 cache stats — prompt/tool_call/response 합산(pre_tool 제외).
 * 분모 = input + cache_read + cache_creation. 서버 getCacheStats 와 동일 SSoT.
 * (원본 cache-panel.js:123 그대로 — byte 동치)
 */
export function computeSessionCacheStats(
  requests: ReadonlyArray<CacheRequestLike> | null | undefined,
): CacheStats {
  let cacheRead = 0;
  let cacheCreate = 0;
  let input = 0;
  for (const r of requests || []) {
    if (r.event_type === 'pre_tool') continue;
    if (r.type !== 'prompt' && r.type !== 'tool_call' && r.type !== 'response') continue;
    cacheRead += r.cache_read_tokens || 0;
    cacheCreate += r.cache_creation_tokens || 0;
    input += r.tokens_input || 0;
  }
  const denom = input + cacheRead + cacheCreate;
  const hitRate = denom > 0 ? cacheRead / denom : 0;
  return {
    hitRate,
    cacheReadTokens: cacheRead,
    cacheCreationTokens: cacheCreate,
    totalInputTokens: input,
  };
}

/** Hit Rate 바 뷰모델(원본 renderCachePanel hit-rate 산술 SSoT). */
export interface HitRateView {
  /** bar fill width %(Math.round — 시각). */
  pct: number;
  /** 라벨 텍스트: >99%(99<pct<100) / <1%(0<pct<1) / `${pct}%`. */
  labelText: string;
  /** 정밀 값(툴팁 pct: pctExact.toFixed(2)). */
  pctExact: number;
  /** 레거시 톤 클래스(is-high/is-mid/is-low). */
  legacyToneCls: string;
  /** ds 톤(success/warn/error). */
  dsTone: string;
}

/**
 * hit_rate(0..1) → 바 뷰모델.
 * 경계 어휘(hit-rate-precision): 99<pctExact<100 → '>99%', 0<pctExact<1 → '<1%'.
 * 톤: hit-rate-tone.hitRateTone(공용 — 캐시 카드와 같은 경계·색) → is-high/success, is-mid/warn, is-low/error.
 */
export function computeHitRateView(hitRate: number | null | undefined): HitRateView {
  const rateRaw = hitRate ?? 0;
  const pctExact = rateRaw * 100;
  const pct = Math.round(pctExact);
  const isNearCeiling = pctExact > 99 && pctExact < 100;
  const isNearFloor = pctExact > 0 && pctExact < 1;
  const labelText = isNearCeiling ? '>99%' : isNearFloor ? '<1%' : `${pct}%`;
  const tone = hitRateTone(rateRaw);
  const legacyToneCls = PANEL_TONE_CLS[tone];
  const dsTone = HIT_RATE_DS_TONE[tone];
  return { pct, labelText, pctExact, legacyToneCls, dsTone };
}

/** Creation vs Read 비율 뷰모델. */
export interface RatioView {
  createPct: number;
  readPct: number;
  /** readPct≥70 ? 'stable' : 'building'(원본 labelEl 텍스트). 쓰기·읽기가 모두 0 이면 '' — 판정 라벨을 그리지 않는다. */
  ratioLabel: '' | 'stable' | 'building';
}

/**
 * creation/read 토큰 → 비율(%) + 라벨.
 * total=0 → 막대 0 / 0, 라벨 '' — 캐시를 한 번도 쓰지 않았는데 읽기 100% '안정' 으로 보이던 것을 고쳤다(4-6, 검증 S15).
 */
export function computeRatioView(
  cacheCreationTokens: number,
  cacheReadTokens: number,
): RatioView {
  const total = cacheCreationTokens + cacheReadTokens;
  if (total <= 0) return { createPct: 0, readPct: 0, ratioLabel: '' };
  const createPct = Math.round((cacheCreationTokens / total) * 100);
  const readPct = 100 - createPct;
  return { createPct, readPct, ratioLabel: readPct >= 70 ? 'stable' : 'building' };
}
