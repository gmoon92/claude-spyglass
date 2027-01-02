/**
 * docs-health/turn-snapshot.ts — 원본 정리 전에 턴 단위 히트 요약을 찍는다 (5.1 E4)
 *
 * 왜 있나: 규칙 기반 놓침은 원본(requests·payload)을 읽어 조회 때 계산한다. 원본은 보존 기간(기본 30일) 뒤 정리되므로,
 *   그 전에 묶음별 판정(hit-rate/service judgeTurnHits — 응답과 같은 판정)을 turn_hit_summary 에 넣어 365일 남긴다.
 *
 * 범위: 첫 실행(표지 없음)은 보존 기간 전체, 그 뒤로는 마지막 스냅숏 끝(to)에서 하루 겹쳐 지금까지 다시 판정한다.
 *   '최근 N일 고정' 이면 유지보수가 며칠 못 돌 때(앱·서버 꺼짐) 그 사이 묶음이 요약 없이 원본과 함께 정리된다.
 *   아래 한계는 보존 경계(retentionCutoff) — 이미 정리된 구간은 다시 읽지 않는다.
 *   upsert 가 멱등이라 중간에 앱이 꺼져도 다음 실행이 다시 하면 된다 — 표지는 저장이 끝난 뒤에만 남긴다.
 * 계산: 문서 건강 Worker 에서(메인 스레드를 막지 않는다). 실패하면 던지고 표지를 남기지 않아 다음 실행이 같은 구간부터 다시 한다.
 *   저장은 쓰기 연결이 있는 메인 스레드.
 * 읽지 못한 규칙이 있으면: 판정은 저장하되(원본이 곧 정리될 수 있다) 표지를 옮기지 않아 다음 실행이 같은 구간을 다시 판정해 덮는다.
 *   거부가 이어지면 구간이 날마다 늘지만 보존 경계에서 멈춘다.
 *
 * 판정 규칙이 바뀌면: Migration 이 표지를 지운다(105). 켠 뒤 judgeAgainIfDropped 가 보존 기간 전체를 다시 판정하고, 원본이 지워져
 *   다시 못 하는 행은 settleOldMisses 가, 날마다의 수는 recountMissedDocs 가 맞춘다. 표지와 함께 한 번에 적어, 도중에 꺼지면 처음부터 다시 한다.
 *
 * 호출: runtime/maintenance.ts runCleanupNow — 원본 정리(runRetentionCycle) 바로 앞. runtime/lifecycle.ts startServer — judgeAgainIfDropped.
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, hasTurnHits, recountMissedDocs, setMetadata, settleOldMisses, upsertTurnHitSummary } from '@spyglass/storage';
import { judgeTurnHits } from '../hit-rate/service';

/** 첫 실행 백필(보존 기간 전체)을 끝낸 시각을 남기는 metadata 키. */
export const TURN_SNAPSHOT_BACKFILL_KEY = 'turn_hit_summary.backfilled_at';
/** 마지막 스냅숏 범위의 끝(to, ms) — 다음 실행이 여기서부터 이어 간다. */
export const TURN_SNAPSHOT_TO_KEY = 'turn_hit_summary.snapshot_to';
/** 이어 갈 때 앞 범위와 겹치는 길이 — 끝 무렵 묶음(사람 턴 뒤 자동 턴이 아직 이어지던 것)을 다시 판정한다. */
const OVERLAP_MS = 24 * 60 * 60 * 1000;

/** 저장된 판정이 모자랄 수 있는 첫 시각. 이 뒤는 다시 판정해야 맞다. 판정한 적이 없으면 보존 경계다. */
export function judgedUntil(db: Database, retentionCutoff: number): { from: number; backfill: boolean } {
  const lastTo = Number(getMetadata(db, TURN_SNAPSHOT_TO_KEY) ?? getMetadata(db, TURN_SNAPSHOT_BACKFILL_KEY) ?? NaN);
  const backfill = !Number.isFinite(lastTo);
  return { from: backfill ? retentionCutoff : Math.max(retentionCutoff, lastTo - OVERLAP_MS), backfill };
}

interface SnapshotResult { rows: number; backfill: boolean; from: number }

/** 도는 중인 것. 켠 직후의 다시 판정과 날마다의 정리가 겹치면 하나를 함께 기다린다. */
const running = new WeakMap<Database, Promise<SnapshotResult>>();

export function snapshotTurnHits(db: Database, opts: { now: number; retentionCutoff: number }): Promise<SnapshotResult> {
  const job = running.get(db) ?? snapshot(db, opts).finally(() => running.delete(db));
  running.set(db, job);
  return job;
}

/** 저장된 판정이 있는데 표지가 없으면 지금 다시 판정한다. 날마다의 정리를 기다리면 그날은 옛 수가 보인다. */
export async function judgeAgainIfDropped(db: Database, opts: { now: number; retentionCutoff: number }): Promise<void> {
  if (getMetadata(db, TURN_SNAPSHOT_TO_KEY) !== null || !hasTurnHits(db)) return;
  await snapshotTurnHits(db, opts);
}

async function snapshot(db: Database, opts: { now: number; retentionCutoff: number }): Promise<SnapshotResult> {
  const { from, backfill } = judgedUntil(db, opts.retentionCutoff);
  const range = { from, to: opts.now };
  const { rows, rules_unread, broad } = await judgeTurnHits(db, range, opts.now);
  upsertTurnHitSummary(db, rows, opts.now);
  if (rules_unread) {
    console.warn('[docs-health] turn hit summary saved without some rules (cannot read rule files) — the next run judges the same range again');
    return { rows: rows.length, backfill, from };
  }
  db.transaction(() => {
    if (backfill) {
      settleOldMisses(db, opts.now, broad);
      recountMissedDocs(db);
      setMetadata(db, TURN_SNAPSHOT_BACKFILL_KEY, String(opts.now));
    }
    setMetadata(db, TURN_SNAPSHOT_TO_KEY, String(opts.now));
  }).immediate();
  return { rows: rows.length, backfill, from };
}
