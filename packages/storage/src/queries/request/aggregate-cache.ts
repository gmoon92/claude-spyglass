/**
 * Request 캐시 통계 — Cache Intelligence.
 *
 * @description
 *   srp-redesign Phase 10: aggregate.ts(453줄)를 UI 도메인별로 분해.
 *   이 파일의 변경 이유: "캐시 적중률 지표 정의 변경". 출처는 token-usage.ts(토큰 단일 출처)다.
 *
 *   타입: CacheStats
 *   함수: getCacheStats
 *
 *   USD 비용 환산은 정확한 가격 플랜을 알 수 없어 추정치만 가능하므로 제거됨.
 */

import type { Database } from 'bun:sqlite';
import type { ProjectScope } from '../project-scope';
import { getCacheUsageTotals } from './token-usage';

/** 캐시 히트율·절감 토큰 통계 (USD 환산은 신뢰도 낮아 제거됨) */
export interface CacheStats {
  hitRate: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  /** 캐시에서 읽은 토큰 수(cacheReadTokens 와 같다 — 절감량이 아님). 호환 위해 남긴 필드. */
  savingsTokens: number;
  /** hitRate 와 같은 값. 호환 위해 남긴 필드. */
  savingsRate: number;
}

/**
 * 캐시 적중률 집계 — 오른쪽 캐시 패널(/api/stats/cache).
 * - fromTs / toTs 미지정 시 전체 기간. 경계는 ms 그대로(시간 버킷으로 넓히지 않는다).
 * - 데이터 출처: token-usage.ts getCacheUsageTotals — 토큰·24시간 카드·왼쪽 캐시 카드와 같은 호출 목록
 *   (프록시 실측 우선, 프록시 없는 세션은 훅 추정·같은 응답 한 번, prompt 행 제외). ux-clarity 결정1·D-9·D-21·X3.
 *   예전에는 stats_hourly(모든 훅 행 누적 — 병렬 도구 중복·prompt 행 포함)라 왼쪽 카드와 값이 갈렸다.
 *
 * 산식(변경 없음): 분자 cache_read, 분모 tokens_input + cache_read + cache_creation(전체 입력 중 캐시에서 읽은 비율).
 * savingsTokens 는 이름과 달리 절감량이 아니라 캐시에서 읽은 토큰 수다(호환 위해 필드 유지, 화면은 '캐시 읽기').
 */
export function getCacheStats(
  db: Database,
  fromTs?: number,
  toTs?: number,
  scope?: ProjectScope | null,
): CacheStats {
  // 프로젝트 범위 — 같은 호출 목록을 그 프로젝트 세션으로 거른다(token-usage collectCalls).
  const u = getCacheUsageTotals(db, fromTs, toTs, scope);
  const totalBillableInput = u.tokens_input + u.cache_read_tokens + u.cache_creation_tokens;
  const hitRate = totalBillableInput > 0 ? u.cache_read_tokens / totalBillableInput : 0;

  return {
    hitRate: Math.round(hitRate * 10_000) / 10_000,
    cacheReadTokens: u.cache_read_tokens,
    cacheCreationTokens: u.cache_creation_tokens,
    savingsTokens: u.cache_read_tokens,
    savingsRate: Math.round(hitRate * 10_000) / 10_000,
  };
}
