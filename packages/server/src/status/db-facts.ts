/**
 * status/db-facts.ts — 상태 판정이 DB 에서 읽는 값 (5.3.2)
 *
 * 서버에서는 조회 Worker 가 읽는다(runtime/read-runner.ts statusFacts) — 파일 캐시가 없으면 0.8초가 걸려 그동안 서버가 멈췄다.
 * CLI doctor·테스트는 그 자리에서 읽는다. 하나를 읽지 못해도 나머지는 준다(읽지 못한 것은 null).
 *
 * 의존성: @spyglass/storage 와 그것만 쓰는 runtime/cleanup-failures. Worker 가 부르므로 그래프·설정 모듈을 끌어오지 않는다.
 * 호출 흐름: status/collect.ts collectStatusInputs · routes/status.ts · runtime/read-worker.ts
 */
import type { Database } from 'bun:sqlite';
import { readCleanupFailures } from '../runtime/cleanup-failures';
import { getCollectionSignals, getCollectorDiagnosticCounts, getFirstScreenIndexState, getSessionStats, getUsageLimits } from '@spyglass/storage';

function read<T>(run: () => T): T | null {
  try {
    return run();
  } catch {
    return null;
  }
}

export function readStatusDbFacts(db: Database, now: number) {
  return {
    signals: read(() => getCollectionSignals(db, now)),
    diagnostics: read(() => getCollectorDiagnosticCounts(db, now)),
    limits: read(() => getUsageLimits(db, now)),
    cleanupFailures: read(() => readCleanupFailures(db)),
    firstScreenIndexes: read(() => getFirstScreenIndexState(db)),
    /** 로컬 자정 이후 활동한 세션 수. */
    todaySessions: read(() => getSessionStats(db, now, new Date(now).setHours(0, 0, 0, 0)).total_sessions),
  };
}

export type StatusDbFacts = ReturnType<typeof readStatusDbFacts>;
/** DB 를 읽지 못했을 때 — 판정은 "모름" 쪽으로 간다. */
export const NO_DB_FACTS: StatusDbFacts = { signals: null, diagnostics: null, limits: null, cleanupFailures: null, firstScreenIndexes: null, todaySessions: null };
