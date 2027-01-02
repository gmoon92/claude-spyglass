/**
 * 일별 유지보수 스케줄 — 보존 기간 초과 데이터 삭제 + VACUUM + 그래프 동기 정리.
 *
 * 변경 이유:
 *   - RDB 와 그래프 DB(LadybugDB) 의 retention 정책은 본 모듈이 단일 책임으로 결정.
 *   - 보존 기간(일수)은 `@spyglass/storage` 의 `getRetentionCutoffTs()` 가 SSoT — RDB·그래프
 *     양쪽 호출이 *같은 cutoff* 를 사용하므로 두 저장소의 데이터가 항상 일치한다.
 *   - 그래프 DB 는 *데이터 단위* DELETE 로만 정리. 폴더(`~/.spyglass/graph/`) 자체 삭제
 *     경로는 본 시스템에 존재하지 않는다 (자동 throw-away · 수동 reset 모두 제거).
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { snapshotTurnHits } from '../docs-health/turn-snapshot';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  SpyglassDatabase,
  getRetentionDays,
  getRetentionCutoffTs,
  getRawLogRetentionDays,
  getRawLogRetentionCutoffTs,
  getDiskStatus,
  getArchiveCutoffTs,
  floorToUtcDay,
  logVerbose,
  firstStepSize,
  nextStepSize,
  pruneFlushedOutbox,
  liveDataRefusal,
} from '@spyglass/storage';
import { deleteOldGraphData, getSyncCursor } from '@spyglass/storage-graph';
import { getAnswerCache } from './answer-cache';
import { PRUNE_TARGETS, LEGACY_FLAT_LOGS } from './log-paths';
import { clearCleanupFailures, recordCleanupFailure } from './cleanup-failures';
import { collectStorageUsage, dbFilesBytes, defaultStoragePaths, recordCleanupResult } from './storage-usage';
import { acquireCleanupLock, releaseCleanupLock } from './cleanup-lock';
import { vacuumOp, type ArchiveOpResult, type RemoveOpResult } from './cleanup-ops';
import { runInWorker } from './manual-cleanup';
import { graphMayOpen } from './graph-start';

const MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000; // 1시간마다 조건 체크

const SPYGLASS_DIR = join(homedir(), '.spyglass');
/**
 * 날짜 추적 파일 — `scripts/daily-cleanup.ts` 와 공유 SSoT.
 * 런타임 *상태(state)* 이므로 설정(config/)과 구분해 `state/` 아래 둔다.
 */
export const MAINTENANCE_STATE_FILE = join(SPYGLASS_DIR, 'state', 'maintenance-state.json');
/** 버킷화 이전 레거시 경로(루트 직속) — 업데이트한 기존 사용자 state 를 1회 이전. */
const LEGACY_MAINTENANCE_STATE_FILE = join(SPYGLASS_DIR, 'maintenance-state.json');
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
/** 한 번에 지우는 outbox 행 수의 상한 — 서버를 며칠 꺼 두었으면 한 번에 수십만 행이 밀린다. */
const OUTBOX_ROWS_MAX = 5_000;

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * 레거시 루트 state 파일을 `state/` 로 1회 이전한다. 신규 경로가 없고 레거시가 있을 때만
 * rename(같은 파티션). 실패는 치명 아님 — 누락 시 cleanup 이 한 번 더 도는 수준(무해).
 * (모든 사용자가 업데이트해도 마지막 cleanup 날짜를 잃지 않도록 보장)
 */
function migrateLegacyStateIfNeeded(): void {
  if (existsSync(MAINTENANCE_STATE_FILE)) return;
  if (!existsSync(LEGACY_MAINTENANCE_STATE_FILE)) return;
  try {
    mkdirSync(dirname(MAINTENANCE_STATE_FILE), { recursive: true });
    renameSync(LEGACY_MAINTENANCE_STATE_FILE, MAINTENANCE_STATE_FILE);
  } catch {
    // 권한/경합 실패 흡수 — 다음 기회 재시도.
  }
}

/** `MAINTENANCE_STATE_FILE` 에서 마지막 cleanup 날짜를 읽는다. 없거나 파싱 실패 시 null. */
export function getLastCleanupDate(): string | null {
  migrateLegacyStateIfNeeded();
  try {
    const raw = readFileSync(MAINTENANCE_STATE_FILE, 'utf-8');
    return (JSON.parse(raw) as { last_cleanup_date?: string }).last_cleanup_date ?? null;
  } catch {
    return null;
  }
}

/** 마지막 cleanup 날짜를 `MAINTENANCE_STATE_FILE` 에 기록한다. 디렉토리(state/) 없으면 생성. */
export function setLastCleanupDate(date: string): void {
  mkdirSync(dirname(MAINTENANCE_STATE_FILE), { recursive: true });
  writeFileSync(MAINTENANCE_STATE_FILE, JSON.stringify({ last_cleanup_date: date }), 'utf-8');
}

/**
 * 일자 버킷 디렉토리(`<dir>/YYYY-MM-DD.{log,jsonl}`)에서 보존 기간(cutoff) 초과 파일을 삭제한다.
 * server·collect·hook-raw 가 공유하는 단일 prune 로직 — 파일명 정규식에 맞는 것만 건드려
 * 다른 파일은 안전하다. `collect.sh`·`log-paths.ts` 가 로컬 날짜로 버킷명을 만들므로 여기서도
 * 로컬 자정으로 해석하고, 버킷이 다루는 날의 끝(다음날 0시)까지 cutoff 이전이어야 삭제한다
 * (경계에서 절대 일찍 지우지 않음).
 */
function pruneLogBuckets(dir: string, re: RegExp, cutoff: number): number {
  if (!existsSync(dir)) return 0;
  let removed = 0;
  for (const name of readdirSync(dir)) {
    const m = re.exec(name);
    if (!m) continue;
    const bucketStart = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
    if (bucketStart + ONE_DAY_MS <= cutoff) {
      try {
        unlinkSync(join(dir, name));
        removed++;
      } catch {
        // 동시 회전/권한 등으로 실패해도 다음 날 재시도 — 흡수.
      }
    }
  }
  return removed;
}

/** 버킷화 이전의 단일 누적 로그 파일(고아) 1회성 제거 — best-effort, 실패 흡수. */
function removeLegacyFlatLogs(): void {
  for (const file of LEGACY_FLAT_LOGS) {
    try {
      if (existsSync(file)) unlinkSync(file);
    } catch {
      // 권한/경합 실패는 흡수 — 다음 cleanup 에서 재시도.
    }
  }
}

/** 메인 스레드에서 돈다 — 묶음 사이마다 밀린 훅·프록시를 먼저 받는다. */
async function pruneOutbox(database: SpyglassDatabase, cutoff: number): Promise<number> {
  let total = 0;
  for (let limit = firstStepSize(OUTBOX_ROWS_MAX); ; ) {
    const started = performance.now();
    const removed = pruneFlushedOutbox(database.instance, getSyncCursor().current, cutoff, limit);
    total += removed;
    if (removed < limit) return total;
    limit = nextStepSize(limit, performance.now() - started, OUTBOX_ROWS_MAX);
    await Bun.sleep(1);
  }
}

export interface CleanupResult {
  date: string;
  deletedSessions: number;
  retentionDays: number;
  /** server·collect·hook-raw 일자 버킷에서 삭제한 파일 총합. */
  prunedLogBuckets: number;
  /** 로그 버킷 보존 일수 (raw 원장 SSoT 공유, 기본 7일). */
  logRetentionDays: number;
}

/**
 * 실제 정리 작업 SSoT — RDB 삭제 + VACUUM + 그래프 정리 + raw-log 버킷 정리.
 *
 * `scripts/daily-cleanup.ts`(CLI 흐름)와 `runDailyMaintenanceIfNeeded`(서버 런타임) 양쪽이
 * 이 함수를 공유한다. 날짜 체크·기록은 호출자 책임이므로 이 함수는 항상 실행한다.
 *
 * SPYGLASS_RETENTION_DAYS 환경변수로 보존 기간 설정 (기본: 30일, SSoT: storage/runtime/retention.ts)
 *
 * 순서:
 *   1) RDB 정리 + 빈 페이지 반환(cleanup-ops.ts expire) — 정리 Worker 에서 돈다. 메인 스레드는 그동안 훅·프록시를 받는다
 *   2) 그래프 정리 (`deleteOldGraphData`) — 비동기, 실패는 흡수
 *   3) 로그 버킷 정리 (server·collect·hook-raw) + 레거시 평탄 파일 제거 — 실패는 흡수
 */
export async function runCleanupNow(database: SpyglassDatabase): Promise<CleanupResult> {
  // 0) Archive 이주 (선택 — SPYGLASS_ARCHIVE_DAYS 설정 시에만). retention 삭제 '앞'에서 Hot→Warm 이동.
  //    best-effort: 실패는 흡수(자동업데이트·retention 체인 안 깨짐, vacuum.ts 정신).
  await archiveOldDataIfEnabled(database);

  const retentionDays = getRetentionDays();
  const cutoff = getRetentionCutoffTs();
  // 회수 용량 — 정리 전후 DB(본체+WAL) 크기 차이(저장 공간 줄, 4.17 F30). 잴 수 없으면 null.
  const dbPath = database.getStatus().path;
  const bytesBefore = await dbFilesBytes(dbPath);
  // 턴 단위 히트 요약(5.1 E4) — 원본을 지우기 전에 묶음별 판정을 365일 표에 찍는다. 실패해도 정리는 이어 간다.
  await snapshotTurnHits(database.instance, { now: Date.now(), retentionCutoff: cutoff }).catch((err) => {
    console.warn('[Maintenance] turn hit summary snapshot skipped:', err);
  });
  let deletedSessions: number;
  try {
    ({ sessions: deletedSessions } = (await runInWorker({ op: 'expire', dbPath, cutoff })) as RemoveOpResult);
    // 전체 VACUUM 이 필요한 DB(auto_vacuum 이 아직 INCREMENTAL 이 아님)는 그것만 메인 스레드에서 한 번 한다 — Worker 에서 하면
    // 그동안 온 훅 쓰기가 busy_timeout(5초)을 넘겨 사라진다. 메인이 멈추면 작은 기록은 늦어질 뿐이고,
    // 훅의 전송 제한(6초)보다 오래 멈추면 본문이 큰 기록만 사라진다.
    if ((database.instance.query('PRAGMA auto_vacuum').get() as { auto_vacuum: number }).auto_vacuum !== 2) vacuumOp(dbPath);
  } catch (err) {
    try {
      recordCleanupFailure(database.instance, err);
    } catch (e) {
      // DB 에 쓰지 못해 실패한 때 — 원래 오류를 가리지 않는다.
      console.warn('[Maintenance] cleanup failure not recorded:', e);
    }
    throw err;
  }
  clearCleanupFailures(database.instance);

  if (await graphMayOpen()) {
    await deleteOldGraphData(cutoff).catch((err) => {
      console.warn('[Maintenance] graph retention skipped:', err);
    });
  }

  // 그래프 반영이 끝난 outbox 중 보존 기간 밖 행 정리(dead 는 남김). 실패는 흡수.
  try {
    const pruned = await pruneOutbox(database, cutoff);
    if (pruned > 0) logVerbose(`[Maintenance] pruned ${pruned} flushed outbox row(s)`);
  } catch (err) {
    console.warn('[Maintenance] outbox prune skipped:', err);
  }

  let prunedLogBuckets = 0;
  try {
    const logCutoff = getRawLogRetentionCutoffTs();
    for (const { dir, re } of PRUNE_TARGETS) {
      prunedLogBuckets += pruneLogBuckets(dir, re, logCutoff);
    }
    removeLegacyFlatLogs();
  } catch (err) {
    console.warn('[Maintenance] log-bucket prune skipped:', err);
  }

  // 정리 결과와 하루 크기 표본을 남긴다 — 화면 "오늘 03:00 정리 · 30일 지난 세션 12개" 와 하루 증가의 근거.
  //   기록 실패는 흡수한다(정리는 이미 끝났다).
  try {
    const bytesAfter = await dbFilesBytes(dbPath);
    const freedBytes = bytesBefore != null && bytesAfter != null ? Math.max(0, bytesBefore - bytesAfter) : null;
    const usage = await collectStorageUsage(database.instance, { ...defaultStoragePaths(database.instance), dbPath });
    recordCleanupResult(database.instance, {
      at: Date.now(), deletedSessions, freedBytes, retentionDays, totalBytes: usage.items.db == null ? null : usage.total_bytes,
    });
  } catch (err) {
    console.warn('[Maintenance] cleanup result record skipped:', err);
  }

  return {
    date: todayDateString(),
    deletedSessions,
    retentionDays,
    prunedLogBuckets,
    logRetentionDays: getRawLogRetentionDays(),
  };
}

/**
 * Archive 스텝 — `SPYGLASS_ARCHIVE_DAYS`(기본 7일)이 지난 **proxy 본문 조각만** 날짜별 압축 파일로 옮긴다.
 *
 * 행 단위 이주(archiveOldData: requests·claude_events 행, archiveOldStats: 집계 버킷)는 기본 경로에서 쓰지 않는다 —
 * 세션 턴·세션 요약·서브에이전트 통계·메타 문서 사용 집계·도구 통계 등이 Hot 행만 읽어, 7일 경계로 행을 옮기면
 * 7~30일 데이터가 그 조회들에서 사라진다(2026-12-07 점검). 공간의 대부분은 proxy 본문 조각(artifacts)이고,
 * 그것만 옮기면 행 조회는 그대로 둔 채 DB 를 가볍게 할 수 있다(archive/archive-proxy-bodies.ts).
 * best-effort: 실패는 흡수(retention·자동업데이트 체인 보호).
 */
async function archiveOldDataIfEnabled(database: SpyglassDatabase): Promise<void> {
  const archiveCutoff = getArchiveCutoffTs();
  if (archiveCutoff == null) return; // 0 으로 끈 경우
  try {
    // UTC 일 경계로 내림 — Archive 파일이 하루 단위라 한 날을 반만 옮기지 않는다.
    const beforeTs = floorToUtcDay(archiveCutoff);
    const r = (await runInWorker({ op: 'archive', dbPath: database.getStatus().path, beforeTs })) as ArchiveOpResult;
    if (r.requests > 0) {
      logVerbose(`[Maintenance] archived proxy bodies: ${r.requests} request(s), ${r.chunksWritten} chunk(s) written, ${r.chunksFreed} freed`);
    }
  } catch (err) {
    console.warn('[Maintenance] archive migration skipped:', err);
  }
}

/**
 * 오늘 아직 cleanup을 실행하지 않았으면 실행한다.
 * - 서버 시작 시 즉시 호출
 * - 이후 1시간 간격 인터벌에서도 호출 (날짜가 바뀐 시점을 놓치지 않기 위해)
 */
async function runDailyMaintenanceIfNeeded(database: SpyglassDatabase): Promise<void> {
  // DB 경로만 임시로 받은 테스트·워크트리 서버가 실제 홈의 로그를 지우고 날짜를 적으면, 운영 서버가 그날 정리를 건너뛴다.
  if (liveDataRefusal(MAINTENANCE_STATE_FILE, import.meta.dir)) return;
  const today = todayDateString();
  if (getLastCleanupDate() === today) return;
  // 사용자가 연 정리가 도는 중이면 이번 시각은 건너뛴다 — 날짜가 그대로라 다음 점검(1시간 뒤)에 다시 온다.
  if (!acquireCleanupLock('daily')) return;
  try {

    const result = await runCleanupNow(database);
    setLastCleanupDate(today);
    logVerbose(
      `[Maintenance] Cleanup done (${result.date}): removed ${result.deletedSessions} sessions older than ${result.retentionDays}d (RDB + graph), ` +
        `pruned ${result.prunedLogBuckets} log buckets older than ${result.logRetentionDays}d`
    );
  } catch (err) {
    console.warn('[Maintenance] Cleanup failed:', err);
  } finally {
    getAnswerCache()?.forget(); // 지운 글이 화면의 마지막 답에 남지 않게 — 도중에 실패해도 앞의 날은 지워졌다
    releaseCleanupLock('daily');
  }
}

/**
 * `~/.spyglass` 파일시스템 여유가 warn/critical 이면 경고. 디스크 풀로 인한 write I/O
 * hang(프로세스 uninterruptible → 좀비 → 포트/락 미회수)을 운영자가 사전에 인지하도록
 * 한다. critical 시 raw/diag 기록은 disk-space SSoT 가드가 자동 중단(diag-log·collect.sh).
 */
function logDiskStatusIfLow(): void {
  const { status, freeBytes } = getDiskStatus(SPYGLASS_DIR);
  if (status === 'ok' || status === 'unknown') return;
  const mb = freeBytes !== null ? Math.round(freeBytes / (1024 * 1024)) : '?';
  if (status === 'critical') {
    console.warn(
      `[Maintenance] DISK CRITICAL: ${mb}MB free at ${SPYGLASS_DIR} — raw/diag logging suppressed. ` +
        `Free up space to avoid write I/O stalls (can hang the server).`
    );
  } else {
    console.warn(`[Maintenance] disk low: ${mb}MB free at ${SPYGLASS_DIR}.`);
  }
}

let maintenanceTimer: ReturnType<typeof setInterval> | null = null;

export function startMaintenanceSchedule(database: SpyglassDatabase): void {
  // 부팅 직후 즉시 실행 — async 결과는 await 하지 않음 (부팅 lifecycle 봉쇄 금지).
  logDiskStatusIfLow();
  void runDailyMaintenanceIfNeeded(database);
  maintenanceTimer = setInterval(
    () => {
      logDiskStatusIfLow();
      void runDailyMaintenanceIfNeeded(database);
    },
    MAINTENANCE_INTERVAL_MS
  );
}

export function stopMaintenanceSchedule(): void {
  if (maintenanceTimer) {
    clearInterval(maintenanceTimer);
    maintenanceTimer = null;
  }
}
