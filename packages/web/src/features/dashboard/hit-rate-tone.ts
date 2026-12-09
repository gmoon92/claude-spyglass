/**
 * hit-rate-tone — 캐시 적중률 → 상태 톤(정상·주의·나쁨)의 단일 출처 (색 통일).
 *
 * 책임: 캐시 적중률을 어느 화면에서 칠하든 같은 경계·같은 뜻의 색이 되게 한다. 예전엔 오른쪽 캐시 패널
 *  (cache-stats.computeHitRateView)과 왼쪽 위 캐시 카드(obs-card-data.cacheHealthTrendCls)가 경계는 같은데
 *  따로 정해, 한쪽은 초록·주황·빨강, 한쪽은 초록·파랑·주황이었다.
 *
 * 색 뜻(CSS 토큰): 정상 good → --success(초록), 주의 warn → --warn(주황), 나쁨 bad → --error(빨강).
 *  경계: 70% 이상 정상, 30% 이상 주의, 그 밖은 나쁨. 비율(0..1) 원값으로 비교한다(표시 반올림과 무관).
 *
 * 호출 흐름: cache-stats.computeHitRateView(캐시 패널 막대) · obs-card-data.cacheHealthTrendCls(캐시 카드 점).
 */

export type HitRateTone = 'good' | 'warn' | 'bad';

/** 이 이상이면 정상. */
export const HIT_RATE_GOOD = 0.7;
/** 이 이상이면 주의(정상 미만). 그 밖은 나쁨. */
export const HIT_RATE_WARN = 0.3;

export function hitRateTone(rate: number): HitRateTone {
  if (rate >= HIT_RATE_GOOD) return 'good';
  if (rate >= HIT_RATE_WARN) return 'warn';
  return 'bad';
}

/** 디자인 시스템 data-tone 값(ds-bar-fill 등)으로. */
export const HIT_RATE_DS_TONE: Record<HitRateTone, 'success' | 'warn' | 'error'> = {
  good: 'success',
  warn: 'warn',
  bad: 'error',
};
