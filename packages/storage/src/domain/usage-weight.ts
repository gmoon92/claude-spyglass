/**
 * usage-weight — "사용량(비용 무게)" 의 단일 출처 (4.17 F05, ADR-002 결정 1).
 *
 * 왜 있나: 홈의 큰 숫자 "쓴 토큰" 은 98% 가 캐시 읽기라, 하루 사이 수십 배 흔들리는 이유가 대부분
 *   "얼마나 오래 큰 컨텍스트에 머물렀나" 다. 공개 단가의 비율로 무게를 주면 체감과 맞는다
 *   (출력은 토큰 수로 0.3% 인데 무게로 11%).
 *
 * 계수: 입력 1 · 출력 5 · 캐시 쓰기 1.25 · 캐시 읽기 0.1 — Anthropic 공개 단가의 비율이라 모델과 무관하다.
 *   캐시 쓰기는 5분 TTL 가정이다(1시간 캐시는 2배지만 TTL 을 저장하지 않는다 — 화면 툴팁에 적는다).
 *   사용자 설정 키가 아니다(원장 내재화). 달러 금액이 아니다(D2).
 *
 * 호출 흐름: storage queries/request/token-usage(getUsageToday) → server /api/usage/today → 메뉴 막대 ③·홈.
 *   웹·데스크톱은 이 식을 복제하지 않고 받은 값만 그린다(CON-005).
 */

/** 토큰 1개당 무게(입력 = 1). */
export const USAGE_WEIGHT = Object.freeze({ input: 1, output: 5, cacheCreation: 1.25, cacheRead: 0.1 });

export interface TokenParts {
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
}

/** 토큰 4종 → 사용량. 반올림하지 않는다(합친 뒤 호출처가 정한다). */
export function usageWeight(t: TokenParts): number {
  return t.input * USAGE_WEIGHT.input
    + t.output * USAGE_WEIGHT.output
    + t.cacheCreation * USAGE_WEIGHT.cacheCreation
    + t.cacheRead * USAGE_WEIGHT.cacheRead;
}
