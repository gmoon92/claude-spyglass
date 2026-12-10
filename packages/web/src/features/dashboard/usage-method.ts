/**
 * features/dashboard/usage-method.ts — 사용량(비용 무게) 계산 방식 표의 단일 출처.
 *
 * 토큰 종류마다 공개 단가 비율로 무게를 준다(입력 1 기준). 홈 사용량 칸의 [계산 방식](UsageInsights)과
 * `?` 도움말 [용어](KeyboardHelpModal)가 같은 표를 보인다 — 숫자를 두 곳에 적지 않는다.
 * 값의 근거는 서버 사용량 무게 계산(packages/storage/src/domain/usage-weight.ts)과 같다.
 */
export const USAGE_METHOD: ReadonlyArray<readonly [labelKey: string, factor: string]> = [
  ['ui:usage-insights.method-input', '× 1'],
  ['ui:usage-insights.method-cache-write', '× 1.25'],
  ['ui:usage-insights.method-cache-read', '× 0.1'],
  ['ui:usage-insights.method-output', '× 5'],
];
