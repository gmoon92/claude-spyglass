/**
 * 훅·도구별 시간과 토큰(L24)을 본 적이 있나. 모으기는 처음 본 때부터 한다 — 보지 않는 사람의 컴퓨터에 일을 시키지 않는다.
 *
 * 조회는 읽기 전용 Worker 가 하므로 표시는 메인 스레드가 적는다.
 * 호출 흐름: server api.ts → markHookToolsAsked / server runtime/usage-sync.ts(쓰기 Worker) → isHookToolsAsked
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, setMetadata } from '../metadata';

const KEY = 'hook_tools_asked';
const asked = new WeakSet<Database>();

export function isHookToolsAsked(db: Database): boolean {
  if (asked.has(db)) return true;
  if (getMetadata(db, KEY) === null) return false;
  asked.add(db);
  return true;
}

export function markHookToolsAsked(db: Database): void {
  if (isHookToolsAsked(db)) return;
  setMetadata(db, KEY, '1');
  asked.add(db);
}
