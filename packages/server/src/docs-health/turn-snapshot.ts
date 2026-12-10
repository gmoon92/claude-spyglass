/**
 * docs-health/turn-snapshot.ts — 원본 정리 전에 턴 단위 히트 요약을 찍는다 (5.1 E4)
 *
 * 왜 있나: 규칙 기반 놓침은 원본(requests·payload)을 읽어 조회 때 계산한다. 원본은 보존 기간(기본 30일) 뒤 정리되므로,
 *   그 전에 묶음별 판정(hit-rate/service computeTurnHits — 응답과 같은 판정)을 turn_hit_summary 에 넣어 365일 남긴다.
 *
 * 범위: 첫 실행(백필 표지 없음)은 보존 기간 전체, 그 뒤로는 최근 2일만 다시 판정한다(매일 도는 유지보수라 겹치게).
 *   upsert 가 멱등이라 중간에 앱이 꺼져도 다음 실행이 다시 하면 된다 — 백필 표지는 끝난 뒤에만 남긴다.
 * 계산: 문서 건강 Worker 가 있으면 거기서(메인 스레드를 막지 않는다), 없으면 동기. 저장은 쓰기 연결이 있는 메인 스레드.
 *
 * 호출: runtime/maintenance.ts runCleanupNow — 원본 정리(runRetentionCycle) 바로 앞.
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, setMetadata, upsertTurnHitSummary } from '@spyglass/storage';
import { activeDocsHealthRunner, computeTurnHits } from '../hit-rate/service';

/** 첫 실행 백필(보존 기간 전체)을 끝낸 시각을 남기는 metadata 키. */
export const TURN_SNAPSHOT_BACKFILL_KEY = 'turn_hit_summary.backfilled_at';
/** 백필 뒤 매번 다시 판정하는 최근 기간 — 매일 도는 유지보수가 하루를 건너뛰어도 빠지지 않게 2일. */
const RECENT_MS = 2 * 24 * 60 * 60 * 1000;

export async function snapshotTurnHits(
  db: Database,
  opts: { now: number; retentionCutoff: number },
): Promise<{ rows: number; backfill: boolean }> {
  const backfill = getMetadata(db, TURN_SNAPSHOT_BACKFILL_KEY) == null;
  const range = { from: backfill ? opts.retentionCutoff : opts.now - RECENT_MS, to: opts.now };
  const runner = activeDocsHealthRunner();
  const rows = runner?.computeTurnHits
    ? await runner.computeTurnHits(range, opts.now)
    : computeTurnHits(db, range, opts.now);
  upsertTurnHitSummary(db, rows, opts.now);
  if (backfill) setMetadata(db, TURN_SNAPSHOT_BACKFILL_KEY, String(opts.now));
  return { rows: rows.length, backfill };
}
