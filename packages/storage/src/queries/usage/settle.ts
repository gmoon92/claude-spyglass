/** 밀린 표시를 모두 세고 채우기를 끝낸다 — 원본을 지우거나 옮기기 전에 부른다. 지운 뒤에는 원본에서 셀 수 없다. */
import type { Database } from 'bun:sqlite';
import { backfillApiCalls } from './api-calls';
import { RECOUNT_KINDS } from './recount-kinds';
import { drainRecountQueue } from './recount-queue';

/** 걸음마다 한 트랜잭션이다. pause 는 그 사이에 다른 연결이 쓸 틈을 준다. */
export function settleUsage(db: Database, pause: () => void = () => {}): void {
  while (!backfillApiCalls(db)) pause();
  while (drainRecountQueue(db, RECOUNT_KINDS, 100, (kind, err) => { if (err !== null) console.warn(`[usage] recount of ${kind} failed:`, err); }) > 0) pause();
}
