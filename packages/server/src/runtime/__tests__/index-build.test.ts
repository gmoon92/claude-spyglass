/**
 * 첫 화면의 색인을 서버가 도는 동안 만들기(index-build.ts) — 끝까지 만들고, 멈춘 데서 잇고, 미룰 때는 아무것도 바꾸지 않는가.
 */
import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequest, createSession, FIRST_SCREEN_INDEXES, getFirstScreenIndexState, hasIndex, setMetadata, SpyglassDatabase } from '@spyglass/storage';
import { buildIndexes, pauseUnless, startIndexBuild, type IndexBuildIo } from '../index-build';

const T0 = Date.UTC(2026, 5, 10, 12);
const ALL = FIRST_SCREEN_INDEXES.map((index) => index.name);
let dir: string;
let database: SpyglassDatabase;
let stop: (() => void) | null = null;

const db = () => database.instance;
const made = () => ALL.filter((name) => hasIndex(db(), name));
const until = async (ok: () => boolean) => { while (!ok()) await Bun.sleep(10); };
const add = (id: string) => createRequest(db(), { id, session_id: 's', timestamp: T0, type: 'prompt', prompt_origin: 'human' });
const io = (over: Partial<IndexBuildIo> = {}): IndexBuildIo => ({ freeBytes: () => null, read: () => 0, pause: async () => true, ...over });
const build = (how: IndexBuildIo, version = '1.0.0') => buildIndexes(db(), version, how);
const state = () => getFirstScreenIndexState(db());
const coldOnly = (table: string, seen: string[] = []) => io({ read: (_, index) => { seen.push(index.table); return index.table === table ? 12_000 : 0; } });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-index-build-'));
  database = new SpyglassDatabase({ dbPath: join(dir, 'test.db') });
  createSession(db(), { id: 's', project_name: 'p', started_at: T0 });
});
afterEach(() => {
  stop?.();
  stop = null;
  setSystemTime();
  database.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('Worker', () => {
  it('켠 뒤에 모두 만들고, 그동안 저장한 기록이 모두 남는다', async () => {
    expect(made()).toEqual([]);
    stop = startIndexBuild(db(), '1.0.0', 0);
    let n = 0;
    await until(() => { add(`r${n++}`); return made().length === ALL.length; });
    expect(db().query('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n });
  });

  it('만들다 멈추면 거기서 그치고, 다음에 켤 때 남은 것을 만든다', async () => {
    stop = startIndexBuild(db(), '1.0.0', 0);
    await until(() => made().length > 0);
    stop();
    await Bun.sleep(500);
    const first = made();
    expect(first.length).toBeLessThan(ALL.length);
    await Bun.sleep(500);
    expect(made()).toEqual(first);

    stop = startIndexBuild(db(), '1.0.0', 0);
    await until(() => made().length === ALL.length);
  });

  it('만들지 못해도 서버는 기록을 받고, 까닭을 한 줄 남긴다', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      db().run('CREATE TABLE idx_requests_prompts (a)'); // 이름이 겹쳐 색인 하나를 만들 수 없다
      stop = startIndexBuild(db(), '1.0.0', 0);
      await until(() => warn.mock.calls.length > 0);
      add('after');
      expect(db().query('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n: 1 });
      expect(warn.mock.calls).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('잠금에 걸렸을 때', () => {
  let other: Database;
  beforeEach(() => {
    other = new Database(join(dir, 'test.db'));
    db().run('PRAGMA busy_timeout = 0');
    other.run('BEGIN IMMEDIATE');
  });
  afterEach(() => other.close());

  it('쉬었다가 같은 켜기에서 이어 만든다', async () => {
    const rests: number[] = [];
    const pause = async (ms: number) => {
      rests.push(ms);
      if (rests.length === 3) other.run('ROLLBACK');
      return true;
    };
    expect(await build(io({ pause }))).toBeNull();
    expect(made()).toEqual(ALL);
    expect(rests[0]).toBeGreaterThan(rests.at(-1)!); // 막혔을 때 더 오래 쉰다
  });

  it('끝내 풀리지 않으면 그치고, 그날 다시 켜면 또 해 본다', async () => {
    let rests = 0;
    expect(await build(io({ pause: async () => ++rests < 1_000 }))).toContain('busy');
    expect(rests).toBeLessThan(100);
    other.run('ROLLBACK');
    expect(await build(io())).toBeNull();
    expect(made()).toEqual(ALL);
  });

  it('쉬는 동안 닫으라는 말이 오면 바로 그친다', async () => {
    let closing = false;
    const rest = pauseUnless(() => closing)(60_000);
    closing = true;
    expect(await rest).toBe(false);
  });
});

describe('미루기', () => {
  it('디스크 자리가 모자라면 하나도 만들지 않고, 자리가 생기면 만든다', async () => {
    expect(await build(io({ freeBytes: () => 0 }))).toContain('disk space');
    expect(made()).toEqual([]);
    expect(await build(io({ freeBytes: () => 1e12 }))).toBeNull();
    expect(made()).toEqual(ALL);
  });

  it('읽을수록 빨라지면 다 올라올 때까지 읽고 만든다. 빨라지지 않으면 메모리에 안 남는 것이라 만들지 않는다', async () => {
    const reading = (times: number[]) => { let n = 0; return io({ read: () => times[Math.min(n++, times.length - 1)]! }); };
    expect(await build(reading([12_000, 5_000, 3_000, 10]))).toBeNull();
    expect(made()).toEqual(ALL);
    for (const name of ALL) db().run(`DROP INDEX ${name}`);
    expect(await build(reading([12_000, 11_000]))).toContain('memory');
    expect(made()).toEqual([]);
  });

  it('메모리가 잠깐 빠듯했으면 쉬었다가 같은 켜기에서 이어 만들고, 그날을 미루지 않는다', async () => {
    let tight = false;
    let rests = 0;
    const pause = async () => {
      tight = ++rests === 3; // 셋을 만든 뒤 빠듯해졌다가, 한 번 쉬면 풀린다
      return true;
    };
    expect(await build(io({ read: () => (tight ? 12_000 : 0), pause }))).toBeNull();
    expect(made()).toEqual(ALL);
    expect(rests).toBe(ALL.length + 1);
    db().run(`DROP INDEX ${ALL[0]}`);
    expect(await build(io())).toBeNull();
    expect(made()).toEqual(ALL);
  });

  it('메모리에 안 남아 미뤘으면 그날은 다시 켜도 표를 읽지 않고, 다음 날 다시 해 본다', async () => {
    let reads = 0;
    const slow = io({ read: () => { reads++; return 12_000; } });
    setSystemTime(T0);
    const rests: number[] = [];
    const why = await build({ ...slow, pause: async (ms) => { rests.push(ms); return true; } });
    expect(why).toContain('12000'); // 얼마나 걸렸는지 로그에 남는다
    expect(rests).toHaveLength(6); // 표마다 세 번 해 본다
    const tried = reads;
    expect(await build(slow)).toContain('earlier today');
    expect(reads).toBe(tried);
    setSystemTime(T0 + 86_400_000);
    expect(await build(io())).toBeNull();
    expect(made()).toEqual(ALL);
  });

  it.each([...new Set(FIRST_SCREEN_INDEXES.map((index) => index.table))])('%s 만 메모리에 안 남으면 그 표만 건너뛰고 다른 표의 색인은 모두 만든다', async (table) => {
    const others = FIRST_SCREEN_INDEXES.filter((index) => index.table !== table).map((index) => index.name);
    expect(await build(coldOnly(table))).toContain(table);
    expect(made()).toEqual(others);
    expect(state()).toEqual({ made: others.length, of: ALL.length, left: 'memory' });
  });

  it('건너뛴 표는 그날 다시 읽지 않고, 새 판이면 그날에도 다시 해 본다', async () => {
    const seen: string[] = [];
    await build(coldOnly('proxy_requests'));
    expect(await build(coldOnly('proxy_requests', seen))).toContain('earlier today');
    expect(seen).toEqual([]);
    expect(state().left).toBe('memory');
    expect(await build(io(), '1.0.1')).toBeNull();
    expect(state()).toEqual({ made: ALL.length, of: ALL.length, left: null });
  });

  it('5.8.1 이 그날 통째로 미뤘어도 새 판은 다시 해 본다', async () => {
    setMetadata(db(), 'first_screen_indexes_put_off', new Date().toDateString());
    expect(await build(io())).toBeNull();
    expect(made()).toEqual(ALL);
  });

  it('까닭은 자리, 잠금, 오류마다 다르고, 만들다 멈춘 것은 까닭이 없다', async () => {
    await build(io({ freeBytes: () => 0 }));
    expect(state()).toEqual({ made: 0, of: ALL.length, left: 'disk' });
    db().run('CREATE TABLE idx_requests_prompts (a)');
    await expect(build(io())).rejects.toThrow();
    expect(state().left).toBe('error');
    db().run('DROP TABLE idx_requests_prompts');
    expect(await build(io())).toBeNull();
    for (const name of ALL) db().run(`DROP INDEX ${name}`);
    await build(io({ pause: async () => false }));
    expect(state()).toEqual({ made: 1, of: ALL.length, left: null });
  });
});
