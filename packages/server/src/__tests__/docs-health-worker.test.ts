/**
 * 문서 건강 Worker 실행기 — 실제 Bun Worker 가 파일 DB 를 읽기 전용으로 열어 계산하고 결과를 넘기는지.
 * (가짜 실행기 상태 전이는 docs-health-runner.test.ts. 이 파일은 Worker 배선 자체를 본다.)
 */
import type { Database } from 'bun:sqlite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout, setSystemTime, spyOn } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { snapshotTurnHits, TURN_SNAPSHOT_TO_KEY } from '../docs-health/turn-snapshot';
import { clearDocsHealthCache, getDocsHealthState, setDocsHealthRunner } from '../hit-rate/service';
import { createWorkerRunner, type WorkerRunner } from '../docs-health/worker-runner';

// Worker 마다 모듈 125개를 새로 불러온다 — 기계가 바쁘면 기본 5초로는 모자란다.
setDefaultTimeout(30_000);

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-dh-worker-')));
const ROOT = join(TMP, 'hub');
const DB_PATH = join(TMP, 'test.db');
const NOW = Date.now();
let db: SpyglassDatabase;
let runner: WorkerRunner;

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n');
  db = new SpyglassDatabase({ dbPath: DB_PATH, autoInit: true });
  db.instance.query('INSERT INTO meta_documents (type, name, source, source_root) VALUES (?, ?, ?, ?)').run('skill', 'commit', 'projectSettings', ROOT);
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });
  createRequest(db.instance, { id: 'p1', session_id: 's1', turn_id: 'T1', timestamp: NOW - 60_000, type: 'prompt',
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, payload: JSON.stringify({ prompt: '커밋', cwd: ROOT }) } as never);
  createRequest(db.instance, { id: 'b1', session_id: 's1', turn_id: 'T1', timestamp: NOW - 59_000, type: 'tool_call', tool_name: 'Bash',
    event_type: 'tool', tool_detail: 'git commit -m a', tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
    payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command: 'git commit -m a' } }) } as never);
  clearDocsHealthCache();
  runner = createWorkerRunner(DB_PATH);
  setDocsHealthRunner(runner);
});
afterAll(() => {
  setDocsHealthRunner(null);
  runner.stop();
  clearDocsHealthCache();
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

const get = async () => {
  const res = await apiRouter(new Request('http://127.0.0.1:45277/api/docs-health'), db.instance);
  return { status: res!.status, body: await res!.json() as any };
};

describe('Worker 실행기', () => {
  it('첫 요청은 202, Worker 계산이 끝나면 200 ready 와 규칙 결과', async () => {
    const first = await get();
    expect(first.status).toBe(202);
    let r = first;
    for (let i = 0; i < 500 && r.status === 202; i++) {
      await new Promise((ok) => setTimeout(ok, 50));
      r = await get();
    }
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ready');
    const commit = r.body.data.rule_hits.find((h: any) => h.doc === 'commit');
    expect(commit.manual_turns).toBe(1);
  });

  it('턴 단위 히트 요약 행(5.1 E4)도 Worker 에서 판정한다', async () => {
    const rows = await runner.computeTurnHits({ from: NOW - 86_400_000, to: NOW }, NOW);
    expect(rows).toEqual([expect.objectContaining({ session_id: 's1', turn_id: 'T1', doc: 'commit', verdict: 'manual', excerpt: 'git commit -m a' })]);
  });
});

describe('Worker 가 죽었을 때 — 메인 스레드에서 대신 계산하지 않고 다시 띄운다', () => {
  const RealWorker = globalThis.Worker;
  const range = { from: NOW - 86_400_000, to: NOW };
  let warn: ReturnType<typeof spyOn>;
  let own: WorkerRunner;
  /** 메인 스레드가 원본 기록을 읽으려 한 SQL — 대신 계산했다는 증거. */
  let mainReads: string[];
  let watched: Database;

  const script = (name: string, body: string): string => {
    const file = join(TMP, `${name}.ts`);
    writeFileSync(file, body);
    return file;
  };
  const DIES_ON_LOAD = script('dies-on-load', "throw new Error('cannot load');");
  const DIES_WORKING = script('dies-working', "self.onmessage = () => { setTimeout(() => { throw new Error('died working'); }, 0); };");
  const EXITS_WORKING = script('exits-working', 'self.onmessage = () => { process.exit(1); };');
  const HANGS = script('hangs', 'self.onmessage = () => {};');

  /** 앞에서부터 이 파일로 띄우고, 다 쓰면 진짜 Worker 를 띄운다. 돌려주는 배열의 길이 = 띄운 횟수. */
  const spawnFrom = (...files: string[]): string[] => {
    const spawned: string[] = [];
    globalThis.Worker = function (spec: string) {
      const file = files[spawned.length] ?? spec;
      spawned.push(file);
      return new RealWorker(file);
    } as unknown as typeof Worker;
    own = createWorkerRunner(DB_PATH);
    setDocsHealthRunner(own);
    return spawned;
  };
  const read = (now = Date.now()) => getDocsHealthState(watched, 'dead', range, now);
  /** 계산 중이 끝날 때까지 다시 읽는다. */
  const settled = async () => {
    let state = read();
    for (let i = 0; i < 1_000 && state.status === 'computing'; i++) {
      await new Promise((ok) => setTimeout(ok, 25));
      state = read();
    }
    return state;
  };
  const after = (ms: number) => setSystemTime(new Date(Date.now() + ms));

  beforeEach(() => {
    clearDocsHealthCache();
    warn = spyOn(console, 'warn').mockImplementation(() => {});
    mainReads = [];
    watched = new Proxy(db.instance, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          if (typeof args[0] === 'string' && /\b(requests|claude_events|meta_documents)\b/.test(args[0])) mainReads.push(args[0]);
          return value.apply(target, args);
        };
      },
    });
  });
  afterEach(() => {
    setSystemTime();
    globalThis.Worker = RealWorker;
    own.stop();
    setDocsHealthRunner(null);
    clearDocsHealthCache();
    warn.mockRestore();
  });

  it.each([
    ['첫 계산 전에(모듈을 못 불러옴)', DIES_ON_LOAD],
    ['계산 중에(오류)', DIES_WORKING],
    ['계산 중에(오류 이벤트 없이 끝남)', EXITS_WORKING],
  ])('%s 죽으면 failed, 간격 안에는 다시 띄우지 않고, 지나면 새로 띄워 ready', async (_when, file) => {
    const spawned = spawnFrom(file);
    expect((await settled()).status).toBe('failed');
    expect(read().status).toBe('failed');
    expect(spawned).toHaveLength(1);
    expect(mainReads).toEqual([]);

    after(5_001);
    expect(await settled()).toMatchObject({ status: 'ready' });
    expect(spawned).toHaveLength(2);
    expect(mainReads).toEqual([]);
  });

  it('이어서 실패하면 간격이 두 배가 되고, 한 번 성공하면 처음 간격으로 돌아간다', async () => {
    const spawned = spawnFrom(DIES_WORKING, DIES_WORKING);
    await settled();
    after(5_001);
    await settled();
    expect(spawned).toHaveLength(2);
    after(5_001);
    expect(read().status).toBe('failed');
    expect(spawned).toHaveLength(2);
    after(5_001);
    expect((await settled()).status).toBe('ready');
    expect(spawned).toHaveLength(3);
    expect(warn.mock.calls.map((c: unknown[]) => /next start in (\d+)s/.exec(String(c[0]))?.[1])).toEqual(['5', '10']);
  });

  it('응답이 없으면 시간 제한 뒤 버리고 다시 띄운다', async () => {
    const realSetTimeout = globalThis.setTimeout;
    const limits: number[] = [];
    const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      if ((ms ?? 0) >= 60_000) { limits.push(ms!); return realSetTimeout(fn, 0); }
      return realSetTimeout(fn, ms);
    }) as typeof setTimeout);
    try {
      spawnFrom(HANGS);
      expect(await settled()).toMatchObject({ status: 'failed', error: expect.stringContaining('timed out') });
    } finally {
      timers.mockRestore();
    }
    expect(limits[0]).toBeGreaterThan(55_000 * 3); // 단독 30일 계산(최대 55초)의 세 배
    after(5_001);
    expect((await settled()).status).toBe('ready');
  });

  it('턴 요약 스냅샷도 대신 판정하지 않고 실패하며, 다음 실행이 같은 구간부터 다시 하도록 표지를 남기지 않는다', async () => {
    spawnFrom(DIES_WORKING);
    const at = () => snapshotTurnHits(watched, { now: Date.now(), retentionCutoff: NOW - 86_400_000 });
    const mark = () => db.instance.query('SELECT value FROM metadata WHERE key = ?').get(TURN_SNAPSHOT_TO_KEY);
    await expect(at()).rejects.toThrow('died working');
    await expect(at()).rejects.toThrow('not running');
    expect(mark()).toBeNull();
    expect(mainReads).toEqual([]);
    after(5_001);
    expect((await at()).rows).toBe(1);
    expect(mark()).not.toBeNull();
  });

  it('서버가 멈추는 중(stop 뒤)에 온 요청도 메인 스레드에서 계산하지 않는다', () => {
    const spawned = spawnFrom();
    own.stop();
    expect(read().status).toBe('failed');
    expect(spawned).toHaveLength(1);
    expect(mainReads).toEqual([]);
  });
});
