/**
 * runtime/storage-usage.ts — 저장 공간 표시(4.17 F30, 최종본 5절)의 기록과 계산.
 *
 * 책임:
 *  - 자동 정리(runCleanupNow)가 끝나면 결과(시각·지운 세션 수·회수 용량·보존 일수)를 metadata 에 남긴다.
 *    예전에는 로그에만 남아 화면이 "오늘 03:00 정리 · 30일 지난 세션 12개" 를 보일 수 없었다.
 *  - 같은 때 전체 크기를 하루 하나씩 표본으로 남겨(최근 8개) 하루 증가를 낸다 — 표본 7개 전에는 null.
 *  - GET /api/settings/storage 응답: 항목별 크기(DB 본체·WAL·그래프·압축 보관·로그), 압축 절약, 디스크 여유,
 *    하루 증가, 마지막 정리. 잴 수 없는 항목은 null(화면은 "확인할 수 없음").
 *  새 설정 키·새 표를 만들지 않는다(metadata 키 두 개). 정리 정책 자체는 바꾸지 않는다(E3).
 *
 * 의존성: @spyglass/storage(metadata·getArchiveDir·getDiskFreeBytes·getCasStats), @spyglass/storage-graph(getGraphDir),
 *   runtime/config(DB_PATH), runtime/dir-size.
 * 호출 흐름: runtime/maintenance.ts runCleanupNow → recordCleanupResult
 *           routes/settings.ts GET /api/settings/storage → collectStorageUsage
 */
import type { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { getArchiveDir, getCasStats, getDiskFreeBytes, getMetadata, setMetadata, type CasStats } from '@spyglass/storage';
import { getGraphDir } from '@spyglass/storage-graph';
import { keptBackups, type KeptBackups } from './cleanup-backup';
import { DB_PATH } from './config';
import { dirSizeBytes } from './dir-size';
import { runtimeWorkerSpec } from './worker-code';

export const CLEANUP_KEY = 'maintenance.last_cleanup';
export const SIZE_SAMPLES_KEY = 'maintenance.size_samples';
/** 남기는 하루 크기 표본 수 — 7일 차이를 재려면 8개. */
const MAX_SAMPLES = 8;
/** 하루 증가를 내는 최소 표본 수(최종본 5절: 7일 표본 뒤 7일 평균). */
const MIN_SAMPLES = 7;
const DAY_MS = 86_400_000;

export interface LastCleanup {
  at: number;
  deleted_sessions: number;
  /** 정리 전후 DB(본체+WAL) 크기 차이. 잴 수 없었으면 null. */
  freed_bytes: number | null;
  retention_days: number;
  /** 사용자가 연 오래된 기록 정리(5.1 B1)면 true. 자동 정리는 false. */
  manual: boolean;
  /** 기록은 지웠지만 공간 되찾기가 실패해 남은 정리(화면 "마지막 정리 되찾기 남음"). */
  reclaim_pending: boolean;
}

export interface SizeSample {
  at: number;
  bytes: number;
}

export interface CleanupRecordInput {
  at: number;
  deletedSessions: number;
  freedBytes: number | null;
  retentionDays: number;
  manual?: boolean;
  reclaimPending?: boolean;
  /** 정리 뒤 전체 저장 크기 — 하루 증가 표본. 모르면 null(표본을 남기지 않는다). */
  totalBytes: number | null;
}

/** 로컬 날짜 키(같은 날 표본은 하나). */
function localDateKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function parseJson(raw: string | null): unknown {
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function readLastCleanup(db: Database): LastCleanup | null {
  const v = parseJson(getMetadata(db, CLEANUP_KEY)) as Partial<LastCleanup> | null;
  if (!v || !isNum(v.at) || !isNum(v.deleted_sessions) || !isNum(v.retention_days)) return null;
  return {
    at: v.at,
    deleted_sessions: v.deleted_sessions,
    freed_bytes: isNum(v.freed_bytes) ? v.freed_bytes : null,
    retention_days: v.retention_days,
    manual: v.manual === true,
    reclaim_pending: v.reclaim_pending === true,
  };
}

export function readSizeSamples(db: Database): SizeSample[] {
  const v = parseJson(getMetadata(db, SIZE_SAMPLES_KEY));
  if (!Array.isArray(v)) return [];
  return v.filter((s): s is SizeSample => !!s && isNum((s as SizeSample).at) && isNum((s as SizeSample).bytes));
}

/** 정리 결과와 하루 크기 표본을 남긴다. 실패해도 정리 자체는 이미 끝났으므로 호출처가 삼킨다. */
export function recordCleanupResult(db: Database, r: CleanupRecordInput): void {
  const last: LastCleanup = {
    at: r.at,
    deleted_sessions: r.deletedSessions,
    freed_bytes: r.freedBytes,
    retention_days: r.retentionDays,
    manual: r.manual === true,
    reclaim_pending: r.reclaimPending === true,
  };
  setMetadata(db, CLEANUP_KEY, JSON.stringify(last));
  scheduleCasRecompute(); // 정리로 조각이 지워졌다 — 값은 두고 배경에서 다시 센다(메인 스레드를 막지 않는다)
  if (r.totalBytes == null) return;
  const key = localDateKey(r.at);
  const samples = readSizeSamples(db).filter((s) => localDateKey(s.at) !== key);
  samples.push({ at: r.at, bytes: r.totalBytes });
  samples.sort((a, b) => a.at - b.at);
  setMetadata(db, SIZE_SAMPLES_KEY, JSON.stringify(samples.slice(-MAX_SAMPLES)));
}

/** 하루 증가(바이트, 줄면 음수). 표본 7개 미만이면 null. 처음과 끝의 차이를 지난 날 수로 나눈다. */
export function dailyGrowthBytes(samples: SizeSample[]): number | null {
  if (samples.length < MIN_SAMPLES) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const days = (last.at - first.at) / DAY_MS;
  if (days <= 0) return null;
  return Math.round((last.bytes - first.bytes) / days);
}

async function fileSize(path: string): Promise<number | null> {
  try { return (await stat(path)).size; } catch { return null; }
}

/** DB 본체 + WAL 크기 — 정리 전후 회수 용량 계산에도 쓴다. 본체를 못 재면 null. */
export async function dbFilesBytes(dbPath: string = DB_PATH): Promise<number | null> {
  const main = await fileSize(dbPath);
  if (main == null) return null;
  return main + ((await fileSize(`${dbPath}-wal`)) ?? 0);
}

/**
 * 압축 절약(CAS) 통계 — 메인 스레드 밖에서 세고, 읽는 쪽은 기다리지 않는다(5.1.0).
 *
 * getCasStats 는 artifacts 전체 합이라 운영 사본에서 6~20초 걸린다. 예전에는 10분 메모가 지나거나 정리 직후 첫 읽기가
 * 메인 스레드에서 다시 세어, 그동안 서버의 모든 요청이 멈췄다(/api/status 6.2초 실측).
 *  - peekCasStats: 있는 값을 바로 준다. 값이 없거나 10분이 지났거나 정리 뒤면 Worker(cas-stats-worker.ts)로 다시 세기를
 *    띄우고(한 번에 하나), 그동안은 이전 값(stale) 또는 없음(computing)을 알린다.
 *  - scheduleCasRecompute: 정리가 끝나면 값을 지우지 않고 다시 세기만 띄운다 — 화면은 다 셀 때까지 이전 값을 본다.
 *  - Worker 를 못 띄우면(빌드에 진입점이 빠짐 등) 메인 스레드에서 센다(예전과 같은 동작).
 * 값은 DB 파일 경로마다 둔다(테스트처럼 다른 DB 가 섞이지 않게).
 */
const CAS_TTL_MS = 10 * 60_000;

/** 'ready' = 10분 안의 값, 'stale' = 이전 값을 주며 다시 세는 중, 'computing' = 아직 값이 없음(처음 세는 중). */
export type CasState = 'ready' | 'stale' | 'computing';

type CasRunner = (dbPath: string) => Promise<CasStats>;

/** 메인 스레드 대체 경로 — Worker 와 같은 연결 설정. */
function computeCasInline(dbPath: string): CasStats {
  const { Database } = require('bun:sqlite') as typeof import('bun:sqlite');
  const db = new Database(dbPath, { readwrite: true, create: false }); // 없는 파일을 새로 만들지 않는다
  try {
    db.run('PRAGMA busy_timeout = 5000');
    db.run('PRAGMA query_only = ON');
    return getCasStats(db);
  } finally {
    db.close();
  }
}

async function runCasInWorker(dbPath: string): Promise<CasStats> {
  const spec = await runtimeWorkerSpec('cas-stats-worker.ts');
  let worker: Worker;
  try {
    worker = new Worker(spec);
  } catch {
    return computeCasInline(dbPath);
  }
  (worker as unknown as { unref?: () => void }).unref?.();
  return new Promise<CasStats>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<{ ok: boolean; value?: CasStats; error?: string }>) => {
      worker.postMessage({ type: 'close' });
      if (event.data.ok && event.data.value) resolve(event.data.value);
      else reject(new Error(event.data.error ?? 'cas stats worker failed'));
    };
    worker.onerror = (event: ErrorEvent) => {
      console.warn(`[storage] cas stats worker failed — counting on the main thread: ${event.message}`);
      try {
        resolve(computeCasInline(dbPath));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    worker.postMessage({ dbPath });
  });
}

let casRunner: CasRunner = runCasInWorker;

/** 세는 방법을 바꾼다(null = 기본 Worker) — 테스트가 느린 계산·실패를 흉내 낼 때 쓴다. */
export function setCasStatsRunner(next: CasRunner | null): void {
  casRunner = next ?? runCasInWorker;
}

interface CasEntry {
  stats: CasStats | null;
  at: number;
  /** 정리 뒤 — 다음 읽기에서 다시 센다(값은 그대로 준다). */
  dirty: boolean;
  inflight: Promise<void> | null;
}
const casEntries = new Map<string, CasEntry>();
/**
 * resetCasStats 가 올리는 세대 — 세는 도중 값을 버렸으면(테스트 사이, DB 를 바꿈) 그 전에 띄운 세기의 늦은 결과를
 * 새 값으로 쓰지 않는다(5.1.0 릴리스 막음: 전체 검사에서 Worker 결과가 null 로 흔들림).
 */
let casGeneration = 0;

function kickCas(dbPath: string, e: CasEntry): void {
  if (e.inflight) return;
  const gen = casGeneration;
  e.dirty = false; // 세는 도중 정리가 끝나면 다시 dirty 가 되어 다음 읽기가 또 센다
  e.inflight = casRunner(dbPath)
    .then((stats) => {
      if (gen !== casGeneration || casEntries.get(dbPath) !== e) return; // 버린 세대·바뀐 항목의 늦은 결과
      e.stats = stats;
      e.at = Date.now();
    })
    .catch((err: unknown) => { console.warn(`[storage] cas stats skipped (${dbPath}):`, err); })
    .finally(() => { e.inflight = null; });
}

/** 압축 절약 통계 — 기다리지 않는다. 필요하면 배경에서 다시 세기를 띄운다. */
export function peekCasStats(db: Database, now: number = Date.now()): { stats: CasStats | null; state: CasState } {
  const dbPath = db.filename;
  let e = casEntries.get(dbPath);
  if (!e) casEntries.set(dbPath, (e = { stats: null, at: 0, dirty: false, inflight: null }));
  // 다시 세는 중이면 지금 값은 이전 값이다(stale) — 정리 직후 scheduleCasRecompute 가 띄운 경우도 같다.
  const fresh = e.stats !== null && !e.dirty && e.inflight === null && now - e.at < CAS_TTL_MS;
  if (!fresh) kickCas(dbPath, e);
  return { stats: e.stats, state: fresh ? 'ready' : e.stats ? 'stale' : 'computing' };
}

/**
 * 정리 뒤 — 값은 두고 다시 세기만 띄운다(본 적 있는 DB 마다). 파일이 사라진 DB 는 항목을 지우고 세지 않는다
 * (테스트처럼 임시 DB 를 지운 뒤 다른 DB 의 정리가 이것을 부르면, 없는 경로를 열어 빈 파일을 만들고
 * "no such table" 경고를 냈다). 운영은 DB 하나라 그 DB 만 다시 센다.
 */
export function scheduleCasRecompute(): void {
  for (const [dbPath, e] of casEntries) {
    if (!existsSync(dbPath)) { casEntries.delete(dbPath); continue; }
    e.dirty = true;
    kickCas(dbPath, e);
  }
}

/** 배경에서 세는 중이면 끝날 때까지 기다린다(테스트·예열). */
export async function waitForCasStats(db: Database): Promise<void> {
  await casEntries.get(db.filename)?.inflight;
}

/** 값을 모두 버린다(테스트). */
export function resetCasStats(): void {
  casEntries.clear();
  casGeneration += 1;
}

export interface StorageUsage {
  /** 잴 수 있는 항목의 합(잴 수 없는 항목은 빼고). */
  total_bytes: number;
  items: { db: number | null; wal: number | null; graph: number | null; archive: number | null; logs: number | null };
  /** 같은 내용 한 번만 저장(CAS)으로 아낀 바이트 — 화면 "압축으로 n GB 아낌". 아직 세지 못했으면 null. */
  saved_bytes: number | null;
  /** saved_bytes 상태 — computing 이면 화면은 "계산 중"(null 이라도 "확인할 수 없음" 이 아니다). */
  saved_state: CasState;
  disk_free_bytes: number | null;
  daily_growth_bytes: number | null;
  last_cleanup: LastCleanup | null;
  /** 멈췄다 이어서 끝낸 정리가 남긴 백업 둘(total_bytes 에는 들지 않는다). 하나거나 없으면 null. */
  kept_backups: KeptBackups | null;
}

export interface StoragePaths {
  dbPath: string;
  graphDir: string;
  archiveDir: string;
  logsDir: string;
}

export function defaultStoragePaths(db: Database): StoragePaths {
  return {
    dbPath: DB_PATH,
    graphDir: getGraphDir(),
    archiveDir: getArchiveDir(db),
    logsDir: join(homedir(), '.spyglass', 'logs'),
  };
}

/**
 * 항목별 크기와 합계만 — 압축 절약(CAS 통계)은 재지 않는다. 오래된 기록 정리 미리보기(5.1 B1)가 쓴다:
 * CAS 통계는 운영 사본에서 6~20초 걸리는 계산이라(peekCasStats — 배경 Worker) 미리보기는 그 값을 쓰지 않는다.
 */
export async function collectStorageSizes(paths: StoragePaths): Promise<{ total_bytes: number; items: StorageUsage['items'] }> {
  const [dbMain, wal, graph, archive, logs] = await Promise.all([
    fileSize(paths.dbPath),
    fileSize(`${paths.dbPath}-wal`),
    dirSizeBytes(paths.graphDir).catch(() => null),
    dirSizeBytes(paths.archiveDir).catch(() => null),
    dirSizeBytes(paths.logsDir).catch(() => null),
  ]);
  const items = { db: dbMain, wal, graph, archive, logs };
  return { total_bytes: Object.values(items).reduce<number>((s, v) => s + (v ?? 0), 0), items };
}

/** GET /api/settings/storage 응답 — 항목마다 실패를 따로 흡수한다(한 항목 실패가 줄 전체를 지우지 않게). */
export async function collectStorageUsage(db: Database, paths: StoragePaths = defaultStoragePaths(db)): Promise<StorageUsage> {
  const { total_bytes, items } = await collectStorageSizes(paths);
  const cas = peekCasStats(db);
  return {
    total_bytes,
    items,
    saved_bytes: cas.stats?.savedBytes ?? null,
    saved_state: cas.state,
    disk_free_bytes: getDiskFreeBytes(dirname(paths.dbPath)),
    daily_growth_bytes: dailyGrowthBytes(readSizeSamples(db)),
    last_cleanup: readLastCleanup(db),
    kept_backups: keptBackups(paths.dbPath),
  };
}

