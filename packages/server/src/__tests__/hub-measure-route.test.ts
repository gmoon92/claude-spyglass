/**
 * GET /api/measure/* — 매개변수 해석, 계산 상태 전이(202 → 200·500), Worker 없음(503)과 실제 Worker 배선.
 * 집계 규칙 자체는 storage hub-measure.test.ts 가 고정한다.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, setSystemTime } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createEvent, createRequest, createSession, type MeasureQuery } from '@spyglass/storage';
import { apiRouter } from '../api';
import { createWorkerRunner } from '../docs-health/worker-runner';
import { FAILURE_NOTICE_MS, setDocsHealthRunner } from '../hit-rate/service';
import { clearMeasureCache } from '../hub-measure/service';

const TMP = mkdtempSync(join(tmpdir(), 'spyglass-measure-route-'));
const DB_PATH = join(TMP, 'test.db');
const NOW = Date.now();
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: DB_PATH, autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 5000 });
  createEvent(db.instance, {
    event_id: 'e1', event_type: 'PostToolBatch', session_id: 's1', cwd: '/w/hub', timestamp: NOW - 1000,
    payload: JSON.stringify({ tool_calls: [{ tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'cat SECRET' }, tool_response: 'hidden' }] }),
  });
  createEvent(db.instance, {
    event_id: 'e2', event_type: 'InstructionsLoaded', session_id: 's1', cwd: '/w/hub', timestamp: NOW - 1000,
    payload: JSON.stringify({ file_path: '/w/hub/CLAUDE.md', load_reason: 'session_start' }),
  });
  createEvent(db.instance, {
    event_id: 'e3', event_type: 'PostToolBatch', session_id: 's1', cwd: '/w/guard', timestamp: NOW - 900,
    payload: JSON.stringify({ tool_calls: [{ tool_name: 'Write', tool_use_id: 't2', tool_input: { file_path: 'SECRET' }, tool_response: 'PreToolUse:Write hook error: [bash "/h/path-guard.sh"]: hidden' }] }),
  });
  createRequest(db.instance, {
    id: 'p1', session_id: 's1', turn_id: 's1-T1', timestamp: NOW - 2000, type: 'prompt', prompt_origin: 'human',
    payload: JSON.stringify({ prompt: 'SECRET 말', cwd: '/w/hub' }),
  } as never);
});
afterEach(() => {
  setDocsHealthRunner(null);
  clearMeasureCache();
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

const get = async (path: string) => {
  const res = await apiRouter(new Request(`http://127.0.0.1/api/measure/${path}`), db.instance);
  return { status: res.status, body: await res.json() as any };
};
const settle = () => new Promise((ok) => setTimeout(ok, 0));
/** 받은 조건을 남기는 가짜 실행기. */
const fakeRunner = (answer: () => Promise<unknown>) => {
  const queries: MeasureQuery[] = [];
  setDocsHealthRunner({ compute: () => Promise.reject(new Error('unused')), computeTurnHits: () => Promise.reject(new Error('unused')), measure: ((_op: string, q: MeasureQuery) => { queries.push(q); return answer(); }) as never });
  return queries;
};

describe('GET /api/measure', () => {
  it('Worker 를 쓸 수 없으면 메인 스레드에서 계산하지 않고 503', async () => {
    expect((await get('tool-results')).status).toBe(503);
  });

  it.each(['from=abc', 'from=2&to=1', `from=0&to=${40 * 86_400_000}`, 'cwd_by=x', 'cwd_prefix=hub', 'exclude_prefix=.tmp', 'kind=typed', 'file_path=/a.md', 'session_id=s1'])('잘못된 매개변수 %s 는 400', async (q) => {
    const queries = fakeRunner(async () => ({}));
    expect((await get(`tool-results?${q}`)).status).toBe(400);
    expect(queries).toEqual([]);
  });

  it('조건을 그대로 넘기고, 같은 조건은 한 번만 계산해 캐시로 답한다', async () => {
    const queries = fakeRunner(async () => ({ calls: 1 }));
    const path = 'tool-results?from=1&to=9&cwd_prefix=/w&exclude_prefix=/w/a&exclude_prefix=/w/b&cwd_by=event';
    expect(await get(path)).toMatchObject({ status: 202, body: { status: 'computing' } });
    await settle();
    expect(await get(path)).toMatchObject({ status: 200, body: { status: 'ready', data: { calls: 1 } } });
    expect(queries).toEqual([{ from: 1, to: 9, cwdPrefix: '/w', excludePrefixes: ['/w/a', '/w/b'], cwdBy: 'event' }]);
  });

  it('human-prompts 는 종류를 골라 부를 수 있고, 모르는 종류는 400, 종류가 다르면 따로 계산한다', async () => {
    const queries = fakeRunner(async () => ({}));
    expect((await get('human-prompts?kind=people')).status).toBe(400);
    for (const kind of ['kind=typed', 'kind=typed&kind=pasted', '']) await get(`human-prompts?${kind}`);
    expect(queries.map((q) => q.kinds)).toEqual([['typed'], ['typed', 'pasted'], undefined]);
  });

  it('기간을 안 주면 최근 7일·시작 폴더 기준이고, 다시 불러도 같은 계산을 쓴다', async () => {
    const queries = fakeRunner(async () => ({}));
    await get('instruction-loads');
    await settle();
    expect((await get('instruction-loads')).status).toBe(200);
    expect(queries).toHaveLength(1);
    expect(queries[0].to - queries[0].from).toBe(7 * 86_400_000);
    expect(queries[0].cwdBy).toBe('session_start');
  });

  it('instruction-loads 는 문서·세션 조건을 넘기고, 조건이 다르면 따로 계산한다', async () => {
    const queries = fakeRunner(async () => ({}));
    expect((await get('instruction-loads?file_path=a.md')).status).toBe(400);
    await get('instruction-loads');
    await get('instruction-loads?file_path=/w/a.md');
    await get('instruction-loads?session_id=s1');
    expect(queries.map((q) => [q.filePath, q.sessionId])).toEqual([[undefined, undefined], ['/w/a.md', undefined], [undefined, 's1']]);
  });

  it('계산 실패는 500 으로 한 번 알리고 다음 요청이 다시 계산한다', async () => {
    fakeRunner(() => Promise.reject(new Error('boom')));
    await get('tool-results');
    await settle();
    expect(await get('tool-results')).toMatchObject({ status: 500, body: { error: 'boom' } });
    expect((await get('tool-results')).status).toBe(202);
  });

  it('아무도 읽지 않은 옛 실패는 돌려주지 않고 바로 다시 계산한다', async () => {
    const queries = fakeRunner(() => Promise.reject(new Error('boom')));
    await get('tool-results');
    await settle();
    setSystemTime(new Date(Date.now() + FAILURE_NOTICE_MS));
    try {
      expect((await get('tool-results')).status).toBe(202);
    } finally {
      setSystemTime();
    }
    expect(queries).toHaveLength(2);
  });

  it('실제 Worker 가 네 조회를 계산하고, 응답에 명령·결과·프롬프트 원문이 없다', async () => {
    const runner = createWorkerRunner(DB_PATH)!;
    setDocsHealthRunner(runner);
    const ready = async (path: string) => {
      let r = await get(path);
      // Worker 가 처음 뜰 때 소스를 여는 데만 수 초가 걸리는 맥이 있다. 계산은 1ms 안팎이다.
      for (let i = 0; i < 600 && r.status === 202; i++) { await new Promise((ok) => setTimeout(ok, 50)); r = await get(path); }
      return r;
    };
    try {
      const [tools, loads, prompts, blocks] = await Promise.all([
        ready('tool-results?cwd_prefix=/w/hub&cwd_by=event'), ready('instruction-loads'), ready('human-prompts'), ready('hook-blocks'),
      ]);
      expect(tools.body.data).toMatchObject({ calls: 1, result_bytes: 6, bash_commands: [{ name: 'cat', calls: 1 }] });
      expect(prompts.body.data.rows).toEqual([{ at: NOW - 2000, session_id: 's1', turn: 1, hub_role: null, kind: 'typed', chars: 8, typed_chars: 8 }]);
      expect(blocks.body.data.rows).toEqual([{ at: NOW - 900, session_id: 's1', hub_role: null, hook: 'path-guard.sh', tool: 'Write' }]);
      expect(JSON.stringify([tools, loads, prompts, blocks])).not.toMatch(/SECRET|hidden/);
      expect(loads.body.data.rows).toMatchObject([{ file_path: '/w/hub/CLAUDE.md', hub_role: null, cwd: '/w/hub', loads: 1, avg_bytes: null }]);
    } finally {
      runner.stop();
    }
  }, 40_000);
});
