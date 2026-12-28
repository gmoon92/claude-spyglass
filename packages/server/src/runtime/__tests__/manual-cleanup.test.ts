/**
 * 오래된 기록 정리(5.1 B1) — 단계·실패 단계·나눠 지우기·문서 불림 기록 보존·API 계약.
 *
 * 임시 폴더 DB 만 쓴다(테스트 프리로드가 HOME 도 임시로 바꾼다). 운영 서버·DB 에 닿지 않는다.
 * 작업 실행기는 대부분 메인 스레드 대체 경로(같은 runCleanupOp)로 돌리고, Worker 경로는 따로 한 번 확인한다.
 *
 * @see packages/server/src/runtime/manual-cleanup.ts, cleanup-ops.ts
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import * as storageModule from '@spyglass/storage';
import { archiveOldData, backfillApiCalls, createProxyRequest, createRequest, createSession, deleteOldData, FileArchiveStore, getArchiveDir, runMigrations } from '@spyglass/storage';
import { closeLadybugClient } from '@spyglass/storage-graph';
import { expireOp, reclaimOp, removeOp, runCleanupOp, type CleanupOp } from '../cleanup-ops';
import {
  currentCleanupJob, getCleanupPreview, resetCleanupState, setCleanupOpRunner, setCleanupRowLimit, runInWorker, startCleanup, startReclaim, waitForCleanup,
} from '../manual-cleanup';
import { collectStorageUsage, defaultStoragePaths, readLastCleanup } from '../storage-usage';
import { setAnswerCache, type CachedReadRunner } from '../answer-cache';
import { startUsageSync } from '../usage-sync';
import { settingsRouter } from '../../routes/settings';

const DAY = 86_400_000;
const NOW = Date.now();
let dir: string;
let db: Database;

const inline = (op: CleanupOp) => Promise.resolve().then(() => runCleanupOp(op));
const count = (sql: string): number => (db.query(sql).get() as { c: number }).c;

function seed(): void {
  // 20일 전에 끝난 세션 2개(지울 것), 20일 전에 시작해 오늘도 쓰는 세션 1개(남음), 오늘 세션 1개
  for (const id of ['old-1', 'old-2']) {
    createSession(db, { id, project_name: 'p', started_at: NOW - 20 * DAY });
    createRequest(db, { id: `${id}-r`, session_id: id, timestamp: NOW - 20 * DAY + 1000, type: 'prompt', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
  }
  createSession(db, { id: 'alive', project_name: 'p', started_at: NOW - 20 * DAY });
  createRequest(db, { id: 'alive-old', session_id: 'alive', timestamp: NOW - 20 * DAY + 2000, type: 'prompt', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
  createRequest(db, { id: 'alive-new', session_id: 'alive', timestamp: NOW - 1000, type: 'prompt', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
  createSession(db, { id: 'today', project_name: 'p', started_at: NOW - 1000 });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-cleanup-'));
  db = new Database(join(dir, 'spyglass.db'));
  db.run('PRAGMA journal_mode = WAL');
  runMigrations(db);
  seed();
  resetCleanupState();
  setCleanupOpRunner(inline);
});
afterEach(() => {
  setCleanupOpRunner(null);
  resetCleanupState();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
afterAll(async () => {
  closeLadybugClient();
});

describe('미리보기', () => {
  it('7·30·90일을 한 번에 — 기간마다 지울 세션·남는 세션·줄어들 바이트, 백업 자리는 ~/ 꼴 아닌 임시 경로', async () => {
    const p = await getCleanupPreview(db, NOW);
    expect(p.periods.map((x) => x.days)).toEqual([7, 30, 90]);
    expect(p.periods[0]).toMatchObject({ sessions: 2, kept_sessions: 1 });
    expect(p.periods[0].estimated_bytes).toBeGreaterThan(0);
    expect(p.periods[1]).toMatchObject({ sessions: 0, estimated_bytes: 0 });
    expect(p.backup.path.endsWith('/backups/')).toBe(true);
    expect(p.auto.retention_days).toBeGreaterThan(0);
    expect(p.auto.next_after).toBeGreaterThan(NOW);
    expect(p.job).toBeNull();
  });
});

describe('실행 — 세 단계', () => {
  it('백업 → 지우기 → 공간 되찾기, 지운 수 = 직전에 다시 센 수 = 미리보기 수', async () => {
    const preview = await getCleanupPreview(db, NOW);
    const r = await startCleanup(db, { days: 7, cutoff: preview.periods[0].cutoff }, NOW);
    expect(r.ok).toBe(true);
    await waitForCleanup();
    const job = currentCleanupJob()!;
    expect(job).toMatchObject({ state: 'done', step: 3, failed_step: null, expected_sessions: 2, deleted_sessions: 2, backup_skipped: false });
    expect(job.backup?.bytes).toBeGreaterThan(0);
    expect(existsSync(join(dir, 'backups', 'before-cleanup.db'))).toBe(true);
    expect(count("SELECT COUNT(*) AS c FROM sessions WHERE id IN ('old-1','old-2')")).toBe(0);
    expect(count("SELECT COUNT(*) AS c FROM sessions WHERE id IN ('alive','today')")).toBe(2);
    expect(readLastCleanup(db)).toMatchObject({ deleted_sessions: 2, retention_days: 7, manual: true, reclaim_pending: false });
  });

  it('턴 단위 히트 요약(E4)은 정리 대상이 아니다 — "문서 불림 기록은 남습니다"', async () => {
    const turnAt = NOW - 20 * DAY;
    db.run(
      `INSERT INTO turn_hit_summary (session_id, turn_id, turn_at, hour_ts, origin, doc, kind, verdict, excerpt, computed_at)
       VALUES ('old-1', 't1', ?, ?, 'human', 'commit', 'skill', 'manual', NULL, ?)`,
      [turnAt, Math.floor(turnAt / 3_600_000) * 3600, NOW],
    );
    await startCleanup(db, { days: 7 }, NOW);
    await waitForCleanup();
    expect(currentCleanupJob()?.deleted_sessions).toBe(2);
    expect(count("SELECT COUNT(*) AS c FROM turn_hit_summary WHERE turn_id = 't1'")).toBe(1);
  });
});

describe('보관 파일', () => {
  it('기간이 다 지난 보관 파일도 지운다 — 백업에 없는 기록이라 미리보기가 기간마다 파일 수를 알린다', async () => {
    const files = () => readdirSync(getArchiveDir(db), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).length;
    archiveOldData(db, { safeArchiveTs: NOW - 10 * DAY, store: new FileArchiveStore(getArchiveDir(db)) });
    const before = files();
    expect(before).toBeGreaterThan(0);
    expect((await getCleanupPreview(db, NOW)).periods.map((p) => p.archive_files)).toEqual([before, 0, 0]);
    await startCleanup(db, { days: 7 }, NOW);
    await waitForCleanup();
    expect(currentCleanupJob()?.state).toBe('done');
    expect(files()).toBe(0);
  });
});

describe('줄어든 용량 — 미리보기·실제·기록이 같은 기준(5.1.0 2차 B1-1)', () => {
  const sizeOf = (f: string): number => { try { return statSync(f).size; } catch { return 0; } };
  const storage = (): number => sizeOf(db.filename) + sizeOf(`${db.filename}-wal`);

  const bulk = (): void => {
    for (let i = 0; i < 300; i += 1) {
      createRequest(db, { id: `bulk-${i}`, session_id: 'old-1', timestamp: NOW - 20 * DAY + 5000 + i, type: 'prompt', preview: 'x'.repeat(2000), tokens_input: 1, tokens_output: 1, tokens_total: 2 });
    }
    db.run('PRAGMA wal_checkpoint(TRUNCATE)');
  };

  it('공간 되찾기는 끝에 WAL 을 비운다 — 지우기 트랜잭션이 키운 WAL 이 남지 않는다', () => {
    bulk();
    removeOp(db.filename, NOW - 7 * DAY);
    const walAfterRemove = sizeOf(`${db.filename}-wal`);
    expect(walAfterRemove).toBeGreaterThan(0);
    reclaimOp(db.filename);
    expect(sizeOf(`${db.filename}-wal`)).toBe(0);
  });

  it('freed_bytes 는 정리 전후 DB 본체 + WAL(+ 압축 보관) 차이 — 마지막 정리 기록을 쓰는 몇 페이지 안에서 같다', async () => {
    // 운영 DB 처럼 incremental 모드로(vacuum.ts 가 전환해 둔 상태) — 빈 페이지를 돌려줘야 파일이 준다.
    db.run('PRAGMA auto_vacuum = INCREMENTAL');
    db.run('VACUUM');
    bulk();
    const before = storage();
    await startCleanup(db, { days: 7 }, NOW);
    await waitForCleanup();
    const job = currentCleanupJob()!;
    expect(job.state).toBe('done');
    expect(job.freed_bytes!).toBeGreaterThan(0);
    expect(Math.abs(job.freed_bytes! - (before - storage()))).toBeLessThan(512 * 1024);
  });
});

describe('2단계는 하루 정리처럼 나눠 지운다', () => {
  /** 30일 전 한 시각에 몰린 요청 1,200개 — 많아야 500개씩이라 세 묶음 이상이 된다. 묶음 크기는 걸린 시간에 따라 다르다. */
  const many = (): void => {
    db.transaction(() => {
      for (let i = 0; i < 1_200; i++) createRequest(db, { id: `many-${i}`, session_id: 'alive', timestamp: NOW - 30 * DAY + i, type: 'prompt', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
    })();
  };
  const left = () => count(`SELECT COUNT(*) c FROM requests WHERE timestamp < ${NOW - 7 * DAY}`);
  const manyLeft = () => count("SELECT COUNT(*) c FROM requests WHERE id LIKE 'many-%'");

  it('도중에 실패하면 앞의 묶음은 지워져 있고 removed_rows 로 알린다 — 다시 시도하면 끝나고, 값은 한 번에 지운 것과 같다', async () => {
    many();
    const copy = join(dir, 'whole.db');
    db.run('VACUUM INTO ?', [copy]);
    const whole = new Database(copy);
    deleteOldData(whole, NOW - 7 * DAY);
    db.run("CREATE TRIGGER stop_late BEFORE DELETE ON requests WHEN OLD.id = 'many-1100' BEGIN SELECT RAISE(ABORT, 'boom'); END");
    await startCleanup(db, { days: 7 }, NOW);
    await waitForCleanup();
    expect(manyLeft()).toBeGreaterThanOrEqual(100); // many-1100 이 든 묶음은 그대로다
    expect(manyLeft()).toBeLessThan(1_200);
    expect(currentCleanupJob()).toMatchObject({ state: 'failed', failed_step: 2, removed_rows: 1_200 - manyLeft(), deleted_sessions: null });

    db.run('DROP TRIGGER stop_late');
    await startCleanup(db, { days: 7 }, NOW);
    await waitForCleanup();
    expect(currentCleanupJob()).toMatchObject({ state: 'done', removed_rows: 0 });
    expect(left()).toBe(0);
    for (const sql of [
      'SELECT id FROM requests ORDER BY id', 'SELECT id FROM sessions ORDER BY id',
      'SELECT hour_ts, model, type, event_type, request_count FROM stats_hourly ORDER BY 1, 2, 3, 4',
    ]) expect(db.query(sql).all()).toEqual(whole.query(sql).all());
    whole.close();
  });

  describe('일부만 지우고 멈춘 뒤의 백업', () => {
    const files = () => readdirSync(join(dir, 'backups')).sort();
    const BOTH = ['before-cleanup-next.db', 'before-cleanup.db', 'before-cleanup.unfinished'];
    /** 백업에 든 many-* 요청 수. */
    const inBackup = (name: string): number => {
      const b = new Database(join(dir, 'backups', name));
      try { return (b.query("SELECT COUNT(*) c FROM requests WHERE id LIKE 'many-%'").get() as { c: number }).c; } finally { b.close(); }
    };
    /** 지우는 도중에 서버가 꺼진 것처럼 — 앞의 묶음만 지워진 채 작업이 끝나지 않고, 메모리의 상태가 사라진다. */
    const dieWhileRemoving = async (stopAt: string): Promise<void> => {
      db.run(`CREATE TRIGGER stop_at BEFORE DELETE ON requests WHEN OLD.id = '${stopAt}' BEGIN SELECT RAISE(ABORT, 'boom'); END`);
      await new Promise<void>((died) => {
        setCleanupOpRunner((op) => {
          if (op.op !== 'remove') return inline(op);
          expect(() => runCleanupOp(op)).toThrow('boom');
          died();
          return new Promise(() => {});
        });
        void startCleanup(db, { days: 7 }, NOW);
      });
      resetCleanupState();
      setCleanupOpRunner(inline);
      db.run('DROP TRIGGER stop_at');
    };

    it('서버가 다시 켜진 뒤 다시 눌러도 첫 백업이 남아 있고, 끝까지 지우면 둘 다 남는다 — 다음 정리의 백업이 만들어진 뒤에 하나가 된다', async () => {
      many();
      await dieWhileRemoving('many-600');
      const first = manyLeft();
      expect(first).toBeLessThan(1_200);
      expect(files()).toEqual(['before-cleanup.db', 'before-cleanup.unfinished']);
      expect((await getCleanupPreview(db, NOW)).backup.unfinished).toBe(true);

      await dieWhileRemoving('many-1100'); // 이어서 하다 또 꺼졌다
      const second = manyLeft();
      expect(second).toBeLessThan(first);
      expect(files()).toEqual(BOTH);
      expect([inBackup('before-cleanup.db'), inBackup('before-cleanup-next.db')]).toEqual([1_200, first]);
      const usageNow = () => collectStorageUsage(db, { ...defaultStoragePaths(db), dbPath: db.filename });
      expect((await usageNow()).kept_backups).toBeNull(); // 아직 멈춘 채다 — 다음 정리에서 하나로 줄지 않는다

      let during: string[] = [];
      setCleanupOpRunner((op) => { if (op.op === 'remove') during = files(); return inline(op); });
      await startCleanup(db, { days: 7 }, NOW);
      expect(inBackup('before-cleanup.db')).toBe(1_200);
      await waitForCleanup();
      expect(during).toEqual(BOTH);
      expect(left()).toBe(0);
      expect(files()).toEqual(['before-cleanup-next.db', 'before-cleanup.db']);
      expect([inBackup('before-cleanup.db'), inBackup('before-cleanup-next.db')]).toEqual([1_200, second]);
      const bytes = files().reduce((sum, f) => sum + statSync(join(dir, 'backups', f)).size, 0);
      expect(currentCleanupJob()).toMatchObject({ state: 'done', kept_backups: { count: 2, bytes } });
      expect((await usageNow()).kept_backups).toEqual({ count: 2, bytes });
      expect((await getCleanupPreview(db, NOW)).backup.unfinished).toBe(false);

      // 다음 정리 — 백업을 만들지 못하면 둘을 그대로 두고, 만든 뒤에만 하나로 바꾼다.
      setCleanupOpRunner((op) => (op.op === 'backup' ? Promise.reject(new Error('disk')) : inline(op)));
      await startCleanup(db, { days: 7 }, NOW);
      await waitForCleanup();
      expect([inBackup('before-cleanup.db'), inBackup('before-cleanup-next.db')]).toEqual([1_200, second]);
      setCleanupOpRunner(inline);
      await startCleanup(db, { days: 7 }, NOW);
      await waitForCleanup();
      expect(files()).toEqual(['before-cleanup.db']);
      expect(inBackup('before-cleanup.db')).toBe(0);
      expect(currentCleanupJob()).toMatchObject({ state: 'done', kept_backups: null });
    });

    it('백업 둘을 둘 자리가 없으면 시작하지 않는다 — 백업 없이 지우기를 골라도 같고, 멈춘 정리가 없으면 전처럼 고를 수 있다', async () => {
      many();
      await dieWhileRemoving('many-600');
      const rows = left();
      const real = { ...storageModule };
      mock.module('@spyglass/storage', () => ({ ...real, getDiskFreeBytes: () => 1_000 }));
      try {
        const { backup } = await getCleanupPreview(db, NOW);
        expect(backup).toMatchObject({ possible: false, unfinished: true, free_bytes: 1_000 });
        expect(backup.required_bytes).toBeGreaterThan(backup.needed_bytes);
        for (const confirmNoBackup of [false, true]) {
          expect(await startCleanup(db, { days: 7, confirmNoBackup }, NOW)).toEqual({ ok: false, status: 409, error: 'backup_no_room' });
        }
        expect(left()).toBe(rows);
        expect(inBackup('before-cleanup.db')).toBe(1_200);

        rmSync(join(dir, 'backups'), { recursive: true });
        expect(await startCleanup(db, { days: 7 }, NOW)).toEqual({ ok: false, status: 409, error: 'backup_unavailable' });
        expect((await startCleanup(db, { days: 7, confirmNoBackup: true }, NOW)).ok).toBe(true);
        await waitForCleanup();
        expect(currentCleanupJob()).toMatchObject({ state: 'done', backup_skipped: true });
        expect(existsSync(join(dir, 'backups'))).toBe(false);
      } finally {
        mock.module('@spyglass/storage', () => real);
      }
    });

    it('하나도 지우지 못하고 실패하면 표시를 없앤다. 시간이 넘은 실패는 뒤에서 더 지울 수 있어 표시를 둔다', async () => {
      setCleanupOpRunner((op) => (op.op === 'remove' ? Promise.reject(new Error('locked')) : inline(op)));
      await startCleanup(db, { days: 7 }, NOW);
      await waitForCleanup();
      expect(currentCleanupJob()).toMatchObject({ state: 'failed', removed_rows: 0 });
      expect(files()).toEqual(['before-cleanup.db']);

      setCleanupOpRunner((op) => (op.op === 'remove' ? Promise.reject(new Error('cleanup remove timed out')) : inline(op)));
      await startCleanup(db, { days: 7 }, NOW);
      await waitForCleanup();
      expect(currentCleanupJob()).toMatchObject({ state: 'failed', removed_rows: null }); // 0 이라고 알리지 않는다
      expect(files()).toEqual(['before-cleanup.db', 'before-cleanup.unfinished']);
    });

    it('표시를 쓰지 못하면 지우지 않는다', async () => {
      const rows = left();
      setCleanupOpRunner(async (op) => {
        const r = await inline(op);
        if (op.op === 'backup') rmSync(join(dir, 'backups'), { recursive: true });
        return r;
      });
      await startCleanup(db, { days: 7 }, NOW);
      await waitForCleanup();
      expect(currentCleanupJob()).toMatchObject({ state: 'failed', failed_step: 2, removed_rows: 0 });
      expect(left()).toBe(rows);
    });
  });

  it('묶음 하나가 실패하면 그 묶음은 되돌아간다 — 세션·요청 수 그대로', () => {
    // 세션 삭제(4단계)에서 실패하게 — 그 앞의 요청 삭제까지 되돌아가야 한다.
    db.run(`CREATE TRIGGER boom BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    const sessions = count('SELECT COUNT(*) AS c FROM sessions');
    const requests = count('SELECT COUNT(*) AS c FROM requests');
    expect(() => removeOp(db.filename, NOW - 7 * DAY)).toThrow('boom');
    expect(count('SELECT COUNT(*) AS c FROM sessions')).toBe(sessions);
    expect(count('SELECT COUNT(*) AS c FROM requests')).toBe(requests);
  });

  it('첫 묶음부터 실패하면 failed_step 2 이고 removed_rows 는 0 — 화면 "지운 기록은 없습니다"', async () => {
    db.run(`CREATE TRIGGER boom BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    let forgot = 0;
    setAnswerCache({ forget: () => { forgot++; } } as unknown as CachedReadRunner);
    try {
      await startCleanup(db, { days: 7 }, NOW);
      await waitForCleanup();
    } finally {
      setAnswerCache(null);
    }
    expect(currentCleanupJob()).toMatchObject({ state: 'failed', step: 2, failed_step: 2, deleted_sessions: null, removed_rows: 0 });
    expect(forgot).toBe(1); // 시간이 넘어 실패로 알린 지우기도 뒤에서 끝날 수 있다 — 마지막 답은 버린다
    expect(count("SELECT COUNT(*) AS c FROM sessions WHERE id IN ('old-1','old-2')")).toBe(2);
  });

  it('1단계(백업) 실패는 failed_step 1 — 지우지 않는다', async () => {
    setCleanupOpRunner((op) => (op.op === 'backup' ? Promise.reject(new Error('disk')) : inline(op)));
    await startCleanup(db, { days: 7 }, NOW);
    await waitForCleanup();
    expect(currentCleanupJob()).toMatchObject({ state: 'failed', failed_step: 1 });
    expect(count("SELECT COUNT(*) AS c FROM sessions WHERE id IN ('old-1','old-2')")).toBe(2);
  });
});

describe('3단계 실패와 3단계만 다시', () => {
  it('공간 되찾기 실패 → failed_step 3·기록은 지움·되찾기 남음, 다시 돌리면 끝', async () => {
    setCleanupOpRunner((op) => (op.op === 'reclaim' ? Promise.reject(new Error('locked')) : inline(op)));
    await startCleanup(db, { days: 7 }, NOW);
    await waitForCleanup();
    expect(currentCleanupJob()).toMatchObject({ state: 'failed', failed_step: 3, deleted_sessions: 2 });
    expect(readLastCleanup(db)).toMatchObject({ manual: true, reclaim_pending: true, deleted_sessions: 2 });

    setCleanupOpRunner(inline);
    expect(startReclaim(db).ok).toBe(true);
    await waitForCleanup();
    expect(currentCleanupJob()).toMatchObject({ state: 'done', step: 3, reclaim_only: true, deleted_sessions: 2 });
    expect(readLastCleanup(db)).toMatchObject({ reclaim_pending: false, deleted_sessions: 2 });
  });
});

describe('하루 정리(expire) — 메인 스레드 밖에서 하루치씩', () => {
  const stats = () => db.query('SELECT hour_ts, model, type, event_type, request_count FROM stats_hourly ORDER BY 1, 2, 3, 4').all();

  it('Worker 에서 돈다 — 지운 뒤 남는 기록과 stats 는 한 번에 지울 때와 같다', async () => {
    createSession(db, { id: 'mid', project_name: 'p', started_at: NOW - 12 * DAY });
    createRequest(db, { id: 'mid-r', session_id: 'mid', timestamp: NOW - 12 * DAY, type: 'prompt', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
    createRequest(db, { id: 'kept', session_id: 'alive', timestamp: NOW - 3 * DAY, type: 'prompt', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
    createRequest(db, { id: 'edge', session_id: 'alive', timestamp: NOW - 7 * DAY - 1000, type: 'prompt', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
    const copy = join(dir, 'whole.db');
    db.run('VACUUM INTO ?', [copy]);
    const whole = new Database(copy);
    const removed = deleteOldData(whole, NOW - 7 * DAY);
    const r = (await runInWorker({ op: 'expire', dbPath: db.filename, cutoff: NOW - 7 * DAY })) as { sessions: number };
    expect(r.sessions).toBe(removed);
    expect(removed).toBe(3);
    for (const sql of ['SELECT id FROM requests ORDER BY id', 'SELECT id FROM sessions ORDER BY id']) expect(db.query(sql).all()).toEqual(whole.query(sql).all());
    expect(stats()).toEqual(whole.query('SELECT hour_ts, model, type, event_type, request_count FROM stats_hourly ORDER BY 1, 2, 3, 4').all());
    whole.close();
  });

  it('밀린 날을 하루치씩 지운다 — 도중에 실패하면 앞의 날만 지워져 있고, 다시 돌리면 끝난다', () => {
    createSession(db, { id: 'mid', project_name: 'p', started_at: NOW - 12 * DAY });
    createRequest(db, { id: 'mid-r', session_id: 'mid', timestamp: NOW - 12 * DAY, type: 'prompt', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
    db.run("CREATE TRIGGER stop_mid BEFORE DELETE ON requests WHEN OLD.id = 'mid-r' BEGIN SELECT RAISE(ABORT, 'boom'); END");
    expect(() => expireOp(db.filename, NOW - 7 * DAY)).toThrow('boom');
    expect(db.query("SELECT id FROM requests ORDER BY id").all()).toEqual([{ id: 'alive-new' }, { id: 'mid-r' }]);
    db.run('DROP TRIGGER stop_mid');
    expect(expireOp(db.filename, NOW - 7 * DAY).sessions).toBe(1);
    expect(count("SELECT COUNT(*) c FROM requests")).toBe(1);
  });

  it('하루치도 500행까지씩 나눠 지운다 — 뒤의 묶음이 실패해도 앞의 묶음은 지워져 있다', () => {
    db.transaction(() => {
      for (let i = 0; i < 1_200; i++) createRequest(db, { id: `many-${i}`, session_id: 'alive', timestamp: NOW - 30 * DAY + i, type: 'prompt', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
    })();
    db.run("CREATE TRIGGER stop_late BEFORE DELETE ON requests WHEN OLD.id = 'many-1100' BEGIN SELECT RAISE(ABORT, 'boom'); END");
    expect(() => expireOp(db.filename, NOW - 7 * DAY)).toThrow('boom');
    const left = count("SELECT COUNT(*) c FROM requests WHERE id LIKE 'many-%'");
    expect(left).toBeGreaterThanOrEqual(100);
    expect(left).toBeLessThan(1_200);
    db.run('DROP TRIGGER stop_late');
    expireOp(db.filename, NOW - 7 * DAY);
    expect(count("SELECT COUNT(*) c FROM requests WHERE timestamp < " + (NOW - 7 * DAY))).toBe(0);
  });

  it('트리거가 놓친 stats 를 원본에서 다시 집계한다 — 보존 기간 끝에서 지금까지', () => {
    db.run('UPDATE stats_hourly SET request_count = 99');
    expireOp(db.filename, NOW - 7 * DAY);
    expect(stats()).toMatchObject([{ request_count: 1 }]);
    // 원본에 없는 칸도 지운다.
    db.run("INSERT INTO stats_hourly (hour_ts, model, type, event_type, request_count) VALUES (?, 'ghost', 'prompt', '', 1)", [Math.floor((NOW - 2 * DAY) / 3_600_000) * 3_600]);
    expireOp(db.filename, NOW - 7 * DAY);
    expect(stats()).toMatchObject([{ request_count: 1 }]);
  });

  it('원본과 같은 날의 stats 는 다시 쓰지 않는다 — 잠금 밖에서 견준다', () => {
    expireOp(db.filename, NOW - 7 * DAY);
    db.run("CREATE TRIGGER no_rewrite BEFORE DELETE ON stats_hourly BEGIN SELECT RAISE(ABORT, 'rewritten'); END");
    expireOp(db.filename, NOW - 7 * DAY);
    expect(stats()).toMatchObject([{ request_count: 1 }]);
  });
});

describe('호출과 도구를 다 세기 전의 정리(094·096) — 지운 원본은 다시 셀 수 없다', () => {
  const HOUR = 3_600_000;
  /** 원본에서 바로 더한 시간별 호출·토큰 — 자료의 번호가 모두 달라 한 행이 호출 하나다. */
  const source = () => db.query(`SELECT timestamp / ${HOUR} * ${HOUR} AS hour, COUNT(*) AS calls, SUM(tokens_input + tokens_output) AS tokens FROM (
      SELECT timestamp, tokens_input, tokens_output FROM requests WHERE event_type = 'tool' UNION ALL SELECT timestamp, tokens_input, tokens_output FROM proxy_requests
    ) GROUP BY 1 ORDER BY 1`).all();
  const sums = () => db.query('SELECT hour, SUM(calls) AS calls, SUM(tokens_input + tokens_output) AS tokens FROM usage_by_session_hour GROUP BY 1 ORDER BY 1').all();
  /** 끝난 시간의 도구 실행 — 지금 시간은 아직 세지 않는다. */
  const ended = Math.floor(NOW / HOUR) * HOUR;
  const toolSource = () => db.query(`SELECT timestamp / ${HOUR} * ${HOUR} AS hour, COUNT(*) AS runs, SUM(tokens_input + tokens_output) AS tokens
    FROM requests WHERE event_type = 'tool' AND timestamp < ${ended} GROUP BY 1 ORDER BY 1`).all();
  const toolSums = () => db.query(`SELECT hour, SUM(runs) AS runs, SUM(tokens) AS tokens FROM tool_runs_by_hour WHERE hour < ${ended} GROUP BY 1 ORDER BY 1`).all();
  const old = () => count(`SELECT COUNT(*) c FROM requests WHERE timestamp < ${NOW - 7 * DAY}`);
  let stop: (() => void) | null = null;
  afterEach(() => { stop?.(); stop = null; });

  /** 25일에 걸친 훅 응답 1,500개와 프록시 응답 500개. 094 를 막 적용한 모습(하나도 세지 않음)으로 둔다. */
  function unfilled(): void {
    db.transaction(() => {
      for (let i = 0; i < 2_000; i++) {
        const timestamp = NOW - 25 * DAY + i * 18 * 60_000;
        if (i % 4) createRequest(db, { id: `u-${i}`, session_id: 'alive', timestamp, type: 'tool_call', event_type: 'tool', tool_name: 'Bash', tokens_confidence: 'high', api_request_id: `msg_h${i}`, tokens_input: i, tokens_output: 1, tokens_total: i + 1 });
        else createProxyRequest(db, { id: `u-${i}`, session_id: 'alive', timestamp, method: 'POST', path: '/v1/messages', api_request_id: `msg_p${i}`, tokens_input: i, tokens_output: 1 });
      }
    })();
    db.exec("DELETE FROM recount_queue WHERE kind <> 'tools'; DELETE FROM api_calls; DELETE FROM usage_by_session_hour; DELETE FROM metadata WHERE key = 'api_calls_covered_from'");
  }
  const remove = async () => { await startCleanup(db, { days: 7 }, NOW); await waitForCleanup(); };
  const expire = async () => { expireOp(db.filename, NOW - 7 * DAY); };

  for (const [name, clean] of [['손 정리', remove], ['하루 정리', expire]] as const) {
    it(`${name} — 하나도 채우지 않았어도, 채우는 중이고 표시가 밀렸어도 합계가 원본과 같다`, async () => {
      unfilled();
      backfillApiCalls(db); // 최신 200행쯤만 채웠다
      // 아직 채우지 않은 옛 행과 채운 행이 하나씩 고쳐져 표시가 밀려 있다.
      db.run("UPDATE requests SET tokens_output = 5000 WHERE id IN ('u-1', 'u-1999')");
      const before = source();
      const tools = toolSource();
      expect(sums()).not.toEqual(before);
      expect(toolSums()).toEqual([]);
      await clean();
      expect(old()).toBe(0);
      expect(sums()).toEqual(before);
      expect(toolSums()).toEqual(tools);
    });
  }

  it('채우기 Worker 와 정리 Worker 가 함께 돌아도 같다', async () => {
    unfilled();
    const before = source();
    const tools = toolSource();
    setCleanupOpRunner(null);
    stop = startUsageSync(db);
    await remove();
    expect(currentCleanupJob()).toMatchObject({ state: 'done' });
    expect(old()).toBe(0);
    expect(sums()).toEqual(before);
    expect(toolSums()).toEqual(tools);
  }, 30_000); // Worker 둘이 번갈아 쓴다 — 바쁜 컴퓨터에서 기본 5초를 넘긴다

  for (const [table, kind] of [['usage_by_session_hour', 'usage'], ['tool_runs_by_hour', 'tools']] as const) {
    it(`${kind} 를 세지 못하면 하나도 지우지 않고 실패로 알린다. 고친 뒤 다시 하면 끝난다`, async () => {
      unfilled();
      while (!backfillApiCalls(db)) { /* 끝까지 채운다 */ }
      db.run("UPDATE requests SET tokens_output = 5000 WHERE id = 'u-1'");
      const before = source();
      const tools = toolSource();
      db.run(`CREATE TRIGGER stop_sums BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'boom'); END`);
      const rows = old();
      await remove();
      expect(currentCleanupJob()).toMatchObject({ state: 'failed', failed_step: 2, removed_rows: 0 });
      expect(() => expireOp(db.filename, NOW - 7 * DAY)).toThrow(`recount of ${kind} failed`);
      expect(old()).toBe(rows);

      db.run('DROP TRIGGER stop_sums');
      await remove();
      expect(currentCleanupJob()).toMatchObject({ state: 'done' });
      expect(sums()).toEqual(before);
      expect(toolSums()).toEqual(tools);
    });
  }
});

describe('시작 거절', () => {
  it('고정 선택지 밖 기간은 400, 기준선이 기간보다 최근이거나 하루 넘게 지났으면 409 stale_preview', async () => {
    expect(await startCleanup(db, { days: 10 }, NOW)).toEqual({ ok: false, status: 400, error: 'bad_days' });
    expect(await startCleanup(db, { days: 7, cutoff: NOW - 6 * DAY }, NOW)).toEqual({ ok: false, status: 409, error: 'stale_preview' });
    expect(await startCleanup(db, { days: 7, cutoff: NOW - 9 * DAY }, NOW)).toEqual({ ok: false, status: 409, error: 'stale_preview' });
  });

  it('도는 중에 또 누르면 409 busy (자동 정리와도 같은 표지)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    setCleanupOpRunner(async (op) => { if (op.op === 'backup') await gate; return inline(op); });
    expect((await startCleanup(db, { days: 7 }, NOW)).ok).toBe(true);
    expect(await startCleanup(db, { days: 7 }, NOW)).toEqual({ ok: false, status: 409, error: 'busy' });
    expect(startReclaim(db)).toEqual({ ok: false, status: 409, error: 'busy' });
    release();
    await waitForCleanup();
  });
});

describe('Worker 경로', () => {
  it('기본 실행기(Worker)로도 미리보기·지우기가 같은 결과', async () => {
    setCleanupOpRunner(null);
    const p = await getCleanupPreview(db, NOW);
    expect(p.periods[0].sessions).toBe(2);
    await startCleanup(db, { days: 7, cutoff: p.periods[0].cutoff }, NOW);
    await waitForCleanup();
    expect(currentCleanupJob()).toMatchObject({ state: 'done', deleted_sessions: 2 });
  });

  describe('지우기는 한 번만 돈다', () => {
    const RealWorker = globalThis.Worker;
    const remove = (): CleanupOp => ({ op: 'remove', dbPath: db.filename, cutoff: NOW - 7 * DAY });
    const old = () => count("SELECT COUNT(*) AS c FROM sessions WHERE id IN ('old-1','old-2')");
    /** 띄운 Worker 의 주소와 보낸 작업. */
    let spawned: string[];
    let sent: string[];
    let warn: ReturnType<typeof spyOn>;
    beforeEach(() => {
      spawned = [];
      sent = [];
      warn = spyOn(console, 'warn').mockImplementation(() => {});
      globalThis.Worker = function (spec: string) {
        spawned.push(spec);
        const w = new RealWorker(spec);
        const post = w.postMessage.bind(w);
        w.postMessage = ((m: { op?: string }) => { if (m.op) sent.push(m.op); post(m); }) as typeof w.postMessage;
        return w;
      } as unknown as typeof Worker;
    });
    afterEach(() => {
      globalThis.Worker = RealWorker;
      warn.mockRestore();
    });

    it('묶은 코드로 Worker 하나를 띄워 작업을 한 번 보내고, 메인 스레드에서 다시 돌지 않는다', async () => {
      expect(await runInWorker(remove())).toMatchObject({ sessions: 2 });
      expect(spawned).toEqual([expect.stringMatching(/^blob:/)]);
      expect(sent).toEqual(['remove']);
      expect(warn).not.toHaveBeenCalled();
    });

    it('코드 읽기가 제한 시간을 넘기면 실패로 끝나고, 뒤늦게 읽혀도 지우지 않는다', async () => {
      const realSetTimeout = globalThis.setTimeout;
      const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) =>
        realSetTimeout(fn, ms === 600_000 ? 20 : ms)) as typeof setTimeout);
      let arrive!: (spec: string) => void;
      try {
        const late = new Promise<string>((ok) => { arrive = ok; });
        await expect(runInWorker(remove(), () => late)).rejects.toThrow('cleanup remove timed out');
      } finally {
        timers.mockRestore();
      }
      arrive(join(import.meta.dir, '../cleanup-worker.ts'));
      await Bun.sleep(300);
      expect(spawned).toEqual([]);
      expect(old()).toBe(2);
    });

    it('Worker 가 뜨지 못하면 전처럼 메인 스레드에서 한 번 돈다', async () => {
      const broken = join(dir, 'broken.ts');
      writeFileSync(broken, "throw new Error('cannot load');");
      expect(await runInWorker(remove(), async () => broken)).toMatchObject({ sessions: 2 });
      expect(spawned).toHaveLength(1);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(old()).toBe(0);
    });

    it('제한 시간을 넘겨 실패로 끝난 뒤 Worker 가 죽어도 메인 스레드에서 지우지 않는다', async () => {
      const dying = join(dir, 'dying.ts');
      writeFileSync(dying, "self.onmessage = () => { setTimeout(() => { throw new Error('died late'); }, 300); };");
      const realSetTimeout = globalThis.setTimeout;
      const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) =>
        realSetTimeout(fn, ms === 600_000 ? 200 : ms)) as typeof setTimeout);
      try {
        await expect(runInWorker(remove(), async () => dying)).rejects.toThrow('cleanup remove timed out');
      } finally {
        timers.mockRestore();
      }
      await Bun.sleep(1_000);
      expect(spawned).toHaveLength(1);
      expect(old()).toBe(2);
    });

    it('코드 주소를 얻지 못하면 매달리지 않고 실패하며 지우지 않는다', async () => {
      const run = runInWorker(remove(), () => Promise.reject(new Error('no code'))).catch((err: Error) => err.message);
      expect(await Promise.race([run, Bun.sleep(1_000).then(() => 'still waiting')])).toBe('no code');
      expect(old()).toBe(2);
    });
  });
});

describe('API', () => {
  const call = (method: string, path: string, body?: unknown) =>
    settingsRouter(new Request(`http://127.0.0.1${path}`, {
      method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    }), db);

  it('GET 미리보기 → POST 시작 202 → /api/settings/storage 의 cleanup_job 이 단계를 보인다', async () => {
    const pre = await (await call('GET', '/api/settings/storage/cleanup'))!.json() as { data: { periods: Array<{ cutoff: number }> } };
    const start = await call('POST', '/api/settings/storage/cleanup', { days: 7, cutoff: pre.data.periods[0].cutoff });
    expect(start!.status).toBe(202);
    await waitForCleanup();
    const storage = await (await call('GET', '/api/settings/storage'))!.json() as { data: { cleanup_job: { state: string; step: number } } };
    expect(storage.data.cleanup_job).toMatchObject({ state: 'done', step: 3 });

    const bad = await call('POST', '/api/settings/storage/cleanup', { days: 3 });
    expect(bad!.status).toBe(400);
    expect(await bad!.json()).toEqual({ success: false, error: 'bad_days' });
    const reclaim = await call('POST', '/api/settings/storage/cleanup/reclaim');
    expect(reclaim!.status).toBe(202);
    await waitForCleanup();
  });
});

describe('한 번에 지우기 한도(409 too_large — 지우기가 작업 시간 한도를 넘지 않게)', () => {
  it('미리보기는 선택지마다 한도 초과를 알리고, 넘는 기간은 시작 전에 409 too_large — 아무것도 지우지 않는다', async () => {
    setCleanupRowLimit(2); // 시드: 7일보다 오래된 요청 3행
    try {
      const p = await getCleanupPreview(db, NOW);
      expect(p.periods[0]).toMatchObject({ days: 7, sessions: 2, too_large: true });
      expect(p.periods[1]).toMatchObject({ days: 30, too_large: false });
      expect(p.too_large).toBe(true);
      expect(await startCleanup(db, { days: 7, cutoff: p.periods[0].cutoff }, NOW)).toEqual({ ok: false, status: 409, error: 'too_large' });
      expect(currentCleanupJob()).toBeNull();
      expect(count("SELECT COUNT(*) AS c FROM sessions WHERE id IN ('old-1','old-2')")).toBe(2);
      // 막힌 뒤 표지가 풀려 다른 정리를 시작할 수 있다.
      setCleanupRowLimit(null);
      expect((await startCleanup(db, { days: 7 }, NOW)).ok).toBe(true);
      await waitForCleanup();
    } finally {
      setCleanupRowLimit(null);
    }
  });
});
