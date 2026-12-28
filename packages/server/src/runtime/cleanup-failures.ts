/**
 * runtime/cleanup-failures.ts — 하루 정리가 이어서 몇 번 실패했나. 밤에 도는 일이라 로그만으로는 용량이 줄지 않는 것을 모른다.
 *
 * 조회 Worker 가 읽으므로(status/db-facts.ts) @spyglass/storage 만 쓴다.
 * 호출 흐름: maintenance.ts runCleanupNow → record·clear / status/db-facts.ts → read → status/diagnostics.ts
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, setMetadata } from '@spyglass/storage';

const KEY = 'maintenance.cleanup_failures';
const ERROR_MAX = 200;

export interface CleanupFailures {
  /** 마지막으로 성공한 뒤 이어서 실패한 수. */
  count: number;
  /** 마지막 실패의 시각과 까닭. */
  at: number;
  error: string;
}

export function readCleanupFailures(db: Database): CleanupFailures | null {
  const raw = getMetadata(db, KEY);
  return raw === null ? null : JSON.parse(raw) as CleanupFailures;
}

export function recordCleanupFailure(db: Database, err: unknown, at = Date.now()): void {
  const error = (err instanceof Error ? err.message : String(err)).slice(0, ERROR_MAX);
  setMetadata(db, KEY, JSON.stringify({ count: (readCleanupFailures(db)?.count ?? 0) + 1, at, error } satisfies CleanupFailures));
}

export function clearCleanupFailures(db: Database): void {
  if (getMetadata(db, KEY) !== null) db.run('DELETE FROM metadata WHERE key = ?', [KEY]);
}
