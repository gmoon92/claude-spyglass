/**
 * token-math — 토큰 합·캐시 적중률 식의 단일 출처 (4.17 선행 P1, ADR-002 결정 4).
 *
 * 왜 있나: 캐시 적중률을 서버 다섯 곳(대시보드 캐시 패널·캐시 카드·세션 요약·세션 일별·모델별 캐시 표)이
 *   각자 계산했고, 모델별 캐시 표만 분모에서 캐시 쓰기를 빼 값이 달랐다. 도구 표는 토큰을 입력+출력으로 세어
 *   캐시(실측 98%)가 빠졌다. 같은 숫자가 화면마다 다르지 않게 식을 여기 하나에 둔다.
 *
 * 정의(사용자 결정, token-usage.ts 와 같음):
 *   - 토큰 = 입력 + 출력 + 캐시 쓰기 + 캐시 읽기.
 *   - 캐시 적중률 = 캐시 읽기 / (입력 + 캐시 쓰기 + 캐시 읽기) — 모델이 받은 입력 전체 중 캐시에서 읽은 비율.
 *
 * 호출 흐름: storage aggregate-cache·session/summary·stats/session-daily·proxy(시스템 프롬프트 재사용)·request/response-key(SQL),
 *   metrics calculators/cache-trend·router(cache-matrix)
 */

/** 행 하나의 토큰(4종 합) SQL 식. 컬럼이 NULL 이어도 0 으로 센다. 표 별칭이 필요하면 prefix('r.')를 준다. */
export function rowTokensSql(prefix = ''): string {
  return `(COALESCE(${prefix}tokens_input, 0) + COALESCE(${prefix}tokens_output, 0)`
    + ` + COALESCE(${prefix}cache_creation_tokens, 0) + COALESCE(${prefix}cache_read_tokens, 0))`;
}

/**
 * 캐시 적중률(0~1). 입력 쪽 토큰이 0 이면 null — 화면이 0% 로 바꿔 보이지 않게 호출처가 정한다.
 * digits: 비율의 소수 자릿수(기본 4 = 퍼센트 소수 둘째 자리). 퍼센트 소수 첫째 자리가 필요하면 3 을 주고 ×100.
 *   한 번만 반올림한다 — 0.12345 를 넷째 자리로 먼저 자른 뒤 다시 반올림하면 12.4% 가 된다(직접은 12.3%).
 */
export function cacheHitRate(input: number, cacheCreation: number, cacheRead: number, digits = 4): number | null {
  const denom = input + cacheCreation + cacheRead;
  if (denom <= 0) return null;
  const scale = 10 ** digits;
  return Math.round((cacheRead / denom) * scale) / scale;
}
