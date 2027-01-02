/**
 * 문서 건강 Worker 실행기 — 실제 Bun Worker 가 파일 DB 를 읽기 전용으로 열어 계산하고 결과를 넘기는지.
 * (가짜 실행기 상태 전이는 docs-health-runner.test.ts. 이 파일은 Worker 배선 자체를 본다.)
 */
import type { Database } from 'bun:sqlite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout, setSystemTime, spyOn } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { snapshotTurnHits, TURN_SNAPSHOT_TO_KEY } from '../docs-health/turn-snapshot';
import { clearDocsHealthCache, getDocsHealthState, openDocFiles, ruleFileText, setDocsHealthRunner } from '../hit-rate/service';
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
    const hits = await runner.computeTurnHits({ from: NOW - 86_400_000, to: NOW }, NOW);
    expect(hits.rules_unread).toBe(false);
    expect(hits.rows).toEqual([expect.objectContaining({ session_id: 's1', turn_id: 'T1', doc: 'commit', verdict: 'manual', excerpt: 'git commit -m a' })]);
  });

  it('세션 턴별 놓침도 Worker 에서 계산한다', async () => {
    expect(await runner.sessionMisses!('s1', NOW)).toEqual({
      session_id: 's1', judged_to: NOW,
      turns: [{ turn_id: 'T1', turn_at: expect.any(Number), misses: [{ doc: 'commit', doc_id: expect.any(Number), kind: 'skill', excerpt: 'git commit -m a' }] }],
      rules_unread: false,
    });
  });
});

describe('파일을 여는 동안 기다리는 계산', () => {
  it('뒤에 맡긴 계산과 닫기가 앞지르지 않는다', async () => {
    const load = db.instance.query("INSERT INTO doc_loads (source, ref_id, session_id, loaded_at, file_path, status) VALUES ('instructions', ?, 's1', ?, ?, 'ok')");
    for (let i = 0; i < 200; i++) { // 몇 개면 다음 계산을 받기 전에 다 열린다
      const file = join(ROOT, `part-${i}`, 'CLAUDE.md');
      mkdirSync(dirname(file));
      writeFileSync(file, `- ${i}번째 마당은 아침마다 먼저 쓸고 길을 낸 다음에 문을 엽니다.\n`);
      load.run(`l${i}`, NOW - 60_000, file);
    }
    const worker = new Worker(new URL('../docs-health/compute-worker.ts', import.meta.url).href);
    const got: unknown[] = [];
    await new Promise<void>((done) => {
      worker.addEventListener('close', () => done());
      worker.onmessage = ({ data }: MessageEvent<{ ready?: true; id?: number; ok?: boolean }>) => {
        if (data.id !== undefined) got.push([data.id, data.ok]);
        if (!data.ready) return;
        worker.postMessage({ id: 1, op: 'trim', dbPath: DB_PATH, now: NOW, range: { docs: [], ghost: [] } });
        worker.postMessage({ id: 2, op: 'turn-hits', dbPath: DB_PATH, now: NOW, range: { from: NOW - 86_400_000, to: NOW } });
        worker.postMessage({ type: 'close' });
      };
    });
    expect(got).toEqual([[1, true], [2, true]]);
  });
});

describe('문서를 나란히 여는 것', () => {
  it('하나씩 연 것과 글도 해시도 같고, 열지 못한 것은 없다고 적지 않는다', async () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('마당의 우물\n'), Buffer.from([0xff])]);
    const [together, alone, later] = ['together.md', 'alone.md', 'later.md'].map((n) => join(TMP, n)) as [string, string, string];
    writeFileSync(together, bytes);
    writeFileSync(alone, bytes);
    let opened = 0;
    await openDocFiles([together, later], () => { opened++; });
    writeFileSync(later, '나중에 생긴 글');
    const { text, hash } = ruleFileText(alone)!;
    expect(ruleFileText(together)).toMatchObject({ text, hash });
    expect(hash).toBe(new Bun.CryptoHasher('sha256').update(bytes).digest('hex'));
    expect(ruleFileText(later)?.text).toBe('나중에 생긴 글');
    expect(opened).toBe(2);
  });
});

describe('첫 계산에서 규칙 파일을 읽지 못했을 때', () => {
  it('규칙이 빠진 값을 다 된 값으로 주지 않고, 읽히면 다음 계산에서 바로 채운다', async () => {
    const file = join(ROOT, 'CLAUDE.md');
    const own = createWorkerRunner(DB_PATH); // 직전에 읽은 내용이 없는 새 Worker
    setDocsHealthRunner(own);
    const range = { from: NOW - 86_400_000, to: NOW };
    let now = NOW;
    const settled = async () => {
      const before = JSON.stringify(getDocsHealthState(db.instance, 'unread', range, now));
      for (let i = 0; i < 1_000; i++) {
        await new Promise((ok) => setTimeout(ok, 25));
        const s = getDocsHealthState(db.instance, 'unread', range, now);
        if (s.status === 'failed' || ('value' in s && JSON.stringify(s) !== before)) return s;
      }
      throw new Error('계산이 끝나지 않았다');
    };
    const docs = (s: Awaited<ReturnType<typeof settled>>) => ('value' in s ? s.value.rules.map((r) => r.doc) : s);
    chmodSync(file, 0);
    try {
      const first = await settled();
      expect({ status: first.status, docs: docs(first) }).toEqual({ status: 'stale', docs: [] });
      expect((await own.computeTurnHits(range, now)).rules_unread).toBe(true);
      chmodSync(file, 0o644);
      now += 60_000;
      const second = await settled();
      expect({ status: second.status, docs: docs(second) }).toEqual({ status: 'ready', docs: ['commit'] });
    } finally {
      chmodSync(file, 0o644);
      own.stop();
      setDocsHealthRunner(runner);
    }
  });
});

describe('프로젝트 비교', () => {
  it('Worker 에서 규칙 파일을 읽어 계산하고, 그 사이 지워진 문서는 실패로 끝난다', async () => {
    const id = (db.instance.query(`SELECT id FROM meta_documents WHERE name = 'commit'`).get() as { id: number }).id;
    const range = { from: NOW - 86_400_000, to: NOW };
    expect(await runner.docProjects!(id, range, {}, NOW)).toEqual({ rows: [expect.objectContaining({ project: 'hub', has_rule: true })] });
    expect(await runner.docProjects!(id + 999, range, {}, NOW).catch((e: Error) => e.message)).toBe('doc not found');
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
  const READY = 'self.postMessage({ ready: true });';
  const DIES_ON_LOAD = script('dies-on-load', "throw new Error('cannot load');");
  const NEVER_READY = script('never-ready', 'self.onmessage = () => {};');
  const DIES_WORKING = script('dies-working', READY + "self.onmessage = () => { setTimeout(() => { throw new Error('died working'); }, 0); };");
  const EXITS_WORKING = script('exits-working', READY + 'self.onmessage = () => { process.exit(1); };');
  const SLOW = script('slow', READY + 'self.onmessage = (e) => { Bun.sleepSync(e.data.now ? 250 : 0); self.postMessage({ id: e.data.id, ok: true, value: e.data.now }); };');
  const PROGRESSES = script('progresses', READY + 'self.onmessage = (e) => { for (let i = 0; i < 6; i++) { Bun.sleepSync(250); self.postMessage({ progress: true }); } self.postMessage({ id: e.data.id, ok: true, value: 7 }); };');
  const HANGS = script('hangs', READY + 'self.onmessage = () => {};');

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

  it('제한 시간은 앞 계산이 끝난 때부터 잰다 — 줄 서서 기다린 시간으로 Worker 를 버리지 않는다', async () => {
    const realSetTimeout = globalThis.setTimeout;
    // 제한 180초 → 600ms. 한 번에 250ms 걸리는 계산 네 개는 줄 선 시간까지 재면 제한을 넘는다.
    const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) =>
      realSetTimeout(fn, (ms ?? 0) >= 60_000 ? 600 : ms)) as typeof setTimeout);
    try {
      const spawned = spawnFrom(SLOW);
      await own.computeTurnHits(range, 0); // 모듈을 불러오는 시간을 뺀다
      const jobs = [1, 2, 3, 4].map((n) => own.computeTurnHits(range, n) as Promise<unknown>);
      expect(await Promise.all(jobs)).toEqual([1, 2, 3, 4]);
      expect(spawned).toHaveLength(1);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      timers.mockRestore();
    }
  });

  it('제한 시간을 넘겨도 나아가고 있는 계산은 끊지 않는다 — 끊으면 처음부터 다시 해야 한다', async () => {
    const realSetTimeout = globalThis.setTimeout;
    // 제한 180초 → 600ms. 계산은 1.5초 걸리고 0.25초마다 나아간다.
    const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) =>
      realSetTimeout(fn, (ms ?? 0) >= 60_000 ? 600 : ms)) as typeof setTimeout);
    try {
      const spawned = spawnFrom(PROGRESSES);
      expect(await own.computeTurnHits(range, 1) as unknown).toBe(7);
      expect(spawned).toHaveLength(1);
    } finally {
      timers.mockRestore();
    }
  });

  it('진짜 Worker 는 계산하는 동안 나아가고 있음을 알린다', async () => {
    const seen: string[] = [];
    spawnFrom();
    own.stop();
    const Counting = globalThis.Worker;
    globalThis.Worker = function (spec: string) {
      const w = new Counting(spec);
      w.addEventListener('message', (e: MessageEvent<object>) => { seen.push(Object.keys(e.data)[0]!); });
      return w;
    } as unknown as typeof Worker;
    own = createWorkerRunner(DB_PATH);
    await own.compute(range, NOW);
    expect(seen.slice(0, 2)).toEqual(['ready', 'progress']);
    expect(seen.at(-1)).toBe('id');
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

  /** 띄우기 실패만 되풀이할 때의 간격(초). */
  const waits = () => warn.mock.calls.map((c: unknown[]) => Number(/next start in (\d+)s/.exec(String(c[0]))?.[1]));

  it('못 뜬 것은 계산 실패와 따로 세어 최대 30초만 쉬고, 그 뒤 계산 실패는 처음 간격부터 센다', async () => {
    const spawned = spawnFrom(...Array(5).fill(DIES_ON_LOAD), DIES_WORKING);
    for (let i = 0; i < 6; i++) {
      expect((await settled()).status).toBe('failed');
      expect(spawned).toHaveLength(i + 1);
      after(30_001);
    }
    expect(waits()).toEqual([5, 10, 20, 30, 30, 5]);
    expect((await settled()).status).toBe('ready');
    expect(mainReads).toEqual([]);
  });

  it('준비되지 않는 Worker 는 띄우기 제한 뒤 버리고, 계산 제한(180초)까지 기다리지 않는다', async () => {
    const realSetTimeout = globalThis.setTimeout;
    const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) =>
      realSetTimeout(fn, ms === 45_000 ? 300 : ms)) as typeof setTimeout);
    try {
      spawnFrom(NEVER_READY);
      expect(await settled()).toMatchObject({ status: 'failed', error: expect.stringContaining('did not start') });
      after(5_001);
      timers.mockRestore();
      expect((await settled()).status).toBe('ready');
    } finally {
      timers.mockRestore();
    }
  });

  it('시간을 넘긴 종류의 계산은 다음 제한이 두 배이고(더 늘지는 않는다), 다른 종류가 성공해도 줄지 않는다', async () => {
    const realSetTimeout = globalThis.setTimeout;
    const limits: number[] = [];
    let cut = true;
    const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      if ((ms ?? 0) < 60_000) return realSetTimeout(fn, ms);
      limits.push(ms! / 1_000);
      return realSetTimeout(fn, cut ? 0 : ms);
    }) as typeof setTimeout);
    try {
      spawnFrom(HANGS, HANGS, HANGS, HANGS, SLOW);
      for (let i = 0; i < 4; i++) {
        await expect(own.compute(range, 1)).rejects.toThrow('timed out');
        after(5 * 60_001);
      }
      cut = false;
      await own.computeTurnHits(range, 1);
      await own.compute(range, 1);
      await own.compute(range, 1);
      expect(limits).toEqual([180, 360, 360, 360, 180, 360, 180]);
    } finally {
      timers.mockRestore();
    }
  });

  it('서버가 멈추는 중(stop 뒤)에 온 요청도 메인 스레드에서 계산하지 않는다', () => {
    const spawned = spawnFrom();
    own.stop();
    expect(read().status).toBe('failed');
    expect(spawned.length).toBeLessThanOrEqual(1);
    expect(mainReads).toEqual([]);
  });
});
