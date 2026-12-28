/**
 * runtime/manual-cleanup.ts — 사용자가 여는 오래된 기록 정리 (5.1 B1, F32 · 결정 E2 · 개발 대장 조건 msg_281b075be1ef)
 *
 * 흐름: 미리보기(7·30·90일 한 번에) → 시작(기준선 고정) → 1 백업 만들기 → 2 기록 지우기 → 3 공간 되찾기.
 *  - 1 백업: DB 옆 backups/before-cleanup.db 하나(앞 백업을 바꾼다). 앞의 정리가 일부만 지우고 멈췄으면 그 백업도 함께
 *    둔다(cleanup-backup.ts). 디스크 여유가 쓰는 크기 × 1.1 보다 작으면 백업할 수 없고,
 *    사용자가 "백업 없이 지우기" 를 고른 경우(confirm_no_backup)만 건너뛴다.
 *  - 2 기록 지우기: 먼저 턴 단위 히트 요약을 찍는다(E4, 자동 정리와 같은 호출 — 화면의 "문서 불림 기록은 남습니다").
 *    하루 정리와 같은 함수로 나눠 지운다(cleanup-ops removeOp) — 도중에 실패하면 앞의 묶음은 지워져 있다(removed_rows).
 *    다시 시도하면 남은 것부터 잇는다. 시작 직전에 지울 세션 수를 다시 센다(expected_sessions). 커밋 뒤 관계 그래프에서도 같은 기준으로 지운다(실패는 일일 정리처럼 경고만).
 *  - 3 공간 되찾기: 빈 페이지 반환. 실패하면 기록은 지운 채로 남고, reclaimOnly 로 3단계만 다시 돈다.
 *  - 정리는 한 번에 하나(cleanup-lock) — 자동 정리와도 겹치지 않는다. 작업 상태는 메모리에 하나만 둔다
 *    (저장 공간 줄과 창이 GET 으로 본다). 서버가 다시 뜨면 마지막 결과는 LastCleanup(metadata)에 남는다.
 *  - DB 작업은 cleanup-worker.ts 에서 돈다 — 메인 스레드는 그동안 수집 훅을 계속 받는다. Worker 를 못 만들면 같은 함수를
 *    메인 스레드에서 부른다(테스트·Worker 를 못 쓰는 빌드).
 *
 * 호출: routes/settings.ts (GET·POST /api/settings/storage/cleanup, POST /api/settings/storage/cleanup/reclaim)
 * 의존성: runtime/cleanup-ops(DB 작업), runtime/storage-usage(크기·마지막 정리), @spyglass/storage-graph deleteOldGraphData
 */
import type { Database } from 'bun:sqlite';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { getArchiveDir, getDiskFreeBytes, getRetentionCutoffTs, getRetentionDays } from '@spyglass/storage';
import { deleteOldGraphData } from '@spyglass/storage-graph';
import {
  runCleanupOp,
  type CleanupOp, type CleanupOpResult, type PreviewOpResult, type ReclaimOpResult, type RemoveOpResult,
} from './cleanup-ops';
import { backupTarget, clearUnfinished, dropFinishedBackup, hasUnfinishedBackup, keptBackups, markUnfinished, type KeptBackups } from './cleanup-backup';
import { acquireCleanupLock, releaseCleanupLock } from './cleanup-lock';
import { getAnswerCache } from './answer-cache';
import { snapshotTurnHits } from '../docs-health/turn-snapshot';
import { runtimeWorkerSpec } from './worker-code';
import { collectStorageSizes, defaultStoragePaths, readLastCleanup, recordCleanupResult, type LastCleanup } from './storage-usage';

/** 고정 선택지(직접 입력 없음, 최종본 5절). */
export const CLEANUP_PERIODS = [7, 30, 90] as const;
export type CleanupPeriod = (typeof CLEANUP_PERIODS)[number];
const DAY_MS = 86_400_000;
/** 미리보기 기준선이 하루 넘게 지났으면 다시 미리보기를 받게 한다(창을 열어 둔 채 다음 날 누른 경우). */
const PREVIEW_MAX_AGE_MS = DAY_MS;
/** 백업에 필요한 여유 — 쓰는 크기 × 1.1(full VACUUM 디스크 가드와 같은 여유, storage runtime/vacuum.ts). */
const BACKUP_SPACE_FACTOR = 1.1;
/**
 * 한 번에 지울 수 있는 행 수(요청·프록시 요청·이벤트 합) — 서버 상수 하나, 설정 키 없음(개발 대장 결정, 5.1.0).
 * 나눠 지우므로 새 기록 저장은 막히지 않는다. 한도는 지우기가 작업 시간 한도(OP_TIMEOUT_MS 10분)를 넘지 않게 둔다 — 넘으면
 * 실패로 알린 뒤에도 Worker 가 계속 지워 다음 정리와 겹친다. 3.2GB 사본에서 초당 약 2,000행이라 30만 행이면 약 150초,
 * 3배 느린 컴퓨터에서도 8분 안이다.
 */
export const CLEANUP_MAX_ROWS = 300_000;
let rowLimit = CLEANUP_MAX_ROWS;

/** 테스트용 — 한도를 바꾼다(null = 기본). */
export function setCleanupRowLimit(next: number | null): void {
  rowLimit = next ?? CLEANUP_MAX_ROWS;
}

const rowsOf = (p: { rows: { requests: number; proxy_requests: number; claude_events: number } }): number =>
  p.rows.requests + p.rows.proxy_requests + p.rows.claude_events;

/** Worker 작업 하나의 시간 한도 — 수 GB 백업도 들어가게 넉넉히. 넘으면 그 단계 실패. */
const OP_TIMEOUT_MS = 10 * 60_000;

export type CleanupStep = 1 | 2 | 3;

export interface CleanupJob {
  id: number;
  days: number;
  cutoff: number;
  state: 'running' | 'done' | 'failed';
  /** 지금 도는 단계(끝났으면 마지막 단계, 실패했으면 실패한 단계). */
  step: CleanupStep;
  failed_step: CleanupStep | null;
  error: string | null;
  started_at: number;
  finished_at: number | null;
  /** 2단계 직전에 다시 센 지울 세션 수. */
  expected_sessions: number | null;
  deleted_sessions: number | null;
  /** 2단계가 도중에 실패했을 때 그 전에 지운 행 수. 세지 못했으면 null. 다시 시도하면 남은 것부터 지운다. */
  removed_rows: number | null;
  /** 만든 백업(경로는 ~/ 꼴). 건너뛰었거나 아직이면 null. */
  backup: { path: string; bytes: number } | null;
  backup_skipped: boolean;
  /** 멈췄다 이어서 끝낸 정리라 백업이 둘 남았으면 그 수와 크기. */
  kept_backups: KeptBackups | null;
  /** 정리 전후 저장 크기 차이 — 화면 "사용" 과 같은 기준(DB 본체 + WAL + 압축 보관). 3단계 전이거나 잴 수 없으면 null. */
  freed_bytes: number | null;
  /** 3단계 뒤 남은 빈 페이지 바이트. deferred 면 전체 VACUUM 을 기다리는 크기. */
  unreclaimed_bytes: number | null;
  reclaim: ReclaimOpResult['action'] | null;
  /** 3단계만 다시 돈 작업. */
  reclaim_only: boolean;
}

export interface CleanupPeriodPreview {
  days: number;
  cutoff: number;
  sessions: number;
  kept_sessions: number;
  oldest_at: number | null;
  /**
   * 줄어들 바이트 추정 — 화면 "사용" 과 같은 기준(DB 본체 + WAL + 압축 보관): 지울 행이 쓰는 페이지(행 바이트 비율 × 쓰는 페이지)
   * + 3단계가 함께 돌려줄 빈 페이지 + 비울 WAL + 지워질 압축 보관 파일. 실제 결과(job.freed_bytes)도 같은 기준이다.
   */
  estimated_bytes: number;
  /** 정리 뒤 예상 저장 크기(전체 - 추정). 전체를 잴 수 없으면 null. */
  after_bytes: number | null;
  /** 한 번에 지우기에는 행이 너무 많다(CLEANUP_MAX_ROWS) — 화면은 단추를 끄고 행 수는 말하지 않는다. */
  too_large: boolean;
  /** 함께 지워질 보관 파일 수. 여기로 옮긴 원본 요청은 DB 백업에 없어 되돌릴 수 없다 — 화면이 0 보다 크면 알린다. */
  archive_files: number;
}

export interface CleanupPreview {
  generated_at: number;
  total_bytes: number | null;
  periods: CleanupPeriodPreview[];
  /** 한도를 넘는 선택지가 하나라도 있나. */
  too_large: boolean;
  backup: {
    possible: boolean;
    /** 백업 크기 추정(DB 가 쓰는 페이지). */
    needed_bytes: number;
    /** 백업을 만들려면 비어 있어야 하는 크기. */
    required_bytes: number;
    /** 앞의 정리가 일부만 지우고 멈춰 그 백업을 지켜야 한다 — 자리가 모자라면 백업 없이 지울 수도 없다. */
    unfinished: boolean;
    free_bytes: number | null;
    /** 정해진 자리(~/ 꼴 — 가리기는 화면이 한다). */
    path: string;
  };
  auto: {
    retention_days: number;
    last_cleanup: LastCleanup | null;
    /** 다음 자동 정리가 도는 날의 시작(UTC 0시 — 그 뒤 첫 시간 점검에서 돈다, maintenance.ts todayDateString). */
    next_after: number;
  };
  job: CleanupJob | null;
}

export type StartError = 'bad_days' | 'busy' | 'stale_preview' | 'backup_unavailable' | 'backup_no_room' | 'too_large';
export type StartResult = { ok: true; job: CleanupJob } | { ok: false; status: 400 | 409; error: StartError };

// -----------------------------------------------------------------------------
// 작업 실행기 — Worker 하나에 작업 하나
// -----------------------------------------------------------------------------

type OpRunner = (op: CleanupOp) => Promise<CleanupOpResult>;

/**
 * 작업 하나를 새 Worker 에서 돌린다. 작업은 Worker 를 만든 뒤 한 번만 보낸다 — 코드를 다시 읽는 것은 그 전에 끝난다.
 * 제한 시간은 코드를 읽는 때부터 잰다. 그 안에 읽지 못하면 뒤늦게 읽혀도 Worker 를 만들지 않는다(실패로 알린 정리가 나중에 돌지 않게).
 * specOf 는 테스트가 바꾼다.
 */
export function runInWorker(op: CleanupOp, specOf: () => Promise<string> = () => runtimeWorkerSpec('cleanup-worker.ts')): Promise<CleanupOpResult> {
  return new Promise<CleanupOpResult>((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      reject(new Error(`cleanup ${op.op} timed out`));
    }, OP_TIMEOUT_MS);
    const onMainThread = (): void => {
      clearTimeout(timer);
      try {
        resolve(runCleanupOp(op));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    specOf().then((spec) => {
      if (timedOut) return;
      let worker: Worker;
      try {
        worker = new Worker(spec);
      } catch {
        onMainThread(); // Worker 를 못 쓰는 환경
        return;
      }
      (worker as unknown as { unref?: () => void }).unref?.();
      worker.onmessage = (event: MessageEvent<{ ok: boolean; value?: CleanupOpResult; error?: string }>) => {
        clearTimeout(timer);
        worker.postMessage({ type: 'close' });
        if (event.data.ok && event.data.value) resolve(event.data.value);
        else reject(new Error(event.data.error ?? `cleanup ${op.op} failed`));
      };
      // Worker 를 못 띄웠거나(빌드에 진입점이 빠짐 등) 도중에 죽으면 메인 스레드에서 다시 돈다. 모두 다시 돌려도 안전하다 —
      // 지우기는 남은 것부터 잇고, 백업·미리보기·되찾기는 같은 결과를 다시 낸다.
      worker.onerror = (event: ErrorEvent) => {
        if (timedOut) return; // 이미 실패로 알린 작업은 다시 돌지 않는다
        console.warn(`[cleanup] worker failed — running ${op.op} on the main thread: ${event.message}`);
        onMainThread();
      };
      worker.postMessage(op);
    }).catch((err: unknown) => {
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

let opRunner: OpRunner = (op) => runInWorker(op);

/** 테스트용 — 작업 실행기를 바꾼다(null = 기본 Worker). 단계 실패를 흉내 낼 때 쓴다. */
export function setCleanupOpRunner(next: OpRunner | null): void {
  opRunner = next ?? ((op) => runInWorker(op));
}

// -----------------------------------------------------------------------------
// 상태
// -----------------------------------------------------------------------------

let job: CleanupJob | null = null;
let seq = 0;
/** 지금 도는 작업의 끝 — 테스트가 기다린다. */
let running: Promise<void> | null = null;

export function currentCleanupJob(): CleanupJob | null {
  return job ? { ...job, backup: job.backup ? { ...job.backup } : null } : null;
}

/** 테스트용 — 도는 작업이 끝날 때까지 기다린다. */
export async function waitForCleanup(): Promise<void> {
  await running;
}

/** 테스트용 — 상태를 비운다. */
export function resetCleanupState(): void {
  job = null;
  running = null;
  releaseCleanupLock('manual');
}

// -----------------------------------------------------------------------------
// 미리보기
// -----------------------------------------------------------------------------

function displayPath(p: string): string {
  const home = homedir();
  return p === home || p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
}

function nextUtcMidnight(now: number): number {
  return Math.floor(now / DAY_MS) * DAY_MS + DAY_MS;
}

function fileBytes(dir: string, files: string[]): number {
  let sum = 0;
  for (const f of files) {
    try {
      sum += statSync(join(dir, f)).size;
    } catch {
      // 이미 없는 파일 — 0
    }
  }
  return sum;
}

function backupSpace(dbPath: string, neededBytes: number): { possible: boolean; free: number | null } {
  const free = getDiskFreeBytes(dirname(dbPath));
  // 여유를 잴 수 없으면 막지 않는다(디스크 가드 getDiskStatus 의 unknown 과 같은 처리).
  return { possible: free === null || free >= neededBytes * BACKUP_SPACE_FACTOR, free };
}

export async function getCleanupPreview(db: Database, now: number = Date.now()): Promise<CleanupPreview> {
  const dbPath = db.filename;
  const cutoffs = CLEANUP_PERIODS.map((d) => now - d * DAY_MS);
  // 크기만 잰다 — collectStorageUsage 의 압축 절약(CAS 통계)은 정리 뒤 15~20초 동기 계산이라 미리보기가 기다리지 않게.
  const [result, usage] = await Promise.all([
    opRunner({ op: 'preview', dbPath, cutoffs }) as Promise<PreviewOpResult>,
    collectStorageSizes({ ...defaultStoragePaths(db), dbPath }),
  ]);
  const archiveDir = getArchiveDir(db);
  const total = usage.items.db == null ? null : usage.total_bytes;
  const space = backupSpace(dbPath, result.used_bytes);
  return {
    generated_at: now,
    total_bytes: total,
    periods: result.periods.map((p, i) => {
      // 지울 것이 없으면 0 — 빈 페이지·WAL 은 정리를 돌려야 돌아오므로 0개 선택지에 보이지 않는다.
      const rowsShare = result.total_row_bytes > 0 ? Math.min(1, p.estimated_bytes / result.total_row_bytes) : 0;
      const estimated = p.sessions === 0 && p.estimated_bytes === 0 && p.expired_archive_files.length === 0
        ? 0
        : Math.round(rowsShare * result.used_bytes) + result.freelist_bytes + (usage.items.wal ?? 0)
          + fileBytes(archiveDir, p.expired_archive_files);
      return {
        days: CLEANUP_PERIODS[i],
        cutoff: p.cutoff,
        sessions: p.sessions,
        kept_sessions: p.kept_sessions,
        oldest_at: p.oldest_at,
        estimated_bytes: estimated,
        after_bytes: total == null ? null : Math.max(0, total - estimated),
        too_large: rowsOf(p) > rowLimit,
        archive_files: p.expired_archive_files.length,
      };
    }),
    too_large: result.periods.some((p) => rowsOf(p) > rowLimit),
    backup: {
      possible: space.possible,
      needed_bytes: result.used_bytes,
      required_bytes: Math.ceil(result.used_bytes * BACKUP_SPACE_FACTOR),
      unfinished: hasUnfinishedBackup(dbPath),
      free_bytes: space.free,
      path: displayPath(dirname(backupTarget(dbPath))) + '/',
    },
    auto: { retention_days: getRetentionDays(), last_cleanup: readLastCleanup(db), next_after: nextUtcMidnight(now) },
    job: currentCleanupJob(),
  };
}

// -----------------------------------------------------------------------------
// 실행
// -----------------------------------------------------------------------------

/** 화면 "사용" 의 정리 몫 — DB 본체 + WAL + 압축 보관(그래프·로그는 정리 창이 다루지 않는다). 본체를 못 재면 null. */
async function storageBytes(db: Database): Promise<number | null> {
  const dbPath = db.filename;
  const sizes = await collectStorageSizes({ ...defaultStoragePaths(db), dbPath, archiveDir: getArchiveDir(db) });
  if (sizes.items.db == null) return null;
  return sizes.items.db + (sizes.items.wal ?? 0) + (sizes.items.archive ?? 0);
}

function usedBytes(db: Database): number {
  const n = (sql: string) => Number(Object.values(db.query(sql).get() as Record<string, number>)[0]);
  return (n('PRAGMA page_count') - n('PRAGMA freelist_count')) * n('PRAGMA page_size');
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function fail(j: CleanupJob, step: CleanupStep, err: unknown): void {
  j.state = 'failed';
  j.step = step;
  j.failed_step = step;
  j.error = message(err);
  j.finished_at = Date.now();
  console.warn(`[cleanup] step ${step} failed:`, err);
}

/** 3단계 — 빈 페이지 반환 후 결과를 기록한다. 끝나면 작업을 닫는다. */
async function reclaimStep(db: Database, j: CleanupJob, bytesBefore: number | null): Promise<void> {
  const dbPath = db.filename;
  j.step = 3;
  let r: ReclaimOpResult;
  try {
    r = (await opRunner({ op: 'reclaim', dbPath })) as ReclaimOpResult;
  } catch (err) {
    fail(j, 3, err);
    record(db, j, null, true);
    return;
  }
  j.reclaim = r.action;
  j.unreclaimed_bytes = r.freelist_bytes;
  const bytesAfter = await storageBytes(db);
  j.freed_bytes = bytesBefore != null && bytesAfter != null ? Math.max(0, bytesBefore - bytesAfter) : null;
  j.kept_backups = keptBackups(dbPath);
  j.state = 'done';
  j.finished_at = Date.now();
  record(db, j, j.freed_bytes, false);
}

/** 마지막 정리 기록(저장 공간 줄) — 실패해도 정리는 끝났으므로 삼킨다. */
function record(db: Database, j: CleanupJob, freedBytes: number | null, reclaimPending: boolean): void {
  try {
    const prev = readLastCleanup(db);
    recordCleanupResult(db, {
      at: Date.now(),
      // 3단계만 다시 돌면 지운 세션 수는 앞 정리의 것이다.
      deletedSessions: j.deleted_sessions ?? (j.reclaim_only ? (prev?.deleted_sessions ?? 0) : 0),
      freedBytes,
      retentionDays: j.days,
      manual: true,
      reclaimPending,
      totalBytes: null,
    });
  } catch (err) {
    console.warn('[cleanup] result record skipped:', err);
  }
}

async function runJob(db: Database, j: CleanupJob, skipBackup: boolean): Promise<void> {
  const dbPath = db.filename;
  try {
    // 1 백업
    j.step = 1;
    if (!skipBackup) {
      try {
        const target = backupTarget(dbPath);
        const b = (await opRunner({ op: 'backup', dbPath, target })) as { bytes: number };
        j.backup = { path: displayPath(target), bytes: b.bytes };
        dropFinishedBackup(dbPath);
      } catch (err) {
        fail(j, 1, err);
        return;
      }
    }

    // 2 기록 지우기 — 직전에 다시 센다(기준선은 시작 때 고정한 cutoff).
    j.step = 2;
    const bytesBefore = await storageBytes(db);
    // 턴 단위 히트 요약(E4) — 원본을 지우기 전에 아직 찍지 않은 구간을 365일 표에 찍는다. 자동 정리
    // (maintenance.ts runCleanupNow)와 같은 인자다: 찍을 범위는 마지막 스냅숏부터 지금까지라 고른 기간과 무관하다.
    // 실패해도 정리는 이어 간다(자동 정리와 같다) — 문서 불림 기록은 그 구간만 빈다.
    await snapshotTurnHits(db, { now: Date.now(), retentionCutoff: getRetentionCutoffTs() }).catch((err) => {
      console.warn('[cleanup] turn hit summary snapshot skipped:', err);
    });
    try {
      const recount = (await opRunner({ op: 'preview', dbPath, cutoffs: [j.cutoff] })) as PreviewOpResult;
      j.expected_sessions = recount.periods[0]?.sessions ?? null;
      // 시작 뒤 기록이 늘어 한도를 넘었으면 지우지 않는다(시작 때 이미 셌다 — 드문 경우).
      if (recount.periods[0] && rowsOf(recount.periods[0]) > rowLimit) throw new Error('too_large');
      const resumed = hasUnfinishedBackup(dbPath);
      if (j.backup) markUnfinished(dbPath);
      try {
        const r = (await opRunner({ op: 'remove', dbPath, cutoff: j.cutoff })) as RemoveOpResult;
        j.deleted_sessions = r.sessions;
      } catch (err) {
        const left = await opRunner({ op: 'preview', dbPath, cutoffs: [j.cutoff] }).catch(() => null) as PreviewOpResult | null;
        // 시간이 넘어 실패로 알린 지우기는 뒤에서 더 지울 수 있다 — 지금 센 수가 0 이어도 「지운 기록은 없습니다」 가 아니라 모름(null)이고, 표시를 둔다.
        const stillRemoving = /timed out/.test(message(err));
        j.removed_rows = !stillRemoving && left?.periods[0] && recount.periods[0] ? Math.max(0, rowsOf(recount.periods[0]) - rowsOf(left.periods[0])) : null;
        if (j.backup && !resumed && j.removed_rows === 0) clearUnfinished(dbPath);
        throw err;
      }
    } catch (err) {
      fail(j, 2, err);
      return;
    } finally {
      getAnswerCache()?.forget(); // 지운 글이 화면의 마지막 답에 남지 않게 — 시간이 넘어 실패로 알린 지우기도 뒤에서 끝날 수 있다
    }
    if (j.backup) {
      try {
        clearUnfinished(dbPath);
      } catch (err) {
        // 다음 정리가 이 백업을 한 번 더 지킬 뿐이다.
        console.warn('[cleanup] unfinished mark not removed:', err);
      }
    }
    await deleteOldGraphData(j.cutoff).catch((err) => {
      console.warn('[cleanup] graph retention skipped:', err);
    });

    // 3 공간 되찾기
    await reclaimStep(db, j, bytesBefore);
  } finally {
    releaseCleanupLock('manual');
  }
}

function newJob(days: number, cutoff: number, now: number, reclaimOnly: boolean): CleanupJob {
  return {
    id: ++seq, days, cutoff, state: 'running', step: reclaimOnly ? 3 : 1, failed_step: null, error: null,
    started_at: now, finished_at: null, expected_sessions: null, deleted_sessions: null, removed_rows: 0,
    backup: null, backup_skipped: false, kept_backups: null, freed_bytes: null, unreclaimed_bytes: null, reclaim: null, reclaim_only: reclaimOnly,
  };
}

/**
 * 정리를 시작한다(배경에서 돈다 — 상태는 currentCleanupJob).
 *
 * @param cutoff 미리보기가 준 기준선. 없으면 지금 - days. 선택한 기간보다 최근이거나 하루 넘게 지난 기준선은 받지 않는다.
 * @param confirmNoBackup 백업할 공간이 없을 때 "백업 없이 지우기" 를 사용자가 고른 경우만 true.
 *   앞의 정리가 일부만 지우고 멈춘 뒤라면 그 백업과 새 백업을 둘 다 둘 자리가 있어야 한다 — 모자라면 409 backup_no_room.
 * 시작 전에 지울 행을 다시 세어 한도(CLEANUP_MAX_ROWS)를 넘으면 409 too_large — 아무것도 지우지 않는다.
 */
export async function startCleanup(
  db: Database,
  input: { days: unknown; cutoff?: unknown; confirmNoBackup?: unknown },
  now: number = Date.now(),
): Promise<StartResult> {
  const days = Number(input.days);
  if (!CLEANUP_PERIODS.includes(days as CleanupPeriod)) return { ok: false, status: 400, error: 'bad_days' };
  const latest = now - days * DAY_MS;
  const cutoff = input.cutoff == null ? latest : Number(input.cutoff);
  if (!Number.isFinite(cutoff) || cutoff > latest || latest - cutoff > PREVIEW_MAX_AGE_MS) {
    return { ok: false, status: 409, error: 'stale_preview' };
  }
  const space = backupSpace(db.filename, usedBytes(db));
  if (!space.possible && hasUnfinishedBackup(db.filename)) return { ok: false, status: 409, error: 'backup_no_room' };
  if (!space.possible && input.confirmNoBackup !== true) return { ok: false, status: 409, error: 'backup_unavailable' };
  // 표지를 먼저 잡고 센다 — 세는 사이 다른 정리가 끼어들지 않게. 넘거나 세지 못하면 풀고 돌아간다.
  if (!acquireCleanupLock('manual')) return { ok: false, status: 409, error: 'busy' };
  try {
    const counted = (await opRunner({ op: 'preview', dbPath: db.filename, cutoffs: [cutoff] })) as PreviewOpResult;
    if (counted.periods[0] && rowsOf(counted.periods[0]) > rowLimit) {
      releaseCleanupLock('manual');
      return { ok: false, status: 409, error: 'too_large' };
    }
  } catch (err) {
    releaseCleanupLock('manual');
    throw err;
  }

  const j = newJob(days, cutoff, now, false);
  j.backup_skipped = !space.possible;
  job = j;
  running = runJob(db, j, !space.possible);
  return { ok: true, job: currentCleanupJob()! };
}

/** 3단계(공간 되찾기)만 다시 — 앞 정리의 3단계가 실패했거나 서버가 다시 뜬 뒤 "되찾기 남음" 일 때. */
export function startReclaim(db: Database, now: number = Date.now()): StartResult {
  if (!acquireCleanupLock('manual')) return { ok: false, status: 409, error: 'busy' };
  const prev = job;
  const j = newJob(prev?.days ?? readLastCleanup(db)?.retention_days ?? getRetentionDays(), prev?.cutoff ?? now, now, true);
  j.deleted_sessions = prev?.deleted_sessions ?? null;
  job = j;
  running = (async () => {
    try {
      await reclaimStep(db, j, await storageBytes(db));
    } finally {
      releaseCleanupLock('manual');
    }
  })();
  return { ok: true, job: currentCleanupJob()! };
}
