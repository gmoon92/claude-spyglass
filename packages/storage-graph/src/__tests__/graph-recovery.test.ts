/**
 * graph-recovery.test.ts — 그래프 파일이 어중간하게 남았을 때 기록을 잃지 않고 다시 연다.
 *
 * 왜: CHECKPOINT 도중 죽거나 WAL 이 잘리면 라이브러리는 열지 못하거나, 오류 없이 일부 행이 빠진 채 연다.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { closeLadybugClient, getLadybugClientStatus, LadybugClient, LadybugUnavailableError, waitForPendingCloses } from '../client';
import type { LadybugNativeModule } from '../ladybug-native-types';
import { mainFileStamp } from '../runtime/checkpoint-files';
import { getCircuitBreaker, resetCircuitBreaker } from '../runtime/circuit-breaker';
import { loadNativeModule } from '../runtime/native-module';
import { getGraphDbPath, getSyncStatePath } from '../runtime/paths';
import { getSyncCursor, resetSyncCursor } from '../sync/cursor';

const saved = process.env.SPYGLASS_HOME;
const homes: string[] = [];
let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
  useNewHome();
  resetCircuitBreaker();
  warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  closeLadybugClient();
  await waitForPendingCloses();
  resetSyncCursor();
  resetCircuitBreaker();
  warn.mockRestore();
  if (saved === undefined) delete process.env.SPYGLASS_HOME; else process.env.SPYGLASS_HOME = saved;
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function useNewHome(): void {
  const home = mkdtempSync(join(tmpdir(), 'graph-recovery-'));
  homes.push(home);
  process.env.SPYGLASS_HOME = home;
  resetSyncCursor();
}

type Native = { Database: new (...args: unknown[]) => { init(): Promise<void> }; Connection: new (...args: unknown[]) => { query(cypher: string): Promise<unknown> } };
async function realNative(): Promise<Native> {
  const native = await loadNativeModule();
  return (native.default ?? native) as unknown as Native;
}
/** 파일을 여는 순간(beforeInit)과 쿼리(onQuery)에 끼어드는 클라이언트 */
async function clientWith(beforeInit: (strict: boolean) => void, onQuery: (cypher: string) => void = () => {}): Promise<LadybugClient> {
  const mod = await realNative();
  let first = true; // 연결을 만들 때 init 이 다시 불린다
  return new LadybugClient(async () => ({
    ...mod,
    Connection: class extends mod.Connection { query(cypher: string) { onQuery(cypher); return super.query(cypher); } },
    Database: class extends mod.Database {
      private readonly strict: boolean;
      constructor(...args: unknown[]) { super(...args); this.strict = args[7] as boolean; first = true; }
      async init() { if (first) { first = false; beforeInit(this.strict); } await super.init(); }
    },
  }) as unknown as LadybugNativeModule);
}

const state = () => JSON.parse(readFileSync(getSyncStatePath(), 'utf8'));
const writeState = (value: Record<string, unknown>): void => { writeFileSync(getSyncStatePath(), JSON.stringify(value)); resetSyncCursor(); };
const add = (client: LadybugClient, n: number) => client.query('MERGE (s:Session {id: $id}) SET s.started_at = $n', { id: `s${n}`, n });
const count = async (client: LadybugClient): Promise<number> => Number((await client.query('MATCH (s:Session) RETURN count(s) AS n')).rows[0].n);
const files = (dbPath: string): string[] => readdirSync(dirname(dbPath)).filter((f) => f.startsWith(basename(dbPath))).sort();

/** 1~20 은 본 파일에, 21~40 은 WAL 에만 있다. 열린 채 복사해 강제 종료된 폴더를 만든다. @returns 행 하나를 쓸 때마다의 WAL 크기 */
async function leaveCrashedGraph(): Promise<{ dbPath: string; walSizes: number[] }> {
  const writer = new LadybugClient();
  await writer.connect();
  for (let i = 1; i <= 20; i++) await add(writer, i);
  getSyncCursor().advance(20);
  await writer.checkpoint();
  const from = getGraphDbPath();
  const walSizes: number[] = [];
  for (let i = 21; i <= 40; i++) {
    await add(writer, i);
    walSizes.push(statSync(`${from}.wal`).size);
  }
  getSyncCursor().advance(40);
  const dir = dirname(from);
  useNewHome();
  const dbPath = getGraphDbPath();
  Bun.spawnSync(['cp', '-Rp', `${dir}/.`, dirname(dbPath)]); // -p: 수정 시각까지 그대로
  writer.close();
  await waitForPendingCloses();
  resetSyncCursor();
  return { dbPath, walSizes };
}

describe('WAL 이 기록 하나의 끝에서 딱 잘렸을 때', () => {
  it('오류 없이 열리지만 커서를 마지막 CHECKPOINT 로 되돌린다', async () => {
    const { dbPath, walSizes } = await leaveCrashedGraph();
    truncateSync(`${dbPath}.wal`, walSizes[9]);
    const client = new LadybugClient();
    await client.connect();
    expect(await count(client)).toBe(30);
    expect(getSyncCursor().current).toBe(20);
    expect(getLadybugClientStatus().walRecovery?.resyncFrom).toBe(20);
    client.close();
  }, 60_000);

  it('통째로 비었어도 되돌린다', async () => {
    const { dbPath } = await leaveCrashedGraph();
    truncateSync(`${dbPath}.wal`, 0);
    const client = new LadybugClient();
    await client.connect();
    expect(getSyncCursor().current).toBe(20);
    client.close();
  }, 60_000);

  it.each([
    ['강제 종료뿐이면', () => {}],
    ['CHECKPOINT 가 이름을 바꿔 놓은 것이면', (dbPath: string) => renameSync(`${dbPath}.wal`, `${dbPath}.wal.checkpoint`)],
  ])('%s 되돌리지 않는다', async (_name, change) => {
    const { dbPath } = await leaveCrashedGraph();
    change(dbPath);
    const client = new LadybugClient();
    await client.connect();
    expect(await count(client)).toBe(40);
    expect(getSyncCursor().current).toBe(40);
    client.close();
  }, 60_000);

  it('다른 버전이 열어 합쳤으면(본 파일이 바뀌고 WAL 이 없다) 되돌리지 않는다', async () => {
    const { dbPath } = await leaveCrashedGraph();
    const mod = await realNative();
    const db = new mod.Database(dbPath) as unknown as { init(): Promise<void>; closeSync(): void };
    await db.init();
    db.closeSync();
    expect(existsSync(`${dbPath}.wal`) && statSync(`${dbPath}.wal`).size > 0).toBe(false);
    const client = new LadybugClient();
    await client.connect();
    expect(await count(client)).toBe(40);
    expect(getSyncCursor().current).toBe(40);
    client.close();
  }, 60_000);
});

describe('WAL 이 깨졌을 때 나는 여러 오류', () => {
  const assertion = (file: string) => `Assertion failed in file "/Users/runner/work/ladybug/ladybug/src/${file}" on line 76: UNREACHABLE_CODE`;

  it.each([
    ['기록 종류', assertion('storage/wal/wal_record.cpp')],
    ['값', assertion('common/types/value/value.cpp')],
    ['형', assertion('common/types/types.cpp')],
    ['형 없는 벡터', 'Runtime exception: Trying to a create a vector with ANY type. This should not happen.'],
  ])('%s 을 읽다 실패해도 읽을 수 있는 데까지 열고 커서를 되돌린다', async (_name, message) => {
    await leaveCrashedGraph();
    const client = await clientWith((strict) => { if (strict) throw new Error(message); });
    await client.connect();
    expect(getSyncCursor().current).toBe(20);
    client.close();
  }, 60_000);

  it('WAL 과 상관없는 자리의 오류면 실패로 두고 커서도 그대로 둔다', async () => {
    await leaveCrashedGraph();
    const client = await clientWith((strict) => { if (strict) throw new Error(assertion('storage/table/node_table.cpp')); });
    await expect(client.connect()).rejects.toBeInstanceOf(LadybugUnavailableError);
    expect(client.status().state).toBe('failed');
    expect(getSyncCursor().current).toBe(40);
  }, 60_000);
});

describe('합칠 기록 없이 부른 CHECKPOINT 가 끊겼을 때', () => {
  /** .wal 과 .shadow 만 남은 폴더. 내용은 흉내다. */
  async function leaveInterrupted(): Promise<string> {
    const { dbPath } = await leaveCrashedGraph();
    const mod = await realNative();
    const db = new mod.Database(dbPath) as unknown as { init(): Promise<void>; closeSync(): void };
    await db.init();
    db.closeSync();
    writeFileSync(`${dbPath}.wal`, 'checkpoint record');
    writeFileSync(`${dbPath}.shadow`, 'pages');
    return dbPath;
  }
  /** 라이브러리 흉내 — .wal.checkpoint 가 없으면 .shadow 를 먼저 지우고 나서 찾는다. 있으면 .shadow 를 적용하고 둘 다 지운다. */
  const libraryLike = (dbPath: string, onResume: () => void = () => {}) => () => {
    if (!existsSync(`${dbPath}.wal.checkpoint`)) {
      rmSync(`${dbPath}.shadow`, { force: true });
      if (existsSync(`${dbPath}.wal`)) throw new Error(`IO exception: Cannot open file ${dbPath}.shadow: No such file or directory`);
      return;
    }
    expect(readFileSync(`${dbPath}.wal.checkpoint`, 'utf8')).toBe('checkpoint record');
    expect(readFileSync(`${dbPath}.shadow`, 'utf8')).toBe('pages');
    onResume();
    for (const ext of ['.shadow', '.wal.checkpoint']) rmSync(dbPath + ext);
  };

  it('라이브러리가 이어서 끝내게 하고, 열리면 사본을 지운다', async () => {
    const dbPath = await leaveInterrupted();
    const main = readFileSync(dbPath);
    const client = await clientWith(libraryLike(dbPath, () => {
      expect(readFileSync(`${dbPath}.before-resume`).equals(main)).toBe(true);
      expect(readFileSync(`${dbPath}.wal.before-resume`, 'utf8')).toBe('checkpoint record');
      expect(readFileSync(`${dbPath}.shadow.before-resume`, 'utf8')).toBe('pages');
    }));
    await client.connect();
    expect(await count(client)).toBe(40);
    expect(files(dbPath).filter((f) => f.endsWith('.before-resume'))).toEqual([]);
    client.close();
  }, 60_000);

  it('새로 만든 것까지 열리지 않으면 사본을 옮겨 둔 폴더에 남기고, 상태에 까닭과 기록이 남아 있다는 것을 적는다', async () => {
    const dbPath = await leaveInterrupted();
    const client = await clientWith(() => { throw new Error('Runtime exception: Found duplicated primary key value s1, which violates the uniqueness constraint.'); });
    await expect(client.connect()).rejects.toBeInstanceOf(LadybugUnavailableError);
    expect(client.status()).toMatchObject({ state: 'failed', error: expect.stringMatching(/interrupted.*records are safe.*kept in .*duplicated primary key/) });
    const [moved] = readdirSync(dirname(dbPath)).filter((f) => f.startsWith('unreadable-'));
    expect(readdirSync(join(dirname(dbPath), moved!)).filter((f) => f.endsWith('.before-resume'))).toHaveLength(3);
  }, 60_000);

  it('사본을 만들지 못하면 아무것도 바꾸지 않고, 만들 수 있게 되면 연다', async () => {
    const dbPath = await leaveInterrupted();
    mkdirSync(`${dbPath}.shadow.before-resume`);
    const client = await clientWith(libraryLike(dbPath));
    await expect(client.connect()).rejects.toThrow('could not back up');
    expect(client.status().state).toBe('idle');
    expect(existsSync(`${dbPath}.wal`)).toBe(true);
    expect(existsSync(`${dbPath}.shadow`)).toBe(true);
    rmSync(`${dbPath}.shadow.before-resume`, { recursive: true });
    await client.connect();
    expect(await count(client)).toBe(40);
    client.close();
  }, 60_000);

  it.each([
    ['.wal.checkpoint 도 있으면', (p: string) => writeFileSync(`${p}.wal.checkpoint`, 'checkpoint record')],
    ['.shadow 가 비었으면', (p: string) => writeFileSync(`${p}.shadow`, '')],
    ['.wal 이 비었으면', (p: string) => writeFileSync(`${p}.wal`, '')],
    ['본 파일이 없으면', (p: string) => rmSync(p)],
  ])('%s 손대지 않는다', async (_name, change) => {
    const dbPath = await leaveInterrupted();
    change(dbPath);
    const before = files(dbPath);
    let atOpen: string[] = [];
    const client = await clientWith(() => { atOpen = files(dbPath); throw new Error('stop here'); });
    await client.connect().catch(() => {});
    expect(atOpen).toEqual(before);
  }, 60_000);
});

describe('CHECKPOINT 도중 죽어 본 파일이 달라졌을 때', () => {
  const cutWal = (dbPath: string): void => truncateSync(`${dbPath}.wal`, statSync(`${dbPath}.wal`).size - 7);
  /** 본 파일의 수정 시각만 바꾼다 — 합치는 도중에 달라진 것처럼. */
  const touch = (dbPath: string): void => { Bun.spawnSync(['touch', dbPath]); };

  it('합치기를 시작했다는 표시가 있으면 처음이 아니라 마지막 CHECKPOINT 부터 다시 넣는다', async () => {
    const { dbPath } = await leaveCrashedGraph();
    writeState({ ...state(), merging: statSync(dbPath).ino });
    touch(dbPath);
    expect(state().checkpoint.file).not.toBe(mainFileStamp(dbPath));
    cutWal(dbPath);
    const client = new LadybugClient();
    await client.connect();
    expect(getSyncCursor().current).toBe(20);
    client.close();
  }, 60_000);

  it('표시한 뒤 본 파일을 다른 파일로 바꿔 놓았으면 처음부터 넣는다', async () => {
    const { dbPath } = await leaveCrashedGraph();
    writeState({ ...state(), merging: statSync(dbPath).ino });
    copyFileSync(dbPath, `${dbPath}.other`);
    renameSync(`${dbPath}.other`, dbPath);
    touch(dbPath);
    cutWal(dbPath);
    const client = new LadybugClient();
    await client.connect();
    expect(getSyncCursor().current).toBe(0);
    client.close();
  }, 60_000);

  it('CHECKPOINT 를 부르기 전에 표시하고, 끝나면 지운다', async () => {
    let atCheckpoint: unknown = 'not called';
    const client = await clientWith(() => {}, (cypher) => { if (cypher === 'CHECKPOINT') atCheckpoint = state().merging; });
    await client.connect();
    await add(client, 1);
    getSyncCursor().advance(1);
    await client.checkpoint(); // 여기서 처음으로 checkpoint 가 적힌다
    await add(client, 2);
    getSyncCursor().advance(2);
    await client.checkpoint();
    expect(atCheckpoint).toBe(statSync(getGraphDbPath()).ino);
    expect(state().merging).toBeNull();

    await add(client, 3); // 닫을 때는 라이브러리가 합친다
    client.close();
    expect(state().merging).toBe(statSync(getGraphDbPath()).ino);
  }, 60_000);

  it('적어 둔 CHECKPOINT 가 지금 본 파일의 것이 아니면 표시하지 않는다', async () => {
    const client = new LadybugClient();
    await client.connect();
    await add(client, 1);
    writeState({ cursor: 900, checkpoint: { cursor: 400, file: '1-1' } });
    client.close();
    expect(state().merging ?? null).toBeNull();
  }, 60_000);
});

describe('되살린 기록을 합치지 못했을 때', () => {
  // 합치지 못한 채 쓰면 새 WAL 의 행 위치가 본 파일과 어긋나 다음에 열 때 프로세스가 죽는다
  it('열지 않고, 다음에 열 때 커서를 되돌려 다시 넣는다', async () => {
    const { dbPath } = await leaveCrashedGraph();
    renameSync(`${dbPath}.wal`, `${dbPath}.wal.checkpoint`);
    let fail = true;
    const client = await clientWith(() => {}, (cypher) => { if (cypher === 'CHECKPOINT' && fail) throw new Error('Cannot write to file'); });
    await expect(client.connect()).rejects.toThrow('could not be saved');
    expect(client.status().state).toBe('idle');
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
    fail = false;
    await client.connect();
    expect(getSyncCursor().current).toBe(20);
    client.close();
  }, 60_000);
});

describe('다른 프로세스가 그래프를 열고 있을 때', () => {
  it('파일도 커서도 건드리지 않고, 그 프로세스가 끝나면 그 사이 적힌 커서로 다시 시작 없이 연다', async () => {
    const { dbPath } = await leaveCrashedGraph();
    const script = `const m = require(${JSON.stringify(import.meta.require.resolve('@ladybugdb/core'))}); const d = new m.Database(${JSON.stringify(dbPath)}); await d.init(); console.log('ready'); await Bun.sleep(60000);`;
    const holder = Bun.spawn(['bun', '-e', script], { stdout: 'pipe', stderr: 'pipe' });
    const client = new LadybugClient();
    try {
      await holder.stdout.getReader().read();
      // 합치는 중인 프로세스의 폴더 — 끊긴 CHECKPOINT 와 같은 모양이고 WAL 도 줄어 있다
      const wal = readFileSync(`${dbPath}.wal`);
      writeFileSync(`${dbPath}.wal`, 'checkpoint record');
      writeFileSync(`${dbPath}.shadow`, 'pages');
      const before = files(dbPath);
      const stateBefore = readFileSync(getSyncStatePath(), 'utf8');
      expect(getSyncCursor().current).toBe(40);
      await expect(client.connect()).rejects.toThrow('another process is using the graph');
      expect(client.status().state).toBe('idle');
      expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
      expect(files(dbPath)).toEqual(before);
      expect(readFileSync(getSyncStatePath(), 'utf8')).toBe(stateBefore);
      rmSync(`${dbPath}.shadow`);
      writeFileSync(`${dbPath}.wal`, wal);
      writeFileSync(getSyncStatePath(), JSON.stringify({ ...JSON.parse(stateBefore), cursor: 39 }));
    } finally {
      holder.kill(9);
      await holder.exited;
    }
    await client.connect();
    expect(await count(client)).toBe(40);
    expect(getSyncCursor().current).toBe(39);
    client.close();
  }, 60_000);
});
