/**
 * 첫 화면의 색인을 서버가 도는 동안 만들기(index-build.ts) — 끝까지 만들고, 멈춘 데서 잇고, 미룰 때는 아무것도 바꾸지 않는가.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequest, createSession, FIRST_SCREEN_INDEXES, hasIndex, SpyglassDatabase } from '@spyglass/storage';
import { buildIndexes, startIndexBuild, type IndexBuildIo } from '../index-build';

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

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-index-build-'));
  database = new SpyglassDatabase({ dbPath: join(dir, 'test.db') });
  createSession(db(), { id: 's', project_name: 'p', started_at: T0 });
});
afterEach(() => {
  stop?.();
  stop = null;
  database.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('Worker', () => {
  it('켠 뒤에 모두 만들고, 그동안 저장한 기록이 모두 남는다', async () => {
    expect(made()).toEqual([]);
    stop = startIndexBuild(db(), 0);
    let n = 0;
    await until(() => { add(`r${n++}`); return made().length === ALL.length; });
    expect(db().query('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n });
  });

  it('만들다 멈추면 거기서 그치고, 다음에 켤 때 남은 것을 만든다', async () => {
    stop = startIndexBuild(db(), 0);
    await until(() => made().length > 0);
    stop();
    await Bun.sleep(500);
    const first = made();
    expect(first.length).toBeLessThan(ALL.length);
    await Bun.sleep(500);
    expect(made()).toEqual(first);

    stop = startIndexBuild(db(), 0);
    await until(() => made().length === ALL.length);
  });

  it('만들지 못해도 서버는 기록을 받고, 까닭을 한 줄 남긴다', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      db().run('CREATE TABLE idx_requests_prompts (a)'); // 이름이 겹쳐 색인 하나를 만들 수 없다
      stop = startIndexBuild(db(), 0);
      await until(() => warn.mock.calls.length > 0);
      add('after');
      expect(db().query('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n: 1 });
      expect(warn.mock.calls).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('미루기', () => {
  it('디스크 자리가 모자라면 하나도 만들지 않고, 자리가 생기면 만든다', async () => {
    expect(await buildIndexes(db(), io({ freeBytes: () => 0 }))).toContain('disk space');
    expect(made()).toEqual([]);
    expect(await buildIndexes(db(), io({ freeBytes: () => 1e12 }))).toBeNull();
    expect(made()).toEqual(ALL);
  });

  it('읽을수록 빨라지면 다 올라올 때까지 읽고 만든다. 빨라지지 않으면 메모리에 안 남는 것이라 만들지 않는다', async () => {
    const reading = (times: number[]) => { let n = 0; return io({ read: () => times[Math.min(n++, times.length - 1)]! }); };
    expect(await buildIndexes(db(), reading([12_000, 11_000]))).toContain('memory');
    expect(made()).toEqual([]);
    expect(await buildIndexes(db(), reading([12_000, 5_000, 3_000, 10]))).toBeNull();
    expect(made()).toEqual(ALL);
  });
});
