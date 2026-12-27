/**
 * docs-health.ts — 문서 건강 계산을 기다리는 시간의 단일 출처.
 *
 * 서버(docs-health/worker-runner.ts)는 이 시간이 지나면 계산을 실패로 끝내고, 웹(lib/docs-health-api.ts
 * COMPUTING_GIVE_UP_MS)은 이 시간까지 계산 중(202)을 다시 읽는다. 웹이 더 짧으면 서버는 끝낼 계산을 화면이 먼저 포기한다.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

/** 30일 계산이 단독으로 49~55초다. Worker 가 하나라 앞 계산을 기다린 시간과 기계 부하가 더해지므로 세 배를 넘게 둔다. */
export const DOCS_HEALTH_COMPUTE_TIMEOUT_MS = 180_000;
