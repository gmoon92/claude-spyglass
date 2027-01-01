/**
 * 밀린 표시를 모두 세고 채우기를 끝낸다 — 원본을 지우거나 옮기기 전에 부른다. 지운 뒤에는 원본에서 셀 수 없다.
 * 하나라도 세지 못하면 던진다. 부르는 쪽은 원본을 그대로 두고 다음에 다시 한다.
 */
import type { Database } from 'bun:sqlite';
import { backfillDayTotals } from '../day-totals';
import { backfillApiCalls } from './api-calls';
import { RECOUNT_KINDS } from './recount-kinds';
import { drainRecountQueue } from './recount-queue';

const orThrow = (kind: string, err: unknown): void => {
  if (err !== null) throw new Error(`recount of ${kind} failed`, { cause: err });
};

/** 걸음마다 한 트랜잭션이다. pause 는 그 사이에 다른 연결이 쓸 틈을 준다. */
export function settleUsage(db: Database, pause: () => void = () => {}): void {
  while (!backfillApiCalls(db)) pause();
  while (drainRecountQueue(db, RECOUNT_KINDS, 100, orThrow) > 0) pause();
  while (!backfillDayTotals(db)) pause();
}
