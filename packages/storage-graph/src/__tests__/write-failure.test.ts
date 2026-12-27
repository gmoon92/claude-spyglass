/**
 * write-failure.test.ts — WAL 쓰기가 실패한 연결을 더 쓰지 않고, 쓸 수 있게 되면 다시 연다.
 *
 * 왜: 디스크가 차서 쓰기가 한 번 실패하면 라이브러리의 메모리에는 그 행이 반쯤 남는다. 그 연결로 계속 쓰면 다른 행이 조용히 빠지고
 *   기본 키로 찾을 수 없는 행이 생기며, 본 파일에 합치면 다시 열어도 그대로다.
 *
 * 파일 크기 한도(RLIMIT_FSIZE)로 진짜 쓰기 실패를 만든다.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { dlopen, ptr } from 'bun:ffi';
import { SpyglassDatabase } from '@spyglass/storage';
import { mkdirSync, mkdtempSync, rmSync, rmdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeLadybugClient, getLadybugClient, getLadybugClientStatus, waitForPendingCloses, type LadybugClient } from '../client';
import { getCircuitBreaker, resetCircuitBreaker } from '../runtime/circuit-breaker';
import { mainFileStamp } from '../runtime/checkpoint-files';
import { getGraphDbPath } from '../runtime/paths';
import { getSyncCursor, resetSyncCursor } from '../sync/cursor';
import { restartGraphSyncWorker, runOutboxTick, stopGraphSyncWorker } from '../sync/worker';

const RLIMIT_FSIZE = 1;
const SIGXFSZ = 25;
const SIG_IGN = 1;
const { symbols: libc } = dlopen(process.platform === 'darwin' ? 'libSystem.B.dylib' : 'libc.so.6', {
  getrlimit: { args: ['i32', 'ptr'], returns: 'i32' },
  setrlimit: { args: ['i32', 'ptr'], returns: 'i32' },
  signal: { args: ['i32', 'usize'], returns: 'usize' },
});
const limit = new BigUint64Array(2);
libc.getrlimit(RLIMIT_FSIZE, ptr(limit));
const unlimited = limit[0];
libc.signal(SIGXFSZ, SIG_IGN);
function limitFileSize(bytes: number | null): void {
  limit[0] = bytes === null ? unlimited : BigInt(bytes);
  if (libc.setrlimit(RLIMIT_FSIZE, ptr(limit)) !== 0) throw new Error('setrlimit failed');
}

const saved = { home: process.env.SPYGLASS_HOME, minFree: process.env.SPYGLASS_DISK_MIN_FREE_MB };
let home: string;
let db: SpyglassDatabase;
let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'graph-write-failure-'));
  process.env.SPYGLASS_HOME = home;
  resetSyncCursor();
  resetCircuitBreaker();
  warn = spyOn(console, 'warn').mockImplementation(() => {});
  db = new SpyglassDatabase({ dbPath: ':memory:', autoInit: true }); // 파일이면 아래 한도에 함께 걸린다
});
afterEach(async () => {
  limitFileSize(null);
  setDiskFull(false);
  stopGraphSyncWorker();
  await waitForPendingCloses();
  resetSyncCursor();
  resetCircuitBreaker();
  warn.mockRestore();
  db.close();
  if (saved.home === undefined) delete process.env.SPYGLASS_HOME; else process.env.SPYGLASS_HOME = saved.home;
  rmSync(home, { recursive: true, force: true });
});

function setDiskFull(full: boolean): void {
  if (full) process.env.SPYGLASS_DISK_MIN_FREE_MB = '999999999';
  else if (saved.minFree === undefined) delete process.env.SPYGLASS_DISK_MIN_FREE_MB;
  else process.env.SPYGLASS_DISK_MIN_FREE_MB = saved.minFree;
}
function addSessions(from: number, to: number): void {
  const insert = db.instance.prepare('INSERT INTO sessions (id, project_name, started_at) VALUES (?, ?, ?)');
  for (let i = from; i <= to; i++) insert.run(`s${i}`, 'p', i);
}
const tick = (client: LadybugClient) => runOutboxTick(db.instance, client, getSyncCursor(), getCircuitBreaker());
const maxAttempts = () => (db.instance.query('SELECT max(attempts) AS n FROM kuzu_outbox').get() as { n: number }).n;

/** 1~60 은 들어가고, 61~100 을 넣는 도중 쓰기가 실패한다. */
async function failWhileSyncing(): Promise<LadybugClient> {
  addSessions(1, 60);
  const client = await getLadybugClient();
  await tick(client);
  expect(getSyncCursor().current).toBe(60);
  addSessions(61, 100);
  limitFileSize(statSync(`${getGraphDbPath()}.wal`).size + 2_000);
  setDiskFull(true);
  const { error } = await tick(client);
  expect(String(error)).toContain('Cannot write to file');
  return client;
}
function freeSpace(): void {
  limitFileSize(null);
  setDiskFull(false);
}
/** 닫고 다시 열어, 1~last 가 하나씩만 있고 기본 키로 찾아지는지 본다. */
async function expectAllAfterReopen(last: number): Promise<void> {
  closeLadybugClient();
  await waitForPendingCloses();
  const client = await getLadybugClient();
  const ids = Array.from({ length: last }, (_, i) => `s${i + 1}`);
  const all = (await client.query('MATCH (s:Session) RETURN s.id AS id')).rows.map((r) => String(r.id));
  expect(all.sort()).toEqual([...ids].sort());
  const missing: string[] = [];
  for (const id of ids) if ((await client.query('MATCH (s:Session {id: $id}) RETURN s.id AS id', { id })).rows.length !== 1) missing.push(id);
  expect(missing).toEqual([]);
}

describe('동기화 도중 쓰기가 실패했을 때', () => {
  it('공간이 생기면 다시 열어 빠진 행 없이 이어 간다', async () => {
    await failWhileSyncing();
    freeSpace();
    for (let i = 0; i < 3; i++) await tick(await getLadybugClient());
    expect(getSyncCursor().current).toBe(100);
    await expectAllAfterReopen(100);
  });

  it('합친 직후라 새 WAL 을 만들다 실패해도 다시 열어 이어 간다', async () => {
    addSessions(1, 60);
    const client = await getLadybugClient();
    await tick(client);
    expect(await client.checkpoint()).toBe(true);
    addSessions(61, 100);
    const wal = `${getGraphDbPath()}.wal`;
    mkdirSync(wal); // 찬 디스크에서처럼 이 파일을 열지 못한다
    expect(String((await tick(client)).error)).toContain('Cannot open file');
    rmdirSync(wal);
    expect((await tick(await getLadybugClient())).error).toBeNull(); // 그대로 이어 쓰면 반쯤 남은 행이 기본 키 중복으로 실패한다
    expect(getSyncCursor().current).toBe(100);
    await expectAllAfterReopen(100);
  });

  it('[다시 시작] 해도 어긋난 메모리를 본 파일에 합치지 않는다', async () => {
    await failWhileSyncing();
    freeSpace();
    expect(restartGraphSyncWorker().refused).toBeNull();
    stopGraphSyncWorker();
    for (let i = 0; i < 3; i++) await tick(await getLadybugClient());
    await expectAllAfterReopen(100);
  });

  it('닫기를 기다리던 쓰기가 실패해도 합치지 않고 닫는다', async () => {
    addSessions(1, 60);
    const client = await getLadybugClient();
    await tick(client);
    expect(await client.checkpoint()).toBe(true);
    const merged = mainFileStamp(getGraphDbPath());
    const wal = `${getGraphDbPath()}.wal`;
    mkdirSync(wal);
    const writing = client.query('MERGE (s:Session {id: $id}) SET s.project_name = "p"', { id: 's61' });
    closeLadybugClient(); // 쓰기가 끝난 뒤로 미뤄진다
    await expect(writing).rejects.toThrow('Cannot open file');
    await waitForPendingCloses();
    rmdirSync(wal);
    expect(mainFileStamp(getGraphDbPath())).toBe(merged);
    addSessions(61, 100);
    expect((await tick(await getLadybugClient())).error).toBeNull();
    await expectAllAfterReopen(100);
  });

  it('공간이 있는데도 되풀이해 실패하면, 앞의 행이 성공했더라도 연속 3번에 회로를 연다', async () => {
    addSessions(1, 60);
    await tick(await getLadybugClient());
    for (let round = 1; round <= 3; round++) {
      expect(getCircuitBreaker().getState()).toBe('CLOSED');
      addSessions(round * 100, round * 100 + 40);
      const client = await getLadybugClient();
      const walBytes = statSync(`${getGraphDbPath()}.wal`, { throwIfNoEntry: false })?.size ?? 0;
      limitFileSize(walBytes + 2_000);
      const { processed, error } = await tick(client);
      limitFileSize(null); // 한도가 걸린 채 닫으면 프로세스가 죽는다
      expect(String(error)).toContain('Cannot write to file');
      expect(processed).toBeGreaterThan(0);
    }
    expect(getCircuitBreaker().getState()).toBe('OPEN');
  });

  it('공간이 없는 동안은 닫지도 쓰지도 않고 이유를 알린다. 실패 횟수를 세거나 회로를 열지 않는다', async () => {
    const client = await failWhileSyncing();
    const cursor = getSyncCursor().current;
    for (let i = 0; i < 10; i++) {
      await expect(getLadybugClient()).rejects.toThrow('low disk space');
      await expect(client.query('MATCH (s:Session) RETURN s.id AS id')).rejects.toThrow('low disk space');
    }
    expect(getLadybugClientStatus()).toMatchObject({ state: 'idle', error: expect.stringContaining('low disk space') });
    expect(await client.checkpoint()).toBe(false);
    expect(getSyncCursor().current).toBe(cursor);
    expect(maxAttempts()).toBe(0);
    expect(getCircuitBreaker().getState()).toBe('CLOSED');
  });
});
