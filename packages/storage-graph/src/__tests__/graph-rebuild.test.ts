/**
 * graph-rebuild.test.ts — 열 수 없게 굳은 그래프를 옮겨 두고 원본 DB 에서 다시 만든다.
 *
 * 왜: CHECKPOINT 도중 죽으면 드물게 본 파일에 끝나지 않은 행이 섞여 「Found duplicated primary key value」 로 영영 열리지 않는다.
 *   같은 상태를 만드는 법: 이미 본 파일에 합친 WAL 을 되돌려 놓는다 — 라이브러리가 같은 행을 또 넣다가 같은 오류로 멈춘다.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { closeDatabase, createRequest, createSession, getDatabase } from '@spyglass/storage';
import * as storage from '@spyglass/storage';
import { closeLadybugClient, getLadybugClient, getLadybugClientStatus, LadybugClient, waitForPendingCloses } from '../client';
import type { LadybugNativeModule } from '../ladybug-native-types';
import { getCircuitBreaker, resetCircuitBreaker } from '../runtime/circuit-breaker';
import { loadNativeModule } from '../runtime/native-module';
import { getGraphDbPath, getSyncStatePath } from '../runtime/paths';
import * as fileLock from '../runtime/file-lock';
import { beginMoveAside, removeOlderMovedGraphs } from '../runtime/rebuild-files';
import { getSyncCursor, resetSyncCursor } from '../sync/cursor';
import { getSyncWorkerStatus, rebuildProgress, resetSyncWorkerStateForTests, startGraphSyncWorker, stopGraphSyncWorker } from '../sync/worker';

const saved = process.env.SPYGLASS_HOME;
const homes: string[] = [];
let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
  const home = mkdtempSync(join(tmpdir(), 'graph-rebuild-'));
  homes.push(home);
  process.env.SPYGLASS_HOME = home;
  resetSyncCursor();
  resetCircuitBreaker();
  resetSyncWorkerStateForTests();
  warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  stopGraphSyncWorker();
  closeLadybugClient();
  await waitForPendingCloses();
  closeDatabase();
  resetSyncCursor();
  resetCircuitBreaker();
  warn.mockRestore();
  delete process.env.SPYGLASS_DISK_MIN_FREE_MB;
  if (saved === undefined) delete process.env.SPYGLASS_HOME; else process.env.SPYGLASS_HOME = saved;
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

const add = (client: LadybugClient, n: number) => client.query('MERGE (s:Session {id: $id}) SET s.started_at = $n', { id: `old${n}`, n });
const count = async (client: LadybugClient, label: string): Promise<number> => Number((await client.query(`MATCH (n:${label}) RETURN count(n) AS n`)).rows[0].n);
const graphDir = (): string => dirname(getGraphDbPath());
const movedDirs = (): string[] => readdirSync(graphDir()).filter((name) => name.startsWith('unreadable-')).sort();
const state = () => JSON.parse(readFileSync(getSyncStatePath(), 'utf8'));

/** 이미 합친 WAL 을 되돌려 놓아, 열 때마다 기본 키 중복으로 실패하는 그래프를 만든다. */
async function breakGraph(): Promise<void> {
  const dbPath = getGraphDbPath();
  const writer = new LadybugClient();
  await writer.connect();
  for (let i = 1; i <= 20; i++) await add(writer, i);
  getSyncCursor().advance(20);
  copyFileSync(`${dbPath}.wal`, `${dbPath}.kept`);
  await writer.checkpoint();
  writer.close();
  await waitForPendingCloses();
  renameSync(`${dbPath}.kept`, `${dbPath}.wal`);
  resetSyncCursor();
}

/** 옮기지 않았는지 — 본 파일과 WAL 이 제자리에 그대로 있다. */
function expectUntouched(before: Buffer): void {
  expect(movedDirs()).toEqual([]);
  expect(readFileSync(getGraphDbPath()).equals(before)).toBe(true);
}

describe('기본 키 중복으로 열리지 않을 때', () => {
  it('옮겨 두고 빈 그래프를 열며 위치가 0 이다 — 회로에도 실패로 남기지 않는다', async () => {
    await breakGraph();
    const main = readFileSync(getGraphDbPath());
    const client = await getLadybugClient();
    expect(await count(client, 'Session')).toBe(0);
    const [dir, ...rest] = movedDirs();
    expect(rest).toEqual([]);
    expect(dir).toMatch(/^unreadable-\d+$/);
    expect(readFileSync(join(graphDir(), dir!, 'spyglass.lbug')).equals(main)).toBe(true);
    expect(JSON.parse(readFileSync(join(graphDir(), dir!, 'sync_state.json'), 'utf8')).cursor).toBe(20);
    expect(existsSync(join(graphDir(), dir!, 'spyglass.lbug.wal'))).toBe(true);
    expect(state()).toMatchObject({ cursor: 0, checkpoint: null, rebuild: { movedTo: dir } });
    expect(getSyncWorkerStatus().rebuild).toEqual({ percent: 0, movedTo: dir! });
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
  }, 60_000);

  it('원본 DB 에서 다시 채운 행 수가 원본에서 센 값과 같고, 끝나면 표시를 지우고 더 오래된 폴더만 지운다', async () => {
    await breakGraph();
    mkdirSync(join(graphDir(), 'unreadable-1'));
    const db = getDatabase({ dbPath: join(homes[0]!, 'main.db') }).instance;
    for (let s = 0; s < 12; s++) {
      createSession(db, { id: `s${s}`, project_name: 'p', started_at: 1_778_904_000_000 + s });
      for (let r = 0; r < 60; r++) {
        createRequest(db, {
          id: `s${s}-r${r}`, session_id: `s${s}`, timestamp: 1_778_904_000_000 + r, type: 'tool_call', tool_name: 'Bash', tool_detail: 'ls',
          turn_id: `s${s}-T${r % 5}`, event_type: 'tool', tool_use_id: `tu-${s}-${r}`,
        });
      }
    }
    // 정리로 앞 번호가 지워진 DB — 진행률이 첫 번호부터 센다
    db.run('UPDATE kuzu_outbox SET id = id + 100000');
    const percents: number[] = [];
    startGraphSyncWorker();
    for (const until = Date.now() + 90_000; Date.now() < until;) {
      const { rebuild } = getSyncWorkerStatus();
      if (rebuild) percents.push(rebuild.percent);
      else if (percents.length > 0) break;
      await Bun.sleep(20);
    }
    const n = (sql: string): number => (db.query(sql).get() as { n: number }).n;
    const client = await getLadybugClient();
    expect(await count(client, 'Session')).toBe(n('SELECT COUNT(*) AS n FROM sessions'));
    expect(await count(client, 'Turn')).toBe(n('SELECT COUNT(DISTINCT turn_id) AS n FROM requests'));
    expect(await count(client, 'ToolCall')).toBe(n('SELECT COUNT(DISTINCT tool_use_id) AS n FROM requests'));
    expect(percents.every((p, i) => p <= 99 && p >= (percents[i - 1] ?? 0))).toBe(true);
    expect(percents.some((p) => p > 0)).toBe(true);
    expect(state().rebuild).toBeNull();
    expect(movedDirs()).toHaveLength(1);
    expect(movedDirs()).not.toContain('unreadable-1');
  }, 120_000);

  it('새로 만든 것도 같은 오류면 되풀이하지 않고 멈춘다', async () => {
    await breakGraph();
    (await getLadybugClient());
    closeLadybugClient();
    await waitForPendingCloses();
    rmSync(getGraphDbPath());
    await breakGraph();
    for (let i = 0; i < 2; i++) {
      await expect(getLadybugClient()).rejects.toThrow('duplicated primary key');
      closeLadybugClient(); // [다시 시작]
    }
    expect(movedDirs()).toHaveLength(1);
  }, 60_000);
});

describe('옮기지 않는다', () => {
  const failsWith = async (error: string): Promise<LadybugClient> => {
    const mod = await loadNativeModule();
    const native = (mod.default ?? mod) as unknown as { Database: new (...args: unknown[]) => object };
    return new LadybugClient(async () => ({ ...native, Database: class { async init() { throw new Error(error); } closeSync() {} } }) as unknown as LadybugNativeModule);
  };

  it('디스크가 그래프 크기의 두 배만큼 남지 않았을 때', async () => {
    await breakGraph();
    const before = readFileSync(getGraphDbPath());
    const size = [getGraphDbPath(), `${getGraphDbPath()}.wal`].reduce((sum, file) => sum + statSync(file).size, 0);
    // 열 수는 있지만 두 벌을 두기에는 1바이트 모자란다
    const free = spyOn(storage, 'getDiskFreeBytes').mockReturnValue(storage.getDiskMinFreeBytes() + size * 2 - 1);
    try {
      await expect(getLadybugClient()).rejects.toThrow('duplicated primary key');
      expect(getLadybugClientStatus().state).toBe('failed');
      expectUntouched(before);
    } finally {
      free.mockRestore();
    }
  }, 60_000);

  it.each([[true], [null]])('다른 프로세스가 쓰는지 물은 답이 %p 일 때', async (held) => {
    await breakGraph();
    const before = readFileSync(getGraphDbPath());
    const lock = spyOn(fileLock, 'isHeldByOtherProcess').mockReturnValueOnce(false).mockReturnValue(held);
    try {
      await expect(getLadybugClient()).rejects.toThrow('duplicated primary key');
    } finally {
      lock.mockRestore();
    }
    expectUntouched(before);
  }, 60_000);

  it.each([
    ['저장 형식 버전이 다를 때', 'Trying to read a database file with a different version. Database file version: 39, Current build storage version: 40'],
    ['디스크 입출력 오류일 때', 'IO exception: Cannot read from file'],
  ])('%s', async (_name, error) => {
    await breakGraph();
    const before = readFileSync(getGraphDbPath());
    const client = await failsWith(error);
    await expect(client.connect()).rejects.toThrow(error.slice(0, 30));
    client.close();
    expectUntouched(before);
  }, 60_000);

  it('엔진 모듈이 없을 때', async () => {
    await breakGraph();
    const before = readFileSync(getGraphDbPath());
    const client = new LadybugClient(async () => { throw new Error("Cannot find module '@ladybugdb/core'"); });
    await expect(client.connect()).rejects.toThrow('Cannot find module');
    client.close();
    expectUntouched(before);
  }, 60_000);
});

describe('옮기는 도중에 죽었을 때', () => {
  const NAMES = ['sync_state.json', 'spyglass.lbug.wal', 'spyglass.lbug'];

  it.each([[0], [1], [2], [3]])('파일 %p개를 옮긴 뒤 죽었으면 다음에 이어서 끝낸다', async (movedCount) => {
    await breakGraph();
    const original = new Map(NAMES.map((name) => [name, readFileSync(join(graphDir(), name))]));
    beginMoveAside(getGraphDbPath());
    const [moving] = movedDirs();
    for (const name of NAMES.slice(0, movedCount)) renameSync(join(graphDir(), name), join(graphDir(), moving!, name));
    const client = await getLadybugClient();
    expect(await count(client, 'Session')).toBe(0);
    expect(getSyncCursor().current).toBe(0);
    expect(movedDirs()).toEqual([moving!.replace('.moving', '')]);
    for (const [name, bytes] of original) expect(readFileSync(join(graphDir(), movedDirs()[0]!, name)).equals(bytes)).toBe(true);
  }, 60_000);

  it('위치를 0 으로 적은 뒤 이름을 확정하기 전에 죽었어도 옛 위치 기록을 덮지 않는다', async () => {
    await breakGraph();
    beginMoveAside(getGraphDbPath());
    const [moving] = movedDirs();
    for (const name of NAMES) renameSync(join(graphDir(), name), join(graphDir(), moving!, name));
    writeFileSync(getSyncStatePath(), JSON.stringify({ cursor: 0 }));
    resetSyncCursor();
    await getLadybugClient();
    expect(JSON.parse(readFileSync(join(graphDir(), movedDirs()[0]!, 'sync_state.json'), 'utf8')).cursor).toBe(20);
    expect(state()).toMatchObject({ cursor: 0, rebuild: { movedTo: movedDirs()[0] } });
  }, 60_000);

  it('위치를 적지 못하면 빈 그래프를 열지 않고, 적을 수 있게 되면 이어서 끝낸다', async () => {
    await breakGraph();
    const blocker = `${getSyncStatePath()}.tmp`;
    mkdirSync(blocker);
    await expect(getLadybugClient()).rejects.toThrow('sync_state.json');
    expect(existsSync(getGraphDbPath())).toBe(false);
    expect(movedDirs()[0]).toEndWith('.moving');
    rmSync(blocker, { recursive: true });
    await getLadybugClient();
    expect(movedDirs()).toHaveLength(1);
    expect(movedDirs()[0]).not.toEndWith('.moving');
  }, 60_000);
});

describe('진행률', () => {
  const at = (current: number, range: { from: number; target: number } | null) => rebuildProgress({ current, rebuild: { movedTo: 'x', range } })?.percent;
  it('남아 있는 첫 번호부터 세고, 다 채우기 전에는 99 를 넘지 않는다', () => {
    expect(at(0, null)).toBe(0);
    expect(at(0, { from: 1000, target: 2000 })).toBe(0);
    expect(at(1500, { from: 1000, target: 2000 })).toBe(50);
    expect(at(2000, { from: 1000, target: 2000 })).toBe(99);
    expect(rebuildProgress({ current: 5, rebuild: null })).toBeNull();
  });
});

it('옮겨 둔 폴더는 최근 하나만 남기고, 옮기는 중인 폴더는 지우지 않는다', () => {
  for (const name of ['unreadable-9', 'unreadable-10', 'unreadable-11.moving', 'other']) mkdirSync(join(graphDir(), name));
  removeOlderMovedGraphs(getGraphDbPath());
  expect(readdirSync(graphDir()).filter((n) => n !== 'KUZU_README.txt').sort()).toEqual(['other', 'unreadable-10', 'unreadable-11.moving']);
});
