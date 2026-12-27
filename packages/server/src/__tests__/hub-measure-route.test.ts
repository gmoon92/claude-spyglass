/**
 * GET /api/measure/* — 매개변수 해석, 계산 상태 전이(202 → 200·500), Worker 없음(503)과 실제 Worker 배선.
 * 집계 규칙 자체는 storage hub-measure.test.ts 가 고정한다.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createEvent, createSession, type MeasureQuery } from '@spyglass/storage';
import { apiRouter } from '../api';
import { createWorkerRunner } from '../docs-health/worker-runner';
import { setDocsHealthRunner } from '../hit-rate/service';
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

  it.each(['from=abc', 'from=2&to=1', `from=0&to=${40 * 86_400_000}`, 'cwd_by=x', 'cwd_prefix=hub', 'exclude_prefix=.tmp'])('잘못된 매개변수 %s 는 400', async (q) => {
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

  it('기간을 안 주면 최근 7일·시작 폴더 기준이고, 다시 불러도 같은 계산을 쓴다', async () => {
    const queries = fakeRunner(async () => ({}));
    await get('instruction-loads');
    await settle();
    expect((await get('instruction-loads')).status).toBe(200);
    expect(queries).toHaveLength(1);
    expect(queries[0].to - queries[0].from).toBe(7 * 86_400_000);
    expect(queries[0].cwdBy).toBe('session_start');
  });

  it('계산 실패는 500 으로 한 번 알리고 다음 요청이 다시 계산한다', async () => {
    fakeRunner(() => Promise.reject(new Error('boom')));
    await get('tool-results');
    await settle();
    expect(await get('tool-results')).toMatchObject({ status: 500, body: { error: 'boom' } });
    expect((await get('tool-results')).status).toBe(202);
  });

  it('실제 Worker 가 두 집계를 계산하고, 응답에 명령·결과 원문이 없다', async () => {
    const runner = createWorkerRunner(DB_PATH)!;
    setDocsHealthRunner(runner);
    const ready = async (path: string) => {
      let r = await get(path);
      for (let i = 0; i < 100 && r.status === 202; i++) { await new Promise((ok) => setTimeout(ok, 50)); r = await get(path); }
      return r;
    };
    try {
      const [tools, loads] = await Promise.all([ready('tool-results?cwd_prefix=/w/hub'), ready('instruction-loads')]);
      expect(tools.body.data).toMatchObject({ calls: 1, result_bytes: 6, bash_commands: [{ name: 'cat', calls: 1 }] });
      expect(JSON.stringify(tools.body)).not.toMatch(/SECRET|hidden/);
      expect(loads.body.data.rows).toMatchObject([{ file_path: '/w/hub/CLAUDE.md', hub_role: null, cwd: '/w/hub', loads: 1, avg_bytes: null }]);
    } finally {
      runner.stop();
    }
  });
});
