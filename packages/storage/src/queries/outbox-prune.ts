/**
 * outbox-prune — 그래프 반영이 끝난 kuzu_outbox 행 정리.
 *
 * 왜: outbox 는 RDB → 그래프(Ladybug) 투영 대기열인데, 반영(cursor 통과) 뒤에도 지우는 코드가 없어
 *   2026-05 부터 계속 쌓였다(2026-12-07: 4.2만 행 중 2.8만 행이 보존 기간 밖).
 *
 * 규칙: id ≤ cursor(이미 그래프에 반영) 이고 ts < cutoff(원본 보존 기간 밖)인 행만 지운다.
 *   - 원본 행도 같은 기준으로 지워지므로, 그래프를 다시 만들 때 필요한 정보는 잃지 않는다.
 *   - dead=1(반영 실패로 격리된 행)은 조사용으로 남긴다.
 *   - cursor 를 모르면(0) 아무것도 지우지 않는다.
 *
 * 호출자: server runtime/maintenance.ts (일일 정리)
 */

import type { Database } from 'bun:sqlite';

/** @returns 지운 행 수 */
export function pruneFlushedOutbox(db: Database, cursor: number, beforeTs: number): number {
  if (!Number.isFinite(cursor) || cursor <= 0) return 0;
  const r = db.run('DELETE FROM kuzu_outbox WHERE id <= ? AND ts < ? AND dead = 0', [cursor, beforeTs]);
  return Number(r.changes ?? 0);
}
