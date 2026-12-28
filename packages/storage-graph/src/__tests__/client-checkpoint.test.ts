/**
 * client-checkpoint.test.ts — CHECKPOINT 와 열기·닫기·조회가 겹쳐도 그래프가 깨지지 않는다.
 *
 * 왜: 쓰기가 남긴 메모리를 풀려고 CHECKPOINT 를 자주 한다. 그런데 CHECKPOINT 도중에 닫고 같은 프로세스에서 다시 열면
 *   ([다시 시작]) 같은 파일에 연결이 둘 붙어 기본 키 중복으로 실패하고, 파일이 망가져 서버를 다시 띄워도 열리지 않았다.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { closeLadybugClient, getLadybugClient, getLadybugClientStatus, LadybugClient, LadybugUnavailableError, waitForPendingCloses } from '../client';
import type { LadybugNativeModule } from '../ladybug-native-types';
import { getCircuitBreaker, resetCircuitBreaker } from '../runtime/circuit-breaker';
import { mainFileStamp, setAsideWal } from '../runtime/checkpoint-files';
import { loadNativeModule } from '../runtime/native-module';
import { getGraphDbPath, getSyncStatePath } from '../runtime/paths';
import { getSyncCursor, resetSyncCursor } from '../sync/cursor';
import { getSyncWorkerStatus, restartGraphSyncWorker, stopGraphSyncWorker } from '../sync/worker';

const saved = process.env.SPYGLASS_HOME;
const homes: string[] = [];
function useNewHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'graph-checkpoint-'));
  homes.push(home);
  process.env.SPYGLASS_HOME = home;
  resetSyncCursor(); // 커서는 처음 읽은 위치를 기억한다
  return home;
}
beforeEach(() => { useNewHome(); }); // 가짜 네이티브만 쓰는 테스트도 커서 파일을 적는다 — 실제 ~/.spyglass 에 닿지 않게
afterEach(async () => {
  stopGraphSyncWorker();
  resetSyncCursor();
  await waitForPendingCloses();
  resetCircuitBreaker();
  if (saved === undefined) delete process.env.SPYGLASS_HOME; else process.env.SPYGLASS_HOME = saved;
  delete process.env.SPYGLASS_DISK_MIN_FREE_MB;
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

/** 네이티브 연결 흉내 — CHECKPOINT 를 언제 끝낼지 테스트가 정한다. */
function clientWithFakeNative(dbPath: string | null = null) {
  const log: string[] = [];
  let finish!: (err?: Error) => void;
  const conn = {
    query: (cypher: string) => {
      log.push(cypher);
      return new Promise((resolve, reject) => { finish = (err) => (err ? reject(err) : resolve([])); });
    },
    prepare: async () => ({}),
    execute: async () => [],
    querySync: (cypher: string) => { log.push(cypher); },
    closeSync: () => { log.push('conn closed'); },
  };
  const client = new LadybugClient();
  Object.assign(client, { connHandle: conn, dbHandle: { closeSync: () => { log.push('db closed'); } }, state: 'ready', dbPath });
  return { client, log, finish: (err?: Error) => finish(err) };
}

/** 디스크가 모자란 것처럼 — 어떤 디스크보다 큰 여유를 요구한다. */
const pretendDiskIsFull = (): void => { process.env.SPYGLASS_DISK_MIN_FREE_MB = String(1e9); };
/** 도중에 실패한 CHECKPOINT 가 남기는 파일 */
const leftover = (dbPath: string): string => `${dbPath}.wal.checkpoint`;

const countSessions = async (client: LadybugClient): Promise<number> =>
  Number((await client.query('MATCH (s:Session) RETURN count(s) AS n')).rows[0].n);

const walBytes = (dbPath: string): number => (existsSync(`${dbPath}.wal`) ? statSync(`${dbPath}.wal`).size : 0);

describe('연 직후 CHECKPOINT', () => {
  it('지난번에 남은 WAL 을 열자마자 본 파일로 합친다', async () => {
    useNewHome();
    const first = await getLadybugClient();
    await first.query(`UNWIND range(1, 300) AS i CREATE (:Session {id: 's' + string(i), project_name: 'p', started_at: i})`);
    const leftFrom = getGraphDbPath();
    expect(walBytes(leftFrom)).toBeGreaterThan(0);
    // 강제 종료된 서버가 남긴 파일 — 닫지 않은 채 복사한다.
    useNewHome();
    const left = getGraphDbPath();
    mkdirSync(dirname(left), { recursive: true });
    for (const ext of ['', '.wal']) copyFileSync(leftFrom + ext, left + ext);

    const reopened = new LadybugClient();
    await reopened.connect();
    expect(walBytes(left)).toBe(0);
    expect(Number((await reopened.query('MATCH (s:Session) RETURN count(s) AS n')).rows[0].n)).toBe(300);
    reopened.close();
  }, 30_000);
});

describe('CHECKPOINT 실패', () => {
  it('던지지 않고 회로에도 보고하지 않는다 — 그래프 읽기·쓰기는 그대로 된다', async () => {
    resetCircuitBreaker();
    const { client, finish } = clientWithFakeNative();
    const done = client.checkpoint();
    finish(new Error('disk full'));
    expect(await done).toBe(false);
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
    expect(client.isReady()).toBe(true);
  });
});

describe('디스크가 모자랄 때', () => {
  it('CHECKPOINT 를 부르지 않고, 닫을 때도 합치지 않는다', async () => {
    const dbPath = join(useNewHome(), 'g.lbug');
    pretendDiskIsFull();
    const { client, log } = clientWithFakeNative(dbPath);
    expect(await client.checkpoint()).toBe(false);
    client.close();
    expect(log).toEqual(['CALL force_checkpoint_on_close=false', 'conn closed', 'db closed']);
  });

  it('도중에 실패한 CHECKPOINT 의 파일은 남겨 두고, 그 파일이 있으면 합치지 않고 닫는다', async () => {
    const dbPath = join(useNewHome(), 'g.lbug');
    writeFileSync(leftover(dbPath), 'only copy of some rows');
    const { client, log, finish } = clientWithFakeNative(dbPath);
    const checkpoint = client.checkpoint();
    client.close(); // 실패가 확인된 뒤에 닫는다
    finish(new Error('Cannot write to file'));
    expect(await checkpoint).toBe(false);
    expect(existsSync(leftover(dbPath))).toBe(true);
    expect(log).toEqual(['CHECKPOINT', 'CALL force_checkpoint_on_close=false', 'conn closed', 'db closed']);
  });

  it('공간이 있고 남은 파일이 없으면 닫을 때 합친다', () => {
    const dbPath = join(useNewHome(), 'g.lbug');
    writeFileSync(`${dbPath}.wal`, 'rows');
    const { client, log } = clientWithFakeNative(dbPath);
    client.close();
    expect(log).toEqual(['conn closed', 'db closed']);
  });

  it('실제 그래프: 다음 CHECKPOINT 가 성공하면 남은 파일을 지워, 다시 열 수 있다', async () => {
    useNewHome();
    const client = await getLadybugClient();
    const dbPath = getGraphDbPath();
    await client.query(`UNWIND range(1, 300) AS i CREATE (:Session {id: 'd' + string(i), project_name: 'p', started_at: i})`);
    // 실패한 뒤 새로 쓴 것이 없는 상태 — .wal 은 없고, 기록은 본 파일과 남은 파일 양쪽에 있다
    copyFileSync(`${dbPath}.wal`, `${dbPath}.saved`);
    await client.checkpoint();
    renameSync(`${dbPath}.saved`, leftover(dbPath));
    expect(await client.checkpoint()).toBe(true);
    expect(existsSync(leftover(dbPath))).toBe(false);
    closeLadybugClient();
    expect(await countSessions(await getLadybugClient())).toBe(300);
  }, 30_000);

  it('실제 그래프: 실패 직후 강제 종료됐으면 공간이 생길 때까지 열지 않고, 생기면 남은 파일로 되살린다', async () => {
    useNewHome();
    resetCircuitBreaker();
    const first = await getLadybugClient();
    await first.checkpoint();
    await first.query(`UNWIND range(1, 300) AS i CREATE (:Session {id: 'k' + string(i), project_name: 'p', started_at: i})`);
    const from = getGraphDbPath();
    const reopened = new LadybugClient();
    useNewHome();
    const left = getGraphDbPath();
    mkdirSync(dirname(left), { recursive: true });
    copyFileSync(from, left);
    copyFileSync(`${from}.wal`, leftover(left));

    // 라이브러리는 열자마자 이 파일을 지운다 — 합칠 공간이 없을 때 열면 기록이 메모리에만 남는다
    pretendDiskIsFull();
    await expect(reopened.connect()).rejects.toThrow('low disk space');
    expect(existsSync(leftover(left))).toBe(true);
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);

    delete process.env.SPYGLASS_DISK_MIN_FREE_MB;
    await reopened.connect();
    expect(await countSessions(reopened)).toBe(300);
    reopened.close();
    const again = new LadybugClient();
    await again.connect();
    expect(await countSessions(again)).toBe(300);
    again.close();
  }, 30_000);

  it('남은 파일로 되살린 기록을 아직 합치지 못했으면, 공간이 모자라도 닫을 때 합치게 둔다', () => {
    const { client, log } = clientWithFakeNative(join(useNewHome(), 'g.lbug'));
    Object.assign(client, { hasUnmergedRecovery: true });
    pretendDiskIsFull();
    client.close();
    expect(log).toEqual(['conn closed', 'db closed']);
  });

  it('실제 그래프: 라이브러리의 자동 CHECKPOINT 는 꺼져 있다', async () => {
    useNewHome();
    const client = await getLadybugClient();
    const { rows } = await client.query(`CALL current_setting('auto_checkpoint') RETURN *`);
    expect(String(Object.values(rows[0])[0]).toLowerCase()).toBe('false');
  }, 30_000);
});

describe('공간이 모자라면 열지 않는다', () => {
  it('남은 파일이 없어도 열지 않고, 이유를 상태에 남기고 로그는 한 번만 남긴다', async () => {
    useNewHome();
    resetCircuitBreaker();
    pretendDiskIsFull();
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(getLadybugClient()).rejects.toThrow('low disk space');
      await expect(getLadybugClient()).rejects.toThrow('low disk space');
      expect(warn.mock.calls.filter(([m]) => String(m).includes('low disk space'))).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
    expect(getLadybugClientStatus()).toMatchObject({ state: 'idle', error: expect.stringContaining('low disk space') });
    expect(existsSync(getGraphDbPath())).toBe(false);
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);

    delete process.env.SPYGLASS_DISK_MIN_FREE_MB;
    await getLadybugClient();
    expect(getLadybugClientStatus()).toMatchObject({ state: 'ready', error: null });
  }, 30_000);

  // 디스크가 가득 찬 채 닫으면 네이티브 소멸자가 WAL 을 쓰다 실패해 서버와 프록시가 함께 죽는다
  it('[다시 시작] 은 열려 있는 그래프를 닫지 않고 거절하며 이유를 돌려준다', async () => {
    useNewHome();
    resetCircuitBreaker();
    const client = await getLadybugClient();
    pretendDiskIsFull();
    expect(restartGraphSyncWorker()).toMatchObject({ refused: expect.stringContaining('low disk space'), running: false });
    expect(client.isReady()).toBe(true);

    delete process.env.SPYGLASS_DISK_MIN_FREE_MB;
    expect(restartGraphSyncWorker()).toMatchObject({ refused: null, running: true });
    expect(client.isReady()).toBe(false);
    expect(getSyncWorkerStatus().running).toBe(true);
  }, 30_000);
});

describe('WAL 을 끝까지 다시 적용하지 못할 때', () => {
  /** 서버가 죽으며 남긴 파일. 본 파일에 100건, WAL 에 한 건씩 100건이 있다. */
  async function leaveCrashedGraph(damage: (dbPath: string) => void, syncState: (dbPath: string) => Record<string, unknown>): Promise<string> {
    useNewHome();
    const writer = await getLadybugClient();
    await writer.query(`UNWIND range(1, 100) AS i CREATE (:Session {id: 'm' + string(i), project_name: 'p', started_at: i})`);
    await writer.checkpoint();
    for (let i = 0; i < 100; i++) await writer.query(`CREATE (:Session {id: 'w${i}', project_name: 'p', started_at: ${i}})`);
    const from = getGraphDbPath();
    const files = ['', '.wal'].map((ext) => [ext, readFileSync(from + ext)] as const);
    closeLadybugClient();
    await waitForPendingCloses();
    useNewHome();
    const left = getGraphDbPath();
    for (const [ext, bytes] of files) writeFileSync(left + ext, bytes);
    writeFileSync(getSyncStatePath(), JSON.stringify(syncState(left)));
    damage(left);
    return left;
  }
  const checkpointedAt400 = (dbPath: string) => ({ cursor: 900, checkpoint: { cursor: 400, file: mainFileStamp(dbPath) } });
  const cutWal = (dbPath: string): void => truncateSync(`${dbPath}.wal`, statSync(`${dbPath}.wal`).size - 7);

  it('끝이 잘렸으면 그 앞까지 열고, 빠진 행을 다시 넣도록 커서를 마지막 CHECKPOINT 로 되돌린다', async () => {
    await leaveCrashedGraph(cutWal, checkpointedAt400);
    resetCircuitBreaker();
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await countSessions(await getLadybugClient())).toBe(199);
      expect(warn.mock.calls.filter(([m]) => /WAL.*400/.test(String(m)))).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
    expect(getSyncCursor().current).toBe(400);
    expect(JSON.parse(readFileSync(getSyncStatePath(), 'utf8')).cursor).toBe(400);
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
    expect(getLadybugClientStatus()).toMatchObject({ state: 'ready', walRecovery: { at: expect.any(Number), resyncFrom: 400 } });

    // 다시 시작해도 멀쩡히 열리고, 기록이 빠질 수 있었다는 표시는 남는다
    closeLadybugClient();
    expect(await countSessions(await getLadybugClient())).toBe(199);
    expect(getLadybugClientStatus().walRecovery?.resyncFrom).toBe(400);
  }, 30_000);

  it.each([
    ['적어 둔 CHECKPOINT 가 없으면', () => ({ cursor: 900 })],
    ['본 파일이 그 CHECKPOINT 때와 다르면(옛 버전이 그 사이 돌았다)', () => ({ cursor: 900, checkpoint: { cursor: 400, file: '1-1' } })],
  ])('%s 위치를 믿지 않고 처음부터 다시 넣는다', async (_name, syncState) => {
    await leaveCrashedGraph(cutWal, syncState);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await getLadybugClient();
    } finally {
      warn.mockRestore();
    }
    expect(getSyncCursor().current).toBe(0);
    expect(getLadybugClientStatus().walRecovery?.resyncFrom).toBe(0);
  }, 30_000);

  it.each([
    ['본 파일이 깨졌으면', (dbPath: string) => writeFileSync(dbPath, 'x'.repeat(8192))],
    ['본 파일이 잘렸으면', (dbPath: string) => truncateSync(dbPath, 8192)],
  ])('%s 이 길로 열지 않고 실패로 둔다', async (_name, damage) => {
    const left = await leaveCrashedGraph(damage, checkpointedAt400);
    const wal = walBytes(left);
    let opens = 0;
    const native = await loadNativeModule();
    const RealDatabase = (native.default ?? native).Database!;
    const client = new LadybugClient(async () => ({
      ...(native.default ?? native),
      Database: class extends (RealDatabase as new (...args: unknown[]) => object) { constructor(...args: unknown[]) { super(...args); opens++; } },
    }) as unknown as LadybugNativeModule);
    await expect(client.connect()).rejects.toBeInstanceOf(LadybugUnavailableError);
    expect(client.status()).toMatchObject({ state: 'failed' });
    expect(opens).toBe(1);
    expect(walBytes(left)).toBe(wal);
    expect(getSyncCursor().current).toBe(900);
  }, 30_000);
});

describe('남은 파일로 되살린 뒤 합치기 전에 죽었을 때', () => {
  // 라이브러리는 여는 순간 남은 파일을 지운다 — 합치기 전에 죽으면 그 기록은 어디에도 없다
  const syncState = () => JSON.parse(readFileSync(getSyncStatePath(), 'utf8'));

  /** 본 파일에 100건, 남은 파일에 100건. 커서는 900, 마지막 CHECKPOINT 는 400 이다. */
  async function leaveFailedCheckpoint(): Promise<string> {
    useNewHome();
    const left = getGraphDbPath();
    const writer = await getLadybugClient();
    await writer.query(`UNWIND range(1, 100) AS i CREATE (:Session {id: 'm' + string(i), project_name: 'p', started_at: i})`);
    await writer.checkpoint();
    await writer.query(`UNWIND range(1, 100) AS i CREATE (:Session {id: 'w' + string(i), project_name: 'p', started_at: i})`);
    const files = ['', '.wal'].map((ext) => readFileSync(left + ext));
    closeLadybugClient();
    await waitForPendingCloses();
    useNewHome();
    const crashed = getGraphDbPath();
    writeFileSync(crashed, files[0]);
    writeFileSync(leftover(crashed), files[1]);
    writeFileSync(getSyncStatePath(), JSON.stringify({ cursor: 900, checkpoint: { cursor: 400, file: mainFileStamp(crashed) } }));
    return crashed;
  }

  /** 파일을 연 직후(합치기 전)에 하는 일을 끼워 넣은 클라이언트 */
  async function clientThat(afterOpen: () => void): Promise<LadybugClient> {
    const native = await loadNativeModule();
    const mod = native.default ?? native;
    const RealDatabase = mod.Database as unknown as new (...args: unknown[]) => { init(): Promise<void> };
    let opened = false; // 연결을 만들 때 init 이 다시 불린다
    return new LadybugClient(async () => ({
      ...mod,
      Database: class extends RealDatabase { async init() { await super.init(); if (!opened) { opened = true; afterOpen(); } } },
    }) as unknown as LadybugNativeModule);
  }

  it('다음에 열 때 커서를 마지막 CHECKPOINT 로 되돌리고 알린다', async () => {
    const dir = dirname(await leaveFailedCheckpoint());
    const died = mkdtempSync(join(tmpdir(), 'graph-died-'));
    homes.push(died);
    const dying = await clientThat(() => { Bun.spawnSync(['cp', '-Rp', dir, died]); }); // 이 순간 죽은 프로세스가 남긴 폴더
    await dying.connect();
    dying.close();
    await waitForPendingCloses();
    useNewHome();
    Bun.spawnSync(['cp', '-Rp', `${join(died, 'graph')}/.`, dirname(getGraphDbPath())]); // -p: 수정 시각까지 그대로
    expect(existsSync(leftover(getGraphDbPath()))).toBe(false);

    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await countSessions(await getLadybugClient())).toBe(100);
      expect(warn.mock.calls.filter(([m]) => /400/.test(String(m)))).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
    expect(getSyncCursor().current).toBe(400);
    expect(getLadybugClientStatus().walRecovery?.resyncFrom).toBe(400);
  }, 30_000);

  it('남은 파일이 그대로면 잃은 것이 없다 — 커서를 두고 그 파일로 되살린다', async () => {
    const left = await leaveFailedCheckpoint();
    writeFileSync(getSyncStatePath(), JSON.stringify({ ...syncState(), recovering: mainFileStamp(leftover(left)) }));
    expect(await countSessions(await getLadybugClient())).toBe(200);
    expect(getSyncCursor().current).toBe(900);
  }, 30_000);

  it.each([
    ['합치고 나면', () => {}],
    ['여는 도중 닫혀도([다시 시작]) 합친 뒤에 닫아', (client: LadybugClient) => client.close()],
  ])('%s 다음에 열 때 커서를 되돌리지 않는다', async (_name, whileOpening) => {
    await leaveFailedCheckpoint();
    const client: LadybugClient = await clientThat(() => whileOpening(client));
    await client.connect().catch(() => {});
    expect(syncState().recovering).toBeNull();
    client.close();
    await waitForPendingCloses();
    resetSyncCursor();
    expect(await countSessions(await getLadybugClient())).toBe(200);
    expect(getSyncCursor().current).toBe(900);
  }, 30_000);

  it('아직 반영한 행이 없어도 합치고 나면 표시를 지운다', async () => {
    await leaveFailedCheckpoint();
    writeFileSync(getSyncStatePath(), JSON.stringify({ cursor: 0 }));
    await getLadybugClient();
    expect(syncState().recovering).toBeNull();
  }, 30_000);

  it('되살린다는 표시를 적지 못하면 열지 않고, 적을 수 있게 되면 연다', async () => {
    const left = await leaveFailedCheckpoint();
    const blocker = `${getSyncStatePath()}.tmp`;
    mkdirSync(blocker);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const client = new LadybugClient();
    try {
      for (let i = 0; i < 2; i++) await expect(client.connect()).rejects.toBeInstanceOf(LadybugUnavailableError); // 동기화가 200ms 마다 다시 연다
    } finally {
      warn.mockRestore();
    }
    expect(existsSync(leftover(left))).toBe(true);
    rmSync(blocker, { recursive: true });
    await client.connect();
    expect(await countSessions(client)).toBe(200);
    client.close();
  }, 30_000);
});

describe('합칠 것이 없을 때', () => {
  // WAL 이 빈 채 CHECKPOINT 를 하다 죽으면 그래프가 다시 열리지 않는다(checkpoint-files.ts)
  it('CHECKPOINT 를 부르지 않고 성공으로 치며, 커서 위치는 적는다', async () => {
    const dbPath = join(useNewHome(), 'g.lbug');
    writeFileSync(dbPath, 'main');
    writeFileSync(`${dbPath}.wal`, '');
    const { client, log } = clientWithFakeNative(dbPath);
    client.unmergedRows = 5;
    getSyncCursor().advance(50);
    expect(await client.checkpoint()).toBe(true);
    expect(log).toEqual([]);
    expect(client.unmergedRows).toBe(0);
    expect(JSON.parse(readFileSync(getSyncStatePath(), 'utf8')).checkpoint).toEqual({ cursor: 50, file: mainFileStamp(dbPath) });
  });
});

describe('합칠 것이 없을 때 닫기', () => {
  it('라이브러리가 닫으며 하는 CHECKPOINT 도 끈다', () => {
    const { client, log } = clientWithFakeNative(join(useNewHome(), 'g.lbug'));
    client.close();
    expect(log).toEqual(['CALL force_checkpoint_on_close=false', 'conn closed', 'db closed']);
  });
});

describe('CHECKPOINT 도중 죽어 WAL 이 열기를 막을 때', () => {
  /** 그 상태의 .wal 이 있는 동안 라이브러리가 내는 오류를 흉내 낸다. */
  async function clientOnStuckGraph(message = (path: string) => `Runtime exception: Database ID for temporary file '${path}.shadow' does not match the current database.`, queries: string[] = []): Promise<LadybugClient> {
    const native = await loadNativeModule();
    const mod = native.default ?? native;
    const RealDatabase = mod.Database as unknown as new (...args: unknown[]) => { init(): Promise<void> };
    const RealConnection = mod.Connection as unknown as new (...args: unknown[]) => { query(cypher: string): Promise<unknown> };
    return new LadybugClient(async () => ({
      ...mod,
      Connection: class extends RealConnection { query(cypher: string) { queries.push(cypher); return super.query(cypher); } },
      Database: class extends RealDatabase {
        async init() {
          const path = getGraphDbPath();
          if (existsSync(`${path}.wal`) || existsSync(leftover(path))) throw new Error(message(path));
          await super.init();
        }
      },
    }) as unknown as LadybugNativeModule);
  }
  async function leaveStuckGraph(): Promise<string> {
    useNewHome();
    const writer = await getLadybugClient();
    await writer.query(`UNWIND range(1, 100) AS i CREATE (:Session {id: 'm' + string(i), project_name: 'p', started_at: i})`);
    await writer.checkpoint();
    closeLadybugClient();
    await waitForPendingCloses();
    const left = getGraphDbPath();
    writeFileSync(`${left}.wal`, 'unfinished checkpoint');
    writeFileSync(getSyncStatePath(), JSON.stringify({ cursor: 900, checkpoint: { cursor: 400, file: mainFileStamp(left) } }));
    resetSyncCursor();
    return left;
  }

  it.each([
    ['.wal', true],
    ['.wal.checkpoint', true],
    ['.wal.checkpoint', false],
  ])('커서를 되돌리고 %s 을 옆으로 치운 뒤 연다(빈 .shadow %s)', async (ext, emptyShadow) => {
    const left = await leaveStuckGraph();
    if (emptyShadow) writeFileSync(`${left}.shadow`, '');
    renameSync(`${left}.wal`, left + ext);
    const queries: string[] = [];
    const client = await clientOnStuckGraph(undefined, queries);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await client.connect();
    } finally {
      warn.mockRestore();
    }
    expect(queries[0]).not.toBe('CHECKPOINT'); // 치웠으면 합칠 것이 없다
    expect(await countSessions(client)).toBe(100);
    expect(getSyncCursor().current).toBe(400);
    const movedTo = getLadybugClientStatus().walRecovery?.movedTo ?? [];
    expect(movedTo).toHaveLength(1);
    expect(movedTo[0]).toStartWith(`${left}${ext}.unreadable-`);
    expect(readFileSync(movedTo[0], 'utf8')).toBe('unfinished checkpoint');
    expect(JSON.parse(readFileSync(getSyncStatePath(), 'utf8')).recovering).toBeNull();
    client.close();
  }, 30_000);

  it('전에 치운 파일을 덮지 않는다', async () => {
    const left = await leaveStuckGraph();
    const now = spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    writeFileSync(`${left}.wal.unreadable-1700000000000`, 'earlier');
    try {
      expect(setAsideWal(left)).toEqual([`${left}.wal.unreadable-1700000000000-1`]);
    } finally {
      now.mockRestore();
    }
    expect(readFileSync(`${left}.wal.unreadable-1700000000000`, 'utf8')).toBe('earlier');
  }, 30_000);

  it.each([
    ['모듈 로드 거부', (p: string) => `dlopen(${dirname(p)}/lbugjs.node, 0x0001): tried: '${p}.shadow' (operation not permitted)`],
    ['권한 거부', (p: string) => `IO exception: Cannot open file ${p}.shadow: Operation not permitted`],
    ['본 파일 없음', (p: string) => `IO exception: Cannot open file ${p}: No such file or directory`],
    ['잠금', (p: string) => `IO exception: Could not set lock on file : ${p}`],
    ['디스크 가득 참', (p: string) => `IO exception: Cannot write to file ${p}.shadow: No space left on device`],
    ['다른 그래프의 WAL', (p: string) => `Runtime exception: Database ID for temporary file '${p}.wal' does not match the current database.`],
    ['다른 그래프의 .shadow', () => `Runtime exception: Database ID for temporary file '/other/g.lbug.shadow' does not match the current database.`],
  ])('%s 로 못 열었으면 파일도 커서도 그대로 둔다', async (_name, message) => {
    const left = await leaveStuckGraph();
    const client = await clientOnStuckGraph(message);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(client.connect()).rejects.toBeInstanceOf(LadybugUnavailableError);
    } finally {
      warn.mockRestore();
    }
    expect(readFileSync(`${left}.wal`, 'utf8')).toBe('unfinished checkpoint');
    expect(getSyncCursor().current).toBe(900);
  }, 30_000);

  it('.shadow 가 없어 못 열었으면 WAL 만 치우지 않고 그래프를 통째로 옮겨 처음부터 다시 만든다 — 치우고 열어도 일부 행이 끝내 들어가지 않는다(실측)', async () => {
    const left = await leaveStuckGraph();
    const client = await clientOnStuckGraph((p) => `IO exception: Cannot open file ${p}.shadow: No such file or directory`);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await client.connect();
    } finally {
      warn.mockRestore();
    }
    expect(await countSessions(client)).toBe(0);
    expect(getSyncCursor().current).toBe(0);
    const { movedTo } = getSyncCursor().rebuild!;
    expect(readFileSync(join(dirname(left), movedTo, 'spyglass.lbug.wal'), 'utf8')).toBe('unfinished checkpoint');
    client.close();
  }, 30_000);

  it('.shadow 에 내용이 있으면 치우지 않는다', async () => {
    const left = await leaveStuckGraph();
    renameSync(`${left}.wal`, leftover(left)); // .wal 과 .shadow 만 있으면 다른 길로 간다(graph-recovery.test.ts)
    writeFileSync(`${left}.shadow`, 'x');
    const client = await clientOnStuckGraph();
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(client.connect()).rejects.toBeInstanceOf(LadybugUnavailableError);
    } finally {
      warn.mockRestore();
    }
    expect(existsSync(leftover(left))).toBe(true);
    expect(getSyncCursor().current).toBe(900);
  }, 30_000);

  it('되돌린 커서를 적지 못하면 파일을 치우지도 열지도 않는다', async () => {
    const left = await leaveStuckGraph();
    mkdirSync(`${getSyncStatePath()}.tmp`);
    const client = await clientOnStuckGraph();
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (let i = 0; i < 2; i++) await expect(client.connect()).rejects.toThrow('sync_state.json');
    } finally {
      warn.mockRestore();
    }
    expect(existsSync(`${left}.wal`)).toBe(true);
    expect(client.status().state).toBe('idle');
  }, 30_000);
});

describe('CHECKPOINT 때의 커서', () => {
  const saved = () => JSON.parse(readFileSync(getSyncStatePath(), 'utf8')).checkpoint;

  it('CHECKPOINT 를 시작할 때의 위치만 적는다 — 도는 동안 전진한 행은 합쳐졌는지 모른다', async () => {
    const dbPath = join(useNewHome(), 'g.lbug');
    writeFileSync(dbPath, 'main');
    writeFileSync(`${dbPath}.wal`, 'rows');
    const { client, finish } = clientWithFakeNative(dbPath);
    getSyncCursor().advance(50);
    const first = client.checkpoint();
    getSyncCursor().advance(70);
    finish();
    await first;
    expect(saved()).toEqual({ cursor: 50, file: mainFileStamp(dbPath) });

    const failing = client.checkpoint();
    finish(new Error('disk full'));
    await failing;
    expect(saved().cursor).toBe(50);
  });

  it('실제 그래프: 쓰기는 본 파일을 바꾸지 않는다 — 다음 CHECKPOINT 까지 적어 둔 값이 맞는다', async () => {
    const client = await getLadybugClient();
    getSyncCursor().advance(10);
    await client.checkpoint();
    await client.query(`UNWIND range(1, 300) AS i CREATE (:Session {id: 's' + string(i), project_name: 'p', started_at: i})`);
    expect(saved()).toEqual({ cursor: 10, file: mainFileStamp(getGraphDbPath()) });
    getSyncCursor().advance(20);
    await client.checkpoint();
    expect(saved()).toEqual({ cursor: 20, file: mainFileStamp(getGraphDbPath()) });
  }, 30_000);
});

describe('여는 도중 닫을 때([다시 시작] 을 겹쳐 누름)', () => {
  it('파일을 여는 동안 닫히면, 다 열고 닫은 뒤에야 다음 열기를 시작한다', async () => {
    useNewHome();
    const log: string[] = [];
    let opened!: () => void;
    class Database {
      init() { log.push('여는 중'); return new Promise<void>((resolve) => { opened = resolve; }); }
      closeSync() { log.push('닫음'); }
    }
    class Connection { async query() { return []; } }
    const client = new LadybugClient(async () => ({ Database, Connection }) as unknown as LadybugNativeModule);
    const opening = client.connect().catch((err) => err);
    while (log.length === 0) await Bun.sleep(1);
    client.close();
    const next = waitForPendingCloses().then(() => log.push('다음 열기'));
    await Bun.sleep(20);
    expect(log).toEqual(['여는 중']);
    opened();
    await next;
    expect(await opening).toBeInstanceOf(LadybugUnavailableError);
    expect(log).toEqual(['여는 중', '닫음', '다음 열기']);
  });

  /** 네이티브 Database 를 몇 번 만드는지 센다. */
  function countingNative() {
    const opened = { loads: 0, databases: 0 };
    class Database { constructor() { opened.databases++; } }
    class Connection { async query() { return []; } }
    return { opened, native: { Database, Connection } as unknown as LadybugNativeModule };
  }

  it('앞 연결이 닫히기를 기다리는 동안 닫히면 파일을 열지 않는다', async () => {
    useNewHome();
    resetCircuitBreaker();
    const { opened, native } = countingNative();
    const { client: previous, finish } = clientWithFakeNative();
    const checkpoint = previous.checkpoint();
    previous.close();
    const client = new LadybugClient(async () => { opened.loads++; return native; });
    const opening = client.connect();
    client.close();
    finish();
    await checkpoint;
    await expect(opening).rejects.toBeInstanceOf(LadybugUnavailableError);
    expect(opened).toEqual({ loads: 0, databases: 0 });
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
  });

  it('네이티브 모듈을 여는 동안 닫히면 파일을 열지 않는다', async () => {
    useNewHome();
    resetCircuitBreaker();
    const { opened, native } = countingNative();
    const client: LadybugClient = new LadybugClient(async () => { client.close(); return native; });
    await expect(client.connect()).rejects.toBeInstanceOf(LadybugUnavailableError);
    expect(opened.databases).toBe(0);
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
  });

  it('여는 끝의 CHECKPOINT 중에 닫으면 닫힌 연결 대신 LadybugUnavailableError 를 던진다', async () => {
    useNewHome();
    resetCircuitBreaker();
    const checkpoint = spyOn(LadybugClient.prototype, 'checkpoint').mockImplementation(async () => { closeLadybugClient(); return false; });
    try {
      await expect(getLadybugClient()).rejects.toBeInstanceOf(LadybugUnavailableError);
    } finally {
      checkpoint.mockRestore();
    }
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
  }, 30_000);

  it('앞 연결이 30초 안에 닫히지 않아 못 열었으면, 닫힌 뒤의 호출은 다시 시작 없이 연다', async () => {
    useNewHome();
    resetCircuitBreaker();
    const { client: previous, finish } = clientWithFakeNative();
    const checkpoint = previous.checkpoint();
    previous.close();
    const realSetTimeout = globalThis.setTimeout;
    const timer = spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms: number) =>
      realSetTimeout(run, ms === 30_000 ? 0 : ms)) as typeof setTimeout);
    try {
      await expect(getLadybugClient()).rejects.toThrow('still closing');
    } finally {
      timer.mockRestore();
    }
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
    finish();
    await checkpoint;
    expect((await getLadybugClient()).isReady()).toBe(true);
  }, 30_000);
});

describe('네이티브 파일 열기가 거부될 때', () => {
  it('꺼진 채로 굳지 않고 다음 호출이 다시 연다', async () => {
    useNewHome();
    resetCircuitBreaker();
    let denied = true;
    const client = new LadybugClient(async () => {
      if (denied) throw Object.assign(new Error('EPERM: operation not permitted, open'), { code: 'EPERM' });
      return loadNativeModule();
    });
    await expect(client.connect()).rejects.toBeInstanceOf(LadybugUnavailableError);
    expect(client.status().state).toBe('idle');
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
    denied = false;
    await client.connect();
    expect(client.isReady()).toBe(true);
    client.close();
  }, 30_000);
});

describe('닫기와 겹칠 때', () => {
  it('CHECKPOINT 가 끝난 뒤에 네이티브를 닫고, 그 전에는 다시 열지 않는다', async () => {
    const { client, log, finish } = clientWithFakeNative();
    const checkpoint = client.checkpoint();
    client.close();
    expect(log).toEqual(['CHECKPOINT']);
    await expect(client.query('RETURN 1')).rejects.toThrow(); // 새 호출은 바로 거절

    let openAllowed = false;
    const waiting = waitForPendingCloses().then(() => { openAllowed = true; });
    await Bun.sleep(5);
    expect(openAllowed).toBe(false);

    finish();
    expect(await checkpoint).toBe(true);
    await waiting;
    expect(log).toEqual(['CHECKPOINT', 'conn closed', 'db closed']);
  });

  it('시작한 조회·쓰기는 닫아도 끝까지 하고, 그 뒤에 네이티브를 닫는다', async () => {
    const { client, log } = clientWithFakeNative();
    const running = client.query('MATCH (s:Session {id: $id}) RETURN s', { id: 'a' }); // prepare → execute 두 단계
    client.close();
    expect(log).toEqual([]);
    expect((await running).rows).toEqual([]);
    await waitForPendingCloses();
    expect(log).toEqual(['conn closed', 'db closed']);
  });

  it('닫기가 끝나지 않으면 두 번 열지 않고 여는 쪽이 실패한다', async () => {
    const { client, finish } = clientWithFakeNative();
    const checkpoint = client.checkpoint();
    client.close();
    await expect(waitForPendingCloses(10)).rejects.toThrow('still closing');
    finish();
    await checkpoint;
  });

  it('실제 그래프: CHECKPOINT 를 시작하자마자 닫고 다시 열어도 기록이 그대로다', async () => {
    useNewHome();
    let expected = 0;
    for (let i = 0; i < 3; i++) {
      const c = await getLadybugClient();
      await c.query(`UNWIND range(1, 20000) AS i CREATE (:Session {id: 'r${i}-' + string(i), project_name: 'p', started_at: i})`);
      expected += 20_000;
      void c.checkpoint();
      closeLadybugClient();
      const again = await getLadybugClient();
      expect(Number((await again.query('MATCH (s:Session) RETURN count(s) AS n')).rows[0].n)).toBe(expected);
    }
  }, 30_000);
});

describe('여는 중에 또 열 때', () => {
  it('같은 열기를 기다린다 — 같은 파일에 Database 가 둘 붙지 않는다', async () => {
    useNewHome();
    const client = new LadybugClient();
    const first = client.connect();
    expect(client.connect()).toBe(first);
    await first;
    client.close();
  }, 30_000);
});

describe('조회와 겹칠 때', () => {
  it('CHECKPOINT 도중의 조회는 실패하지 않고 기다렸다 답한다', async () => {
    useNewHome();
    const c = await getLadybugClient();
    await c.query(`UNWIND range(1, 20000) AS i CREATE (:Session {id: 'q' + string(i), project_name: 'p', started_at: i})`);
    const checkpoint = c.checkpoint();
    const reads = await Promise.all([1, 2, 3].map(() => c.query('MATCH (s:Session) WHERE s.started_at > $n RETURN count(s) AS n', { n: 0 })));
    expect(reads.map((r) => Number(r.rows[0].n))).toEqual([20_000, 20_000, 20_000]);
    expect(await checkpoint).toBe(true);
  }, 30_000);
});
