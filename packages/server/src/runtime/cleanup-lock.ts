/**
 * runtime/cleanup-lock.ts — 정리는 한 번에 하나씩 (5.1 B1, 최종본 5절 "실행")
 *
 * 매일 도는 자동 정리(maintenance.ts runDailyMaintenanceIfNeeded)와 사용자가 연 오래된 기록 정리(manual-cleanup.ts)가
 * 같은 표를 동시에 지우지 않게 한다. 같은 프로세스 안의 표지 하나다(별도 프로세스 scripts/daily-cleanup.ts 는 서버가
 * 꺼진 업데이트 단계에서만 돈다).
 */
export type CleanupHolder = 'daily' | 'manual';

let holder: CleanupHolder | null = null;

/** 비어 있으면 잡고 true, 누가 잡고 있으면 false. */
export function acquireCleanupLock(who: CleanupHolder): boolean {
  if (holder !== null) return false;
  holder = who;
  return true;
}

export function releaseCleanupLock(who: CleanupHolder): void {
  if (holder === who) holder = null;
}

export function cleanupLockHolder(): CleanupHolder | null {
  return holder;
}
