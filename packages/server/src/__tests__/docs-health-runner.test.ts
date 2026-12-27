/**
 * 문서 건강 계산을 메인 스레드 밖으로 — stale-while-revalidate·계산 중 응답(5.0.0 막음, 개발 대장 msg_909d4a441fa1).
 *
 * 재현(운영 DB 사본): 서버 재시작 직후 /api/docs-health 계산이 동기로 돌아 이벤트 루프를 막아, 같은 순간 /api/status 가
 *   5.9초 걸렸다. 5분 캐시가 지나면 다음 요청(레일 숫자가 모든 화면에서 부름)이 다시 동기 계산을 돈다.
 * 기대(비동기 실행기 — 운영은 Bun Worker):
 *  - 값이 없으면 202 status:'computing' 를 바로 돌려주고, 같은 키 재요청은 계산을 새로 띄우지 않는다(in-flight 공유).
 *  - 계산이 끝나면 200 status:'ready'. TTL 이 지나면 옛 값을 바로 주며(status:'stale') 배경에서 한 번만 다시 계산한다.
 *  - 계산이 실패하면 success:false 를 한 번 돌려주고, 다음 요청이 다시 계산을 띄운다(202 를 무한히 주지 않는다).
 *  - 실행기를 주입하지 않으면(테스트·Worker 를 못 쓰는 환경) 지금처럼 동기로 계산한다.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import {
  DOCS_HEALTH_CACHE_TTL_MS,
  clearDocsHealthCache,
  getDocsHealthState,
  setDocsHealthRunner,
  type DocsHealthResult,
  type DocsHealthRunner,
} from '../hit-rate/service';

const TMP = mkdtempSync(join(tmpdir(), 'spyglass-dh-runner-'));
let db: SpyglassDatabase;

/** 끝을 테스트가 정하는 가짜 비동기 실행기 — 호출 수를 센다. */
function deferredRunner() {
  const pending: Array<{ resolve: (v: DocsHealthResult) => void; reject: (e: Error) => void }> = [];
  const runner: DocsHealthRunner = {
    compute: () => new Promise<DocsHealthResult>((resolve, reject) => { pending.push({ resolve, reject }); }),
    computeTurnHits: () => Promise.reject(new Error('unused')),
  };
  const value = (n: number) => ({ range: { from: 0, to: n }, rules: [], rule_hits: [], rule_summary: {}, docs: [], summary: {}, ghost: [], cleanup: [] }) as unknown as DocsHealthResult;
  return { runner, pending, value };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const range = { from: 0, to: 1 };

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: Date.now() });
});
afterEach(() => {
  setDocsHealthRunner(null);
  clearDocsHealthCache();
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('getDocsHealthState — 비동기 실행기', () => {
  it('값이 없으면 computing, 같은 키 재요청은 계산을 한 번만 띄운다', () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    expect(getDocsHealthState(db.instance, 'k', range, 1000).status).toBe('computing');
    expect(getDocsHealthState(db.instance, 'k', range, 1001).status).toBe('computing');
    expect(d.pending).toHaveLength(1);
  });

  it('계산이 끝나면 ready, TTL 이 지나면 옛 값을 stale 로 주며 한 번만 다시 계산', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    getDocsHealthState(db.instance, 'k', range, 1000);
    d.pending[0].resolve(d.value(1));
    await flush();
    const ready = getDocsHealthState(db.instance, 'k', range, 1000 + 10);
    expect(ready).toMatchObject({ status: 'ready', cached: true });
    const later = 1000 + DOCS_HEALTH_CACHE_TTL_MS + 1;
    expect(getDocsHealthState(db.instance, 'k', range, later)).toMatchObject({ status: 'stale' });
    expect(getDocsHealthState(db.instance, 'k', range, later + 1)).toMatchObject({ status: 'stale' });
    expect(d.pending).toHaveLength(2);
  });

  it('실패하면 failed 를 한 번 돌려주고 다음 요청이 다시 계산을 띄운다', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    getDocsHealthState(db.instance, 'k', range, 1000);
    d.pending[0].reject(new Error('worker died'));
    await flush();
    expect(getDocsHealthState(db.instance, 'k', range, 1001)).toMatchObject({ status: 'failed' });
    expect(getDocsHealthState(db.instance, 'k', range, 1002).status).toBe('computing');
    expect(d.pending).toHaveLength(2);
  });

  it('실행기가 다시 뜨기 전이면 옛 값은 stale, 값이 없으면 failed — 계산을 맡기지도 대신 하지도 않는다', async () => {
    const d = deferredRunner();
    let usable = true;
    setDocsHealthRunner({ ...d.runner, isUsable: () => usable });
    getDocsHealthState(db.instance, 'k', range, 1000);
    d.pending[0].resolve(d.value(1));
    await flush();
    usable = false;
    const later = 1000 + DOCS_HEALTH_CACHE_TTL_MS + 1;
    expect(getDocsHealthState(db.instance, 'k', range, later).status).toBe('stale');
    expect(getDocsHealthState(db.instance, 'other', range, later).status).toBe('failed');
    expect(d.pending).toHaveLength(1);
  });

  it('실행기가 없으면 지금처럼 동기로 계산해 바로 ready', () => {
    expect(getDocsHealthState(db.instance, 'k', range, 1000).status).toBe('ready');
  });
});

describe('GET /api/docs-health — 계산 중 계약', () => {
  const get = async () => {
    const started = performance.now();
    const res = await apiRouter(new Request('http://127.0.0.1:45277/api/docs-health'), db.instance);
    return { status: res!.status, body: await res!.json() as any, ms: performance.now() - started };
  };

  it('계산이 끝나지 않아도 202 computing 을 바로 돌려준다(이벤트 루프를 막지 않음)', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    const r = await get();
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ success: true, status: 'computing' });
    expect(typeof r.body.retry_after_ms).toBe('number');
    expect(r.body.data).toBeUndefined();
    expect(r.ms).toBeLessThan(100);
  });

  it('계산이 끝나면 200 status ready 와 data', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    await get();
    d.pending[0].resolve(d.value(1));
    await flush();
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ success: true, status: 'ready' });
    expect(r.body.data.docs).toEqual([]);
  });

  it('계산 실패는 success:false', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    await get();
    d.pending[0].reject(new Error('timeout'));
    await flush();
    const r = await get();
    expect(r.status).toBe(500);
    expect(r.body.success).toBe(false);
  });
});
