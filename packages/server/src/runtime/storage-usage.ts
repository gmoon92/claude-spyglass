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
import { stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { getArchiveDir, getCasStats, getDiskFreeBytes, getMetadata, setMetadata, type CasStats } from '@spyglass/storage';
import { getGraphDir } from '@spyglass/storage-graph';
import { DB_PATH } from './config';
import { dirSizeBytes } from './dir-size';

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
  clearCasStatsCache(); // 정리로 조각이 지워졌다 — 압축 절약을 다음에 다시 센다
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
 * 압축 절약(CAS) 통계 메모 — 집계가 운영 사본에서 약 1.9초라(artifacts 전체 합) 저장 공간 줄·sqlite/info 가 느렸다
 * (검증 팀: /api/settings/storage 4.5초, sqlite/info 9초). 분 단위로 바뀌는 숫자가 아니라 10분 메모하고,
 * 자동 정리 뒤에는 비운다(recordCleanupResult 가 부른다).
 */
const CAS_TTL_MS = 10 * 60_000;
const casMemo = new WeakMap<Database, { at: number; gen: number; stats: CasStats }>();
/** clearCasStatsCache 가 올리는 세대 — 세대가 다른 메모는 버린다(WeakMap 은 통째로 비울 수 없다). */
let casGeneration = 0;

export function cachedCasStats(db: Database, now: number = Date.now(), compute: (d: Database) => CasStats = getCasStats): CasStats {
  const m = casMemo.get(db);
  if (m && m.gen === casGeneration && now - m.at < CAS_TTL_MS) return m.stats;
  const stats = compute(db);
  casMemo.set(db, { at: now, gen: casGeneration, stats });
  return stats;
}

/** 메모를 비운다(정리 뒤·테스트). */
export function clearCasStatsCache(): void {
  casGeneration += 1;
}

export interface StorageUsage {
  /** 잴 수 있는 항목의 합(잴 수 없는 항목은 빼고). */
  total_bytes: number;
  items: { db: number | null; wal: number | null; graph: number | null; archive: number | null; logs: number | null };
  /** 같은 내용 한 번만 저장(CAS)으로 아낀 바이트 — 화면 "압축으로 n GB 아낌". */
  saved_bytes: number | null;
  disk_free_bytes: number | null;
  daily_growth_bytes: number | null;
  last_cleanup: LastCleanup | null;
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
 * CAS 통계는 운영 사본에서 15~20초 걸리는 동기 계산이라(cachedCasStats, 정리 뒤 캐시가 비면 다시 잰다) 미리보기가 기다리지 않게.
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
  let saved: number | null = null;
  try { saved = cachedCasStats(db).savedBytes; } catch { saved = null; }
  return {
    total_bytes,
    items,
    saved_bytes: saved,
    disk_free_bytes: getDiskFreeBytes(dirname(paths.dbPath)),
    daily_growth_bytes: dailyGrowthBytes(readSizeSamples(db)),
    last_cleanup: readLastCleanup(db),
  };
}

