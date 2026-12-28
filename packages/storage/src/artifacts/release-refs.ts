/**
 * 조각의 참조를 줄이고, 아무도 쓰지 않게 된 조각은 지운다.
 *
 * 지울 조각은 참조 수를 줄이지 않고 바로 지운다 — 참조 수 칸이 본문 뒤에 있어, 한 칸만 바꿔도 SQLite 가 본문을 통째로 다시 쓴다.
 * 쓰기 트랜잭션 안에서 부른다.
 *
 * 호출: queries/session/retention.ts, archive/archive-proxy-bodies.ts
 */
import type { Database } from 'bun:sqlite';

/**
 * @param refs 조각 id 와 그것을 가리키던 참조 수
 * @returns 지운 조각 수
 */
export function releaseArtifactRefs(db: Database, refs: Iterable<readonly [id: number, n: number]>): number {
  const remove = db.query('DELETE FROM artifacts WHERE id = ? AND ref_count <= ?');
  const decrease = db.query('UPDATE artifacts SET ref_count = ref_count - ? WHERE id = ?');
  let removed = 0;
  for (const [id, n] of refs) {
    if (remove.run(id, n).changes > 0) removed++;
    else decrease.run(n, id);
  }
  return removed;
}
