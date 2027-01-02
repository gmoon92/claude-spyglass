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
  FAILURE_NOTICE_MS,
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

  it('보일 값이 없으면 앞선 계산이 오래 걸렸어도 곧 다시 묻게 한다', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    expect(getDocsHealthState(db.instance, 'k', range, 1000)).toEqual({ status: 'computing', retryAfterMs: 500 });
    await Bun.sleep(600);
    d.pending[0].resolve(d.value(1));
    await flush();
    expect(getDocsHealthState(db.instance, 'other', range, 1000)).toEqual({ status: 'computing', retryAfterMs: 500 });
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

  it('기다리던 화면이 없던 옛 실패(기동 뒤 예열)는 버리고 처음 연 화면에서 바로 계산을 띄운다', async () => {
    const d = deferredRunner();
    let usable = true;
    setDocsHealthRunner({ ...d.runner, isUsable: () => usable });
    getDocsHealthState(db.instance, 'k', range);
    d.pending[0].reject(new Error('warm-up failed'));
    await flush();
    const later = Date.now() + FAILURE_NOTICE_MS;
    usable = false;
    expect(getDocsHealthState(db.instance, 'k', range, later)).toMatchObject({ status: 'failed', error: expect.stringContaining('not running') });
    usable = true;
    expect(getDocsHealthState(db.instance, 'k', range, later).status).toBe('computing');
    expect(d.pending).toHaveLength(2);
  });

  it('읽지 못한 규칙이 있는 값은 stale 로 주고 5분을 기다리지 않는다 — 다 읽은 값이 오면 ready', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    getDocsHealthState(db.instance, 'k', range, 1000);
    d.pending[0].resolve({ ...d.value(1), rules_unread: true });
    await flush();
    const soon = getDocsHealthState(db.instance, 'k', range, 1010);
    expect(soon).toMatchObject({ status: 'stale', value: { range: { to: 1 } } });
    expect(d.pending).toHaveLength(1); // 바로 되풀이하지 않는다
    const wait = (soon as { retryAfterMs: number }).retryAfterMs;
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(5_000);
    expect(getDocsHealthState(db.instance, 'k', range, 1010 + 6_000).status).toBe('stale');
    expect(d.pending).toHaveLength(2);
    d.pending[1].resolve(d.value(2));
    await flush();
    expect(getDocsHealthState(db.instance, 'k', range, 8_000)).toMatchObject({ status: 'ready', value: { range: { to: 2 } } });
    expect(getDocsHealthState(db.instance, 'k', range, 60_000).status).toBe('ready');
    expect(d.pending).toHaveLength(2);
  });

  it('계속 읽지 못하면 다시 계산하는 간격을 두 배씩 늘리고 5분에서 멈춘다', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    let now = 1000;
    const gaps: number[] = [];
    getDocsHealthState(db.instance, 'k', range, now);
    for (let n = 0; n < 9; n++) {
      d.pending[n].resolve({ ...d.value(n), rules_unread: true });
      await flush();
      const started = now;
      while (d.pending.length === n + 1) getDocsHealthState(db.instance, 'k', range, (now += 1_000));
      gaps.push(Math.round((now - started) / 1000));
    }
    // 계산에 걸린 실제 시간(수 ms)이 더해져 1초 단위에서 한 칸 밀릴 수 있다.
    [5, 10, 20, 40, 80, 160, 300, 300, 300].forEach((want, i) => expect(Math.abs(gaps[i] - want)).toBeLessThanOrEqual(1));
    // 다 읽은 값이 한 번 오면 처음 간격부터 다시 센다.
    d.pending[9].resolve(d.value(9));
    await flush();
    now += DOCS_HEALTH_CACHE_TTL_MS + 1;
    getDocsHealthState(db.instance, 'k', range, now);
    d.pending[10].resolve({ ...d.value(10), rules_unread: true });
    await flush();
    getDocsHealthState(db.instance, 'k', range, now + 6_000);
    expect(d.pending).toHaveLength(12);
  });

  it('캐시는 최근에 읽은 16개만 두고, 계산 중인 것은 버리지 않는다', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    const state = (key: string, now = 1000) => getDocsHealthState(db.instance, key, range, now);
    const fill = async (key: string) => { state(key); d.pending.at(-1)!.resolve(d.value(1)); await flush(); };
    for (let i = 0; i < 16; i++) await fill(`k${i}`);
    const late = 1000 + DOCS_HEALTH_CACHE_TTL_MS + 1;
    expect(state('k1', late).status).toBe('stale'); // 다시 계산 중
    const k1 = d.pending.at(-1)!;
    for (let i = 2; i < 16; i++) state(`k${i}`);
    state('k0'); // 가장 먼저 넣었지만 가장 최근에 읽었다
    await fill('n0');
    await fill('n1');
    await fill('n2');
    const jobs = d.pending.length;
    expect(['k0', 'k1', 'k5', 'n0', 'n2'].map((k) => state(k).status)).toEqual(['ready', 'ready', 'ready', 'ready', 'ready']);
    expect(d.pending).toHaveLength(jobs);
    expect(['k2', 'k3', 'k4'].map((k) => state(k).status)).toEqual(['computing', 'computing', 'computing']);
    k1.resolve(d.value(2));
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

  it('다시 켠 뒤에는 계산이 끝나기 전에도 마지막 목록을 주고, 요청의 글과 파일의 경로는 남기지 않는다', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    expect((await get()).body.list).toBeNull();
    const use = { kind: 'skill', name: 'report', state: 'used', last_used: '2027-03-05', renamed_to: null };
    const counts = { called_turns: 6, manual_turns: 4 };
    const missed_days = [{ date: '2027-03-05', n: 4 }];
    d.pending[0].resolve({
      ...d.value(1), rules_unread: false, uses: [use],
      docs: [{ id: 7, kind: 'skill', name: 'report', auto_invocable: true, real_path: '/w/secret.md', rule: { ...counts, broad: false } }, { id: 8, kind: 'rule', name: 'style', auto_invocable: true, rule: null }],
      rule_hits: [{ doc: 'report', kind: 'skill', ...counts, missed_days, evidence: [{ command_excerpt: 'secret words' }] }],
    } as unknown as DocsHealthResult);
    await flush();
    clearDocsHealthCache(); // 다시 켠 것과 같다
    const { status, body } = await get();
    expect([status, body.status]).toEqual([202, 'computing']);
    expect(body.list).toEqual({
      uses: [use], docs: [{ id: 7, kind: 'skill', name: 'report', auto_invocable: true, rule: { ...counts, broad: false } }],
      rule_hits: [{ doc: 'report', kind: 'skill', ...counts, missed_days }],
    });
    expect(JSON.stringify(db.instance.query('SELECT value FROM metadata').all())).not.toContain('secret');
  });

  it('규칙을 다 읽지 못한 값은 남긴 목록을 바꾸지 않고, 프로젝트를 고른 물음에는 목록을 주지 않는다', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    const before = (await get()).body.list;
    d.pending[0].resolve({ ...d.value(1), rules_unread: true, uses: [] } as unknown as DocsHealthResult);
    await flush();
    clearDocsHealthCache();
    expect((await get()).body.list).toEqual(before);
    const res = await apiRouter(new Request('http://127.0.0.1:45277/api/docs-health?project=hub'), db.instance);
    expect(await res!.json()).not.toHaveProperty('list');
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

  it('읽지 못한 규칙이 있으면 200 status stale 과 다시 읽을 간격, 그리고 화면이 쓸 rules_unread 를 준다', async () => {
    const d = deferredRunner();
    setDocsHealthRunner(d.runner);
    await get();
    d.pending[0].resolve({ ...d.value(1), rules_unread: true });
    await flush();
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ success: true, status: 'stale', retry_after_ms: expect.any(Number) });
    expect(r.body.data.rules_unread).toBe(true);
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
