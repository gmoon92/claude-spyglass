/**
 * 저장 공간 표시(4.17 F30, 최종본 5절) — 마지막 자동 정리 결과·하루 증가·GET /api/settings/storage.
 *
 * 재현한 빈칸: 서버는 매일 원본 30일 지난 기록을 지우지만 결과를 로그에만 남겨, 화면은 "데이터 237.2 MB" 한 줄뿐이고
 *   "오늘 03:00 정리 · 30일 지난 세션 12개" 를 보일 근거가 없었다. 하루 증가도 표본이 없어 낼 수 없었다.
 * 결정: 정리 결과와 하루 크기 표본을 metadata 에 남긴다(새 설정 키·새 표 없음). 표본 7개 전에는 하루 증가 null.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, setMetadata } from '@spyglass/storage';
import { apiRouter } from '../api';
import {
  CLEANUP_KEY, SIZE_SAMPLES_KEY, dailyGrowthBytes, readLastCleanup, readSizeSamples, recordCleanupResult,
} from '../runtime/storage-usage';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-storage-usage-${SUFFIX}.db`);
let db: SpyglassDatabase;

beforeAll(() => { db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true }); });
afterAll(() => {
  db.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});
beforeEach(() => {
  db.instance.run(`DELETE FROM metadata WHERE key IN ('${CLEANUP_KEY}', '${SIZE_SAMPLES_KEY}')`);
});

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1, 18); // 로컬 03:00 근처 — 값 자체는 중요하지 않다

describe('정리 결과 기록', () => {
  it('정리 전에는 null, 정리 뒤에는 시각·지운 세션 수·회수 용량·보존 일수', () => {
    expect(readLastCleanup(db.instance)).toBeNull();
    recordCleanupResult(db.instance, { at: T0, deletedSessions: 12, freedBytes: 4_200_000, retentionDays: 30, totalBytes: 380_000_000 });
    expect(readLastCleanup(db.instance)).toEqual({ at: T0, deleted_sessions: 12, freed_bytes: 4_200_000, retention_days: 30, manual: false, reclaim_pending: false });
  });

  it('회수 용량을 잴 수 없으면 null 로 남긴다(0 으로 바꾸지 않는다)', () => {
    recordCleanupResult(db.instance, { at: T0, deletedSessions: 0, freedBytes: null, retentionDays: 30, totalBytes: null });
    expect(readLastCleanup(db.instance)?.freed_bytes).toBeNull();
    expect(readSizeSamples(db.instance)).toEqual([]); // 크기를 모르면 표본도 남기지 않는다
  });

  it('깨진 값이 들어 있으면 null — 화면이 "정리 기록 없음" 으로 보인다', () => {
    setMetadata(db.instance, CLEANUP_KEY, '{not json');
    expect(readLastCleanup(db.instance)).toBeNull();
  });
});

describe('하루 크기 표본과 하루 증가', () => {
  it('하루에 하나만(같은 날 다시 정리하면 덮어쓴다), 최근 8개만 남긴다', () => {
    for (let d = 0; d < 10; d++) {
      recordCleanupResult(db.instance, { at: T0 + d * DAY, deletedSessions: 0, freedBytes: 0, retentionDays: 30, totalBytes: 100 + d });
    }
    recordCleanupResult(db.instance, { at: T0 + 9 * DAY + 3_600_000, deletedSessions: 0, freedBytes: 0, retentionDays: 30, totalBytes: 999 });
    const s = readSizeSamples(db.instance);
    expect(s).toHaveLength(8);
    expect(s[0].bytes).toBe(102);
    expect(s[7].bytes).toBe(999);
  });

  it('표본이 7개 미만이면 하루 증가는 null', () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ at: T0 + i * DAY, bytes: 100 + i * 10 }));
    expect(dailyGrowthBytes(six)).toBeNull();
  });

  it('7개 이상이면 처음과 끝의 차이를 지난 날 수로 나눈다(줄었으면 음수)', () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({ at: T0 + i * DAY, bytes: 1000 + i * 70 }));
    expect(dailyGrowthBytes(eight)).toBe(70);
    const shrinking = Array.from({ length: 7 }, (_, i) => ({ at: T0 + i * DAY, bytes: 1000 - i * 60 }));
    expect(dailyGrowthBytes(shrinking)).toBe(-60);
  });
});

describe('GET /api/settings/storage', () => {
  const call = (): Promise<Response> =>
    apiRouter(new Request('http://127.0.0.1:45277/api/settings/storage'), db.instance) as Promise<Response>;

  it('항목별 크기·압축 절약·디스크 여유·하루 증가·마지막 정리를 한 번에 준다', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const { success, data } = await res.json();
    expect(success).toBe(true);
    expect(Object.keys(data).sort()).toEqual(
      ['cleanup_job', 'daily_growth_bytes', 'disk_free_bytes', 'items', 'last_cleanup', 'saved_bytes', 'total_bytes'],
    );
    expect(Object.keys(data.items).sort()).toEqual(['archive', 'db', 'graph', 'logs', 'wal']);
    expect(data.last_cleanup).toBeNull();
    expect(data.daily_growth_bytes).toBeNull();
  });

  it('정리 뒤에는 마지막 정리가 들어온다', async () => {
    recordCleanupResult(db.instance, { at: T0, deletedSessions: 3, freedBytes: 10, retentionDays: 30, totalBytes: 1 });
    const { data } = await (await call()).json();
    expect(data.last_cleanup).toEqual({ at: T0, deleted_sessions: 3, freed_bytes: 10, retention_days: 30, manual: false, reclaim_pending: false });
  });
});

describe('runCleanupNow 가 결과를 남긴다', () => {
  it('정리 뒤 마지막 정리에 지운 세션 수·보존 일수·회수 용량(잴 수 있음)이 남고, 하루 표본이 하나 생긴다', async () => {
    const { createSession } = await import('@spyglass/storage');
    const { runCleanupNow } = await import('../runtime/maintenance');
    const old = Date.now() - 400 * DAY;
    createSession(db.instance, { id: 'old-session', project_name: 'hub', started_at: old });
    db.instance.run('UPDATE sessions SET ended_at = ? WHERE id = ?', [old + 1000, 'old-session']);

    const before = Date.now();
    const result = await runCleanupNow(db);
    const last = readLastCleanup(db.instance);
    expect(last).not.toBeNull();
    expect(last!.deleted_sessions).toBe(result.deletedSessions);
    expect(result.deletedSessions).toBeGreaterThanOrEqual(1);
    expect(last!.retention_days).toBe(result.retentionDays);
    expect(last!.at).toBeGreaterThanOrEqual(before);
    expect(typeof last!.freed_bytes).toBe('number');
    expect(readSizeSamples(db.instance)).toHaveLength(1);
  });
});

describe('압축 절약(CAS) 메모 — 저장 공간 API 가 느리지 않게(검증 팀: 4.5초)', () => {
  it('10분 안에는 다시 세지 않고, 정리 뒤(clearCasStatsCache)나 10분 뒤에는 다시 센다', async () => {
    const { cachedCasStats, clearCasStatsCache } = await import('../runtime/storage-usage');
    clearCasStatsCache();
    let n = 0;
    const compute = () => { n += 1; return { savedBytes: 100 * n } as never; };
    const t = 1_000_000;
    expect(cachedCasStats(db.instance, t, compute).savedBytes).toBe(100);
    expect(cachedCasStats(db.instance, t + 9 * 60_000, compute).savedBytes).toBe(100);
    expect(n).toBe(1);
    clearCasStatsCache();
    expect(cachedCasStats(db.instance, t + 9 * 60_000, compute).savedBytes).toBe(200);
    expect(cachedCasStats(db.instance, t + 20 * 60_000, compute).savedBytes).toBe(300);
  });
});
