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
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { SpyglassDatabase, setMetadata } from '@spyglass/storage';
import { apiRouter } from '../api';
import {
  CLEANUP_KEY, SIZE_SAMPLES_KEY, collectStorageSizes, dailyGrowthBytes, readLastCleanup, readSizeSamples, recordCleanupResult,
} from '../runtime/storage-usage';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-storage-usage-${SUFFIX}.db`);
let db: SpyglassDatabase;

beforeAll(() => { db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true }); });
afterAll(async () => {
  // 배경 세기(Worker)가 끝난 뒤 지운다.
  const { waitForCasStats, resetCasStats } = await import('../runtime/storage-usage');
  await waitForCasStats(db.instance);
  resetCasStats();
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

describe('저장 공간 전체 = 부분의 합(5.2 R8 — 설정 화면은 용량을 이 한 값으로만 보인다)', () => {
  it('전체는 DB 본체·WAL·그래프·압축 보관·로그 다섯 항목의 합과 같다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spyglass-storage-sum-'));
    try {
      const graphDir = join(root, 'graph');
      const archiveDir = join(root, 'archive');
      const logsDir = join(root, 'logs');
      for (const d of [graphDir, archiveDir, logsDir]) mkdirSync(d);
      const dbPath = join(root, 'spyglass.db');
      writeFileSync(dbPath, Buffer.alloc(1000));
      writeFileSync(`${dbPath}-wal`, Buffer.alloc(200));
      writeFileSync(join(graphDir, 'g.bin'), Buffer.alloc(300));
      writeFileSync(join(archiveDir, 'a.bin'), Buffer.alloc(40));
      writeFileSync(join(logsDir, 'l.log'), Buffer.alloc(5));
      const { total_bytes, items } = await collectStorageSizes({ dbPath, graphDir, archiveDir, logsDir });
      expect(items).toEqual({ db: 1000, wal: 200, graph: 300, archive: 40, logs: 5 });
      expect(total_bytes).toBe(1545);
      // 설정 서버 줄의 「데이터」(DB 본체 + 그래프)는 이 전체의 일부일 뿐이라 따로 보이면 두 숫자가 어긋난다.
      expect(items.db! + items.graph!).toBeLessThan(total_bytes);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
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
      ['cleanup_job', 'daily_growth_bytes', 'disk_free_bytes', 'items', 'kept_backups', 'last_cleanup', 'saved_bytes', 'saved_state', 'total_bytes'],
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
  it('빈 페이지를 나눠 돌려줄 수 없는 옛 DB 는 정리하면서 한 번에 바꾼다 — 다음부터는 나눠 돌려준다', async () => {
    const { runCleanupNow } = await import('../runtime/maintenance');
    const mode = () => db.instance.query('PRAGMA auto_vacuum').get();
    db.instance.run('PRAGMA auto_vacuum = NONE');
    db.instance.run('VACUUM');
    expect(mode()).toEqual({ auto_vacuum: 0 });
    await runCleanupNow(db);
    expect(mode()).toEqual({ auto_vacuum: 2 });
  });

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

  it('이어서 두 번 실패하면 상태 API 가 까닭과 함께 알리고, 성공하면 사라진다', async () => {
    const { createRequest, createSession } = await import('@spyglass/storage');
    const { runCleanupNow } = await import('../runtime/maintenance');
    const timestamp = Date.now() - DAY; // 앞 시험의 정리가 보존 기간 앞의 합계를 굳혔다
    createSession(db.instance, { id: 'stuck', project_name: 'hub', started_at: timestamp });
    createRequest(db.instance, { id: 'stuck-1', session_id: 'stuck', timestamp, type: 'tool_call', event_type: 'tool', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
    const warnings = async () => {
      const res = await apiRouter(new Request('http://127.0.0.1:45277/api/status?fresh=1'), db.instance) as Response;
      const { data } = await res.json() as { data: { diagnostics: Array<{ id: string }> } };
      return data.diagnostics.filter((d) => d.id === 'cleanup');
    };
    db.instance.run("CREATE TRIGGER stop_sums BEFORE INSERT ON usage_by_session_hour BEGIN SELECT RAISE(ABORT, 'boom'); END");
    await expect(runCleanupNow(db)).rejects.toThrow('recount of usage failed');
    expect(await warnings()).toEqual([]);
    await expect(runCleanupNow(db)).rejects.toThrow('recount of usage failed');
    expect(await warnings()).toMatchObject([{ level: 'warn', reason: 'failed', detail: { count: 2, error: 'recount of usage failed' } }]);

    db.instance.run('DROP TRIGGER stop_sums');
    await runCleanupNow(db);
    expect(await warnings()).toEqual([]);
  });
});

describe('압축 절약(CAS) — 메인 스레드에서 기다리지 않는다(5.1.0, 운영 사본 /api/status 6.2초 막힘)', () => {
  const STATS = (saved: number) => ({ artifactCount: 1, chunkRefCount: 1, casRowCount: 1, logicalBytes: saved, uniqueBytes: 0, storedBytes: 0, savedBytes: saved, savedPct: 100 });

  it('값이 없으면 저장 공간 응답은 기다리지 않고 saved 만 "계산 중", 다 세면 ready', async () => {
    const { peekCasStats, resetCasStats, setCasStatsRunner, waitForCasStats } = await import('../runtime/storage-usage');
    resetCasStats();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let calls = 0;
    setCasStatsRunner(async () => { calls += 1; await gate; return STATS(100); });
    try {
      const started = Date.now();
      const res = await apiRouter(new Request('http://127.0.0.1:45277/api/settings/storage'), db.instance) as Response;
      const { data } = await res.json();
      expect(Date.now() - started).toBeLessThan(1_000); // 세기가 끝나지 않았는데도 바로 온다
      expect(data).toMatchObject({ saved_bytes: null, saved_state: 'computing' });
      expect(typeof data.total_bytes).toBe('number');
      // 다시 읽어도 세기를 또 띄우지 않는다(한 번에 하나)
      peekCasStats(db.instance);
      expect(calls).toBe(1);
      release();
      await waitForCasStats(db.instance);
      expect(peekCasStats(db.instance)).toMatchObject({ state: 'ready', stats: { savedBytes: 100 } });
    } finally {
      setCasStatsRunner(null);
      resetCasStats();
    }
  });

  it('정리 뒤에는 값을 지우지 않고 다시 세기만 — 다 셀 때까지 이전 값(stale)을 준다, 10분이 지나도 같다', async () => {
    const { peekCasStats, resetCasStats, scheduleCasRecompute, setCasStatsRunner, waitForCasStats } = await import('../runtime/storage-usage');
    resetCasStats();
    let n = 0;
    let release: (() => void) | null = null;
    setCasStatsRunner(async () => {
      n += 1;
      if (n >= 2) await new Promise<void>((r) => { release = r; });
      return STATS(100 * n);
    });
    try {
      peekCasStats(db.instance);
      await waitForCasStats(db.instance);
      expect(peekCasStats(db.instance)).toMatchObject({ state: 'ready', stats: { savedBytes: 100 } });

      recordCleanupResult(db.instance, { at: T0, deletedSessions: 1, freedBytes: 1, retentionDays: 30, totalBytes: null });
      expect(peekCasStats(db.instance)).toMatchObject({ state: 'stale', stats: { savedBytes: 100 } });
      expect(n).toBe(2);
      release!();
      await waitForCasStats(db.instance);
      expect(peekCasStats(db.instance)).toMatchObject({ state: 'ready', stats: { savedBytes: 200 } });

      // 10분 뒤 — 이전 값을 주며 다시 센다
      const later = Date.now() + 11 * 60_000;
      expect(peekCasStats(db.instance, later)).toMatchObject({ state: 'stale', stats: { savedBytes: 200 } });
      release!();
      await waitForCasStats(db.instance);
      scheduleCasRecompute();
      release!();
      await waitForCasStats(db.instance);
    } finally {
      setCasStatsRunner(null);
      resetCasStats();
    }
  });

  it('지운 DB 는 다시 세지 않고 항목에서 뺀다 — 없는 경로를 열어 빈 파일을 만들지 않는다(전체 검사 "no such table" 경고)', async () => {
    const { peekCasStats, resetCasStats, scheduleCasRecompute, waitForCasStats } = await import('../runtime/storage-usage');
    const { existsSync, rmSync } = await import('node:fs');
    resetCasStats();
    const gone = join(tmpdir(), `spyglass-cas-gone-${SUFFIX}.db`);
    const tmp = new SpyglassDatabase({ dbPath: gone, autoInit: true });
    peekCasStats(tmp.instance);
    await waitForCasStats(tmp.instance);
    tmp.close();
    for (const f of [gone, `${gone}-wal`, `${gone}-shm`]) rmSync(f, { force: true });
    scheduleCasRecompute();
    await new Promise((r) => setTimeout(r, 300));
    expect(existsSync(gone)).toBe(false);
    resetCasStats();
  });

  it('값을 버린 뒤(reset) 늦게 온 앞 세기 결과는 새 값으로 쓰지 않는다', async () => {
    const { peekCasStats, resetCasStats, setCasStatsRunner, waitForCasStats } = await import('../runtime/storage-usage');
    resetCasStats();
    let releaseOld!: () => void;
    let calls = 0;
    setCasStatsRunner(async () => {
      calls += 1;
      if (calls === 1) { await new Promise<void>((r) => { releaseOld = r; }); return STATS(999); }
      return STATS(1);
    });
    try {
      peekCasStats(db.instance); // 앞 세기(늦게 끝남)
      resetCasStats();
      peekCasStats(db.instance); // 새 세기
      await waitForCasStats(db.instance);
      releaseOld();
      await new Promise((r) => setTimeout(r, 10));
      expect(peekCasStats(db.instance).stats?.savedBytes).toBe(1);
    } finally {
      setCasStatsRunner(null);
      resetCasStats();
    }
  });

  it('기본 실행기(Worker)로 센 값이 메인 스레드 계산과 같다', async () => {
    const { peekCasStats, resetCasStats, waitForCasStats } = await import('../runtime/storage-usage');
    const { getCasStats } = await import('@spyglass/storage');
    resetCasStats();
    const RealWorker = globalThis.Worker;
    const spawned: string[] = [];
    globalThis.Worker = function (spec: string) { spawned.push(spec); return new RealWorker(spec); } as unknown as typeof Worker;
    try {
      peekCasStats(db.instance);
      await waitForCasStats(db.instance);
    } finally {
      globalThis.Worker = RealWorker;
    }
    expect(spawned).toEqual([expect.stringMatching(/^blob:/)]); // 묶어 둔 코드(runtime/worker-code)
    expect(peekCasStats(db.instance).stats).toEqual(getCasStats(db.instance));
    resetCasStats();
  });
});
