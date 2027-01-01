/**
 * runtime/cleanup-ops.ts — 오래된 기록 정리(5.1 B1, F32)와 하루 정리(5.3.2)의 DB 작업. 각각 DB 경로를 받아 자기 연결을 열고 닫는다.
 *
 * 왜 따로 연결을 여나: 정리 작업은 cleanup-worker.ts(Bun Worker)에서 돈다. 메인 스레드는 그동안 수집 훅 요청을 계속 받는다.
 *   bun:sqlite 는 동기라 메인 스레드에서 오래 지우면 그동안 온 훅 요청은 응답이 늦고, 훅의 전송 제한(6초 —
 *   hooks/spyglass-collect.sh)을 넘기면 본문이 큰 기록은 사라진다. Worker 가 쓰기 잠금을 잡은 동안 메인 쓰기는 busy_timeout(5초) 안에서 기다렸다가 저장된다.
 *   Worker 를 못 쓰는 환경(테스트 등)에서는 manual-cleanup.ts 가 같은 함수를 메인 스레드에서 부른다.
 *
 *  - preview : 쓰기 막은 연결(query_only). 기준 시각마다 previewRetention + 지금 쓰는 바이트(백업 크기 추정).
 *  - backup  : `VACUUM INTO` 로 일관된 사본을 임시 파일에 쓰고 이름을 바꾼다(정해진 자리에 하나만, 결정 E2).
 *  - remove  : (수동 정리) 기준 시각 앞의 기록을 지운다. expire 와 같은 함수(removeInSteps)로 나눠 지운다 — 도중에 실패하면
 *              앞의 묶음은 지워져 있고, 다시 돌리면 남은 것부터 잇는다. 되돌릴 사본은 앞 단계의 백업이다.
 *  - reclaim : 빈 페이지 반환. auto_vacuum=INCREMENTAL 이면 조각(2048페이지까지)마다 incremental_vacuum — 조각 사이에 잠금을 놓는다.
 *              끝에 wal_checkpoint(TRUNCATE) 로 WAL 을 비운다(실패해도 단계 실패 아님).
 *              NONE·FULL 이면 전체 VACUUM 은 하지 않고 미룬다(DB 크기만큼 시간·공간이 든다 — 하루 정리의 vacuum.ts 가 맡는다).
 *  - archive : (하루 정리) 오래된 프록시 본문을 보관 파일로 옮긴다. 200건까지 한 트랜잭션이다.
 *  - expire  : (하루 정리) 보존 기간이 지난 기록을 나눠 지우고, 남은 stats 를 하루치씩 다시 집계하고, 빈 페이지를 조각마다 돌려준다.
 *              도중에 꺼지면 다음 정리가 남은 행과 stats 를 이어서 맞춘다.
 *
 * 의존성: @spyglass/storage(previewRetention·deleteOldData·FileArchiveStore·getArchiveDir·WAL_MODE_PRAGMAS)
 */
import { Database } from 'bun:sqlite';
import { chmodSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  archiveProxyBodies, deleteOldData, deleteOldestRows, FileArchiveStore, firstStepSize, getArchiveDir, nextStepSize, openForWrite, previewRetention, readRowsBefore, rebuildStatsHourly, statsHourlyDiffers, retentionTotalRowBytes,
  runVacuumMaintenance, settleUsage, WAL_MODE_PRAGMAS,
  type ArchiveStore, type RetentionPreview,
} from '@spyglass/storage';

export type CleanupOp =
  | { op: 'preview'; dbPath: string; cutoffs: number[] }
  | { op: 'backup'; dbPath: string; target: string }
  | { op: 'remove'; dbPath: string; cutoff: number }
  | { op: 'reclaim'; dbPath: string }
  | { op: 'archive'; dbPath: string; beforeTs: number }
  | { op: 'expire'; dbPath: string; cutoff: number };

export interface PreviewOpResult {
  periods: RetentionPreview[];
  /** 지금 쓰는 페이지 바이트((page_count - freelist) × page_size) — 백업 크기 추정. */
  used_bytes: number;
  /** 아직 돌려주지 않은 빈 페이지 바이트(3단계가 함께 돌려준다). */
  freelist_bytes: number;
  /** 정리 대상 표들의 전체 행 바이트 — 지울 행 바이트를 쓰는 페이지 비율로 바꿀 때 분모(storage retentionTotalRowBytes). */
  total_row_bytes: number;
}
export interface BackupOpResult { bytes: number }
export interface RemoveOpResult { sessions: number; archive_files: number }
export interface ReclaimOpResult {
  /** incremental = 빈 페이지를 돌려줌, deferred = 전체 VACUUM 이 필요해 미룸(auto_vacuum 이 INCREMENTAL 이 아님). */
  action: 'incremental' | 'deferred';
  reclaimed_bytes: number;
  /** 끝난 뒤 남은 빈 페이지 바이트 — 화면의 "아직 되찾지 못한 공간". */
  freelist_bytes: number;
}

export interface ArchiveOpResult { requests: number; chunksWritten: number; chunksFreed: number }

export type CleanupOpResult = PreviewOpResult | BackupOpResult | RemoveOpResult | ReclaimOpResult | ArchiveOpResult;

/** 한 번에 돌려줄 빈 페이지 수의 상한 — 4KB 페이지면 8MB. 조각 사이에 메인 스레드 쓰기가 끼어든다. */
const RECLAIM_PAGES_MAX = 2048;
/** 묶음 사이에 쉬는 시간 — 기다리는 저장은 길면 100ms 마다 다시 시도하므로, 그보다 짧으면 끼어들지 못한다. */
const EXPIRE_PAUSE_MS = 120;
/** 메인 스레드에서 돌 때는 쉬지 않는다 — 쉬는 동안에도 저장이 끼어들 수 없어 서버만 더 멈춘다. */
const pauseForWriters = (): void => { if (!Bun.isMainThread) Bun.sleepSync(EXPIRE_PAUSE_MS); };
const AUTO_VACUUM_INCREMENTAL = 2;

function pragmaNumber(db: Database, name: string): number {
  const row = db.query(`PRAGMA ${name}`).get() as Record<string, number> | null;
  return Number(row ? Object.values(row)[0] : 0);
}

function freelistBytes(db: Database): number {
  return pragmaNumber(db, 'freelist_count') * pragmaNumber(db, 'page_size');
}

/**
 * 읽기 연결. `{ readonly: true }` 는 WAL DB 의 -shm 파일이 없으면 열리지 않아(SQLITE_CANTOPEN — 서버가 막 닫힌 DB·사본)
 * 일반 연결로 연다. 미리보기는 query_only 로 쓰기를 막고, 백업(VACUUM INTO — 원본은 읽기만 한다)은 query_only 에서
 * 막히므로 걸지 않는다.
 */
function openForRead(dbPath: string, queryOnly: boolean): Database {
  const db = new Database(dbPath);
  db.run('PRAGMA busy_timeout = 5000');
  if (queryOnly) db.run('PRAGMA query_only = ON');
  return db;
}

/** 쓰기 연결 — 서버 연결과 같은 PRAGMA(외래 키·busy_timeout 등, storage schema.ts WAL_MODE_PRAGMAS). */
export function openWritable(dbPath: string): Database {
  return openForWrite(dbPath, (db) => {
    // connection.ts enableWalMode 와 같은 방식 — 주석을 걷고 문장마다 실행한다.
    for (const pragma of WAL_MODE_PRAGMAS.replace(/--[^\n]*/g, '').split(';').map((p) => p.trim()).filter(Boolean)) {
      db.run(pragma);
    }
  });
}

/** 미리보기 — 읽다가 일시 오류(malformed·no such table)가 나면 새 연결로 한 번만 다시 읽는다(cas-stats-worker.ts 와 같은 이유). */
export function previewOp(dbPath: string, cutoffs: number[]): PreviewOpResult {
  try {
    return previewOnce(dbPath, cutoffs);
  } catch (err) {
    if (!(err instanceof Error) || !/malformed|no such table/i.test(err.message)) throw err;
    Bun.sleepSync(100);
    return previewOnce(dbPath, cutoffs);
  }
}

function previewOnce(dbPath: string, cutoffs: number[]): PreviewOpResult {
  const db = openForRead(dbPath, true);
  try {
    const free = freelistBytes(db);
    return {
      periods: cutoffs.map((c) => previewRetention(db, c)),
      used_bytes: pragmaNumber(db, 'page_count') * pragmaNumber(db, 'page_size') - free,
      freelist_bytes: free,
      total_row_bytes: retentionTotalRowBytes(db),
    };
  } finally {
    db.close();
  }
}

export function backupOp(dbPath: string, target: string): BackupOpResult {
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  rmSync(tmp, { force: true });
  const db = openForRead(dbPath, false);
  try {
    // VACUUM INTO 는 읽기 트랜잭션 하나로 일관된 사본을 쓴다(WAL 이라 메인 스레드 쓰기를 막지 않는다).
    db.run('VACUUM INTO ?', [tmp]);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  } finally {
    db.close();
  }
  chmodSync(tmp, 0o600); // 원본 DB 와 같은 권한 — 프롬프트 원문이 들어 있다
  renameSync(tmp, target); // 하나만 둔다 — 앞 백업을 바꾼다
  return { bytes: statSync(target).size };
}

export function removeOp(dbPath: string, cutoff: number): RemoveOpResult {
  const db = openWritable(dbPath);
  try {
    return removeInSteps(db, cutoff);
  } finally {
    db.close();
  }
}

/**
 * 기준 시각 앞의 기록을 한 트랜잭션으로 지운다. 만료된 보관 파일은 커밋 뒤에 지운다(롤백되면 파일만 사라지는 일 방지).
 * stats 재집계는 경계 한 시간만(statsRebuild 'boundary') — 잠금 시간을 줄인다.
 */
function removeBefore(db: Database, cutoff: number): RemoveOpResult {
  const expired: string[] = [];
  const deferred: ArchiveStore = {
    appendDay: () => { throw new Error('archive append is not allowed during cleanup'); },
    readDay: () => [],
    exists: () => false,
    remove: (file) => { expired.push(file); },
  };
  readRowsBefore(db, cutoff);
  db.run('BEGIN IMMEDIATE');
  let sessions: number;
  try {
    sessions = deleteOldData(db, cutoff, { statsRebuild: 'boundary', archiveStore: deferred });
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  // 커밋 뒤 파일 삭제 — 실패한 파일은 색인 없이 남지만 다시 읽히지 않는다(용량만 남음). 정리를 실패로 만들지 않는다.
  const store = new FileArchiveStore(getArchiveDir(db));
  let removed = 0;
  for (const file of expired) {
    try {
      store.remove(file);
      removed += 1;
    } catch (err) {
      console.warn(`[cleanup] archive file not removed: ${file}`, err);
    }
  }
  return { sessions, archive_files: removed };
}

/**
 * WAL 을 본체에 옮기고 비운다(TRUNCATE) — 지우기 트랜잭션이 WAL 을 수십 MB 키우는데, WAL 파일은 journal_size_limit(100MB)
 * 아래에서는 줄지 않아 화면의 "줄어든 용량" 이 미리보기보다 작았다(5.1.0 2차 B1-1: WAL +40MB 가 2분 넘게 남음).
 * TRUNCATE 는 끝날 때까지 쓰기를 잠깐 막고 읽기 끝을 기다린다(busy_timeout 안). 못 비워도(busy) 단계를 실패로 보지 않는다.
 */
function truncateWal(db: Database): void {
  try {
    db.run('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch (err) {
    console.warn('[cleanup] wal checkpoint skipped:', err);
  }
}

/** 빈 페이지를 조각마다 돌려준다(auto_vacuum=INCREMENTAL 일 때만) — 조각 사이에 메인 쓰기가 끼어든다. */
function returnFreePages(db: Database): void {
  let prev = freelistBytes(db);
  let pages = firstStepSize(RECLAIM_PAGES_MAX);
  while (prev > 0) {
    const started = performance.now();
    db.run(`PRAGMA incremental_vacuum(${pages})`);
    pages = nextStepSize(pages, performance.now() - started, RECLAIM_PAGES_MAX);
    const now = freelistBytes(db);
    if (now >= prev) break;
    prev = now;
    pauseForWriters();
  }
}

export function archiveOp(dbPath: string, beforeTs: number): ArchiveOpResult {
  const db = openWritable(dbPath);
  try {
    return archiveProxyBodies(db, { beforeTs, store: new FileArchiveStore(getArchiveDir(db)) });
  } finally {
    db.close();
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** 한 트랜잭션에서 지우는 원본 행 수의 상한 — 그동안 훅 저장과 프록시 중계가 기다린다. */
const EXPIRE_ROWS_MAX = 500;

/**
 * 기준 시각 앞의 기록을 **하루치씩**, 하루치도 행 500개까지 한 트랜잭션으로 지운다 — 바쁜 날을 한 번에 지우면 메인 쓰기가
 * busy_timeout 을 넘긴다. 행은 조금씩 먼저 지우고, 세션·통계를 훑는 뒷정리는 하루에 한 번만 한다.
 */
function removeInSteps(db: Database, cutoff: number): RemoveOpResult {
  settleUsage(db, pauseForWriters); // 못 끝내면 던진다 — 세지 않은 원본은 지우지 않는다
  const total: RemoveOpResult = { sessions: 0, archive_files: 0 };
  let rows = firstStepSize(EXPIRE_ROWS_MAX);
  const remove = (before: number): void => {
    for (let heldMs; (heldMs = deleteOldestRows(db, before, rows)) !== null; pauseForWriters()) {
      rows = nextStepSize(rows, heldMs, EXPIRE_ROWS_MAX);
    }
    const r = removeBefore(db, before);
    pauseForWriters();
    total.sessions += r.sessions;
    total.archive_files += r.archive_files;
  };
  const { oldest } = db.query(`SELECT MIN(t) AS oldest FROM (SELECT MIN(timestamp) AS t FROM requests
    UNION ALL SELECT MIN(timestamp) FROM proxy_requests UNION ALL SELECT MIN(timestamp) FROM claude_events)`).get() as { oldest: number | null };
  // 밀린 날이 많아도 30번까지만 나눈다.
  const step = Math.max(DAY_MS, (cutoff - (oldest ?? cutoff)) / 30);
  for (let before = (oldest ?? cutoff) + step; before < cutoff; before += step) remove(before);
  remove(cutoff);
  return total;
}

export function expireOp(dbPath: string, cutoff: number): RemoveOpResult {
  const db = openWritable(dbPath);
  try {
    const total = removeInSteps(db, cutoff);
    // 남은 stats 도 원본과 견줘, 다른 날만 다시 집계한다(트리거가 놓친 것을 하루 한 번 바로잡는다). 견주기는 잠금 밖에서 한다 —
    // 하루치 원본을 디스크에서 읽는 동안 잠금을 잡으면 훅 저장과 프록시 중계가 1초 넘게 멈췄다. 지우고 넣는 사이에 훅 행이 끼지 않게 한 트랜잭션이다.
    const now = Date.now();
    for (let from = Math.floor(cutoff / 3_600_000) * 3_600; from * 1000 <= now; from += DAY_MS / 1000) {
      const until = from * 1000 + DAY_MS > now ? undefined : from + DAY_MS / 1000;
      if (statsHourlyDiffers(db, from, until)) db.transaction(() => rebuildStatsHourly(db, { sinceTs: from, untilTs: until, truncate: true })).immediate();
    }
    // 아니면 전체 VACUUM 이 필요하다 — 부른 쪽이 메인 스레드에서 vacuumOp 로 한다.
    if (pragmaNumber(db, 'auto_vacuum') === AUTO_VACUUM_INCREMENTAL) returnFreePages(db);
    return total;
  } finally {
    db.close();
  }
}

/** 빈 페이지를 조각마다 돌려줄 수 없는 DB 를 전체 VACUUM 으로 한 번 바꾼다. 끝날 때까지 쓰기를 막으므로 메인 스레드에서 부른다. */
export function vacuumOp(dbPath: string): void {
  const db = openWritable(dbPath);
  try {
    runVacuumMaintenance(db, dbPath);
  } finally {
    db.close();
  }
}

export function reclaimOp(dbPath: string): ReclaimOpResult {
  const db = openWritable(dbPath);
  try {
    const before = freelistBytes(db);
    if (pragmaNumber(db, 'auto_vacuum') !== AUTO_VACUUM_INCREMENTAL) {
      // 빈 페이지는 전체 VACUUM 을 기다리지만 WAL 은 지금 비운다.
      truncateWal(db);
      return { action: 'deferred', reclaimed_bytes: 0, freelist_bytes: before };
    }
    returnFreePages(db);
    truncateWal(db);
    const after = freelistBytes(db);
    return { action: 'incremental', reclaimed_bytes: Math.max(0, before - after), freelist_bytes: after };
  } finally {
    db.close();
  }
}

/** 작업 하나를 돌린다 — Worker 와 메인 스레드 대체 경로가 같이 쓴다. */
export function runCleanupOp(op: CleanupOp): CleanupOpResult {
  switch (op.op) {
    case 'preview': return previewOp(op.dbPath, op.cutoffs);
    case 'backup': return backupOp(op.dbPath, op.target);
    case 'remove': return removeOp(op.dbPath, op.cutoff);
    case 'reclaim': return reclaimOp(op.dbPath);
    case 'archive': return archiveOp(op.dbPath, op.beforeTs);
    case 'expire': return expireOp(op.dbPath, op.cutoff);
  }
}
