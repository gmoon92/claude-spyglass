/**
 * 다시 셀 것의 대기열(recount_queue, Migration 094)을 비우는 실행기.
 *
 * 트리거는 「무엇이 바뀌었나」만 적고, 세는 일은 뒤에서 조금씩 한다. 종류(kind)마다 셀 함수를 하나 등록한다.
 * 다시 세기와 표시 지우기는 한 트랜잭션이라, 도중에 멈추면 표시가 남아 다음에 다시 센다.
 */
import type { Database } from 'bun:sqlite';

export interface QueueRow { session_id: string; item: string }

export interface RecountKind {
  kind: string;
  /** 지금 셀 표시를 고른다 — 아직 세지 않을 표시(예: 끝나지 않은 오늘)는 고르지 않는다. 없으면 전부가 대상이다. */
  pick?: (db: Database, limit: number) => QueueRow[];
  /** 원본에서 다시 센다. 지울 표시를 돌려준다. */
  recount: (db: Database, rows: QueueRow[]) => QueueRow[];
}

/**
 * 종류마다 표시를 limit 개까지 센다. 지운 표시 수를 돌려준다. 한 종류가 실패하면 그 묶음만 되돌리고 나머지는 계속한다.
 * 종류마다 결과를 report 로 알린다 — 오류, 또는 됐으면 null.
 */
export function drainRecountQueue(db: Database, kinds: RecountKind[], limit = 100, report: (kind: string, err: unknown) => void = () => {}): number {
  let done = 0;
  for (const { kind, pick, recount } of kinds) {
    const choose = (): QueueRow[] => (pick
      ? pick(db, limit)
      : db.query('SELECT session_id, item FROM recount_queue WHERE kind = ? LIMIT ?').all(kind, limit) as QueueRow[]);
    const step = db.transaction(() => {
      const rows = choose();
      const counted = recount(db, rows);
      const remove = db.query('DELETE FROM recount_queue WHERE kind = ? AND session_id = ? AND item = ?');
      for (const r of counted) remove.run(kind, r.session_id, r.item);
      return counted.length;
    });
    try {
      // 셀 것이 없으면 쓰기 잠금을 잡지 않는다 — 쉬는 동안에도 몇 번씩 부른다.
      if (choose().length > 0) done += step.immediate();
      report(kind, null);
    } catch (err) {
      report(kind, err);
    }
  }
  return done;
}
