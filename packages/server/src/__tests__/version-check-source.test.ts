/**
 * VersionChecker — 최신 태그 출처와 확인 간격.
 *
 * 배경: 최신 태그를 GitHub REST API(비인증 시간당 60회)로만 조회했다. 서버와 데스크톱이 한도를 나눠 쓰다
 *   바닥나면 403(x-ratelimit-remaining 0)이 계속 나서 업데이트를 못 알렸다. 반면
 *   `HEAD https://github.com/<owner>/<repo>/releases/latest` 는 302 + Location `/releases/tag/vX.Y.Z` 를 주고
 *   한도 헤더가 없다.
 *
 * 계약:
 *   - 최신 태그는 HEAD releases/latest 의 Location 에서 읽는다(redirect: 'manual'). 실패할 때만 REST API 로 폴백.
 *     폴백도 releases/latest API(tag_name) — 두 경로 모두 "최신 릴리스" 의미(태그만 있고 릴리스가 없는 것은 제외).
 *   - 주기 15분. 화면을 열 때 재확인 요청(GET /api/version?recheck=1)도 받되, 주기·요청 합쳐 최소 간격 5분.
 *     진행 중이면 같은 조회를 함께 쓴다(연달아 열어도 1회).
 *   - checkStatus·lastCheckedAt(A1)은 그대로.
 *
 * fetch 는 가짜로 바꾼다 — 네트워크에 닿지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import {
  check,
  getVersionCache,
  requestCheck,
  resetVersionCheckerForTests,
  startVersionCheckSchedule,
  stopVersionCheckSchedule,
} from '../version-checker';

const RELEASES_LATEST = 'https://github.com/gmoon92/claude-spyglass/releases/latest';
const API_RELEASES_LATEST = 'https://api.github.com/repos/gmoon92/claude-spyglass/releases/latest';
const realFetch = globalThis.fetch;

interface Call { url: string; method: string; redirect?: string }
let calls: Call[] = [];
let warn: ReturnType<typeof spyOn>;

/** HEAD releases/latest 와 REST 응답을 따로 정하는 가짜 fetch. */
function fakeGitHub(opts: { head: () => Response; rest: () => Response }): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET', redirect: init?.redirect });
    if (url === RELEASES_LATEST) return opts.head();
    return opts.rest();
  }) as unknown as typeof fetch;
}
const redirectTo = (tag: string) => () =>
  new Response(null, { status: 302, headers: { location: `https://github.com/gmoon92/claude-spyglass/releases/tag/${tag}` } });
const restLatest = (tag: string) => () => new Response(JSON.stringify({ tag_name: tag }), { status: 200 });
const rateLimited = () => new Response('rate limited', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });

const headCalls = () => calls.filter((c) => c.url === RELEASES_LATEST).length;
const restCalls = () => calls.filter((c) => c.url.startsWith('https://api.github.com/')).length;

beforeEach(() => {
  resetVersionCheckerForTests();
  calls = [];
  warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  stopVersionCheckSchedule();
  globalThis.fetch = realFetch;
  warn.mockRestore();
});

describe('최신 태그 출처 — HEAD releases/latest 우선', () => {
  it('302 Location 의 /releases/tag/vX.Y.Z 를 최신 태그로 — REST 는 부르지 않는다', async () => {
    fakeGitHub({ head: redirectTo('v4.13.0'), rest: rateLimited });
    await check();
    expect(getVersionCache()).toMatchObject({ latestTag: 'v4.13.0', checkStatus: 'ok' });
    expect(calls[0]).toMatchObject({ url: RELEASES_LATEST, method: 'HEAD', redirect: 'manual' });
    expect(restCalls()).toBe(0);
  });

  it('HEAD 가 실패하면 REST API 로 폴백', async () => {
    fakeGitHub({ head: () => new Response(null, { status: 500 }), rest: restLatest('v4.13.1') });
    await check();
    expect(getVersionCache()).toMatchObject({ latestTag: 'v4.13.1', checkStatus: 'ok' });
    expect(calls.filter((c) => c.url === API_RELEASES_LATEST)).toHaveLength(1);
    expect(restCalls()).toBe(1);
  });

  it('폴백 API 가 404(릴리스 없음)면 확인은 성공, 최신 태그만 비어 있다', async () => {
    fakeGitHub({ head: () => new Response(null, { status: 500 }), rest: () => new Response('{"message":"Not Found"}', { status: 404 }) });
    await check();
    expect(getVersionCache()).toMatchObject({ checkStatus: 'ok', latestTag: null });
  });

  it('Location 에 태그가 없으면(릴리스 없음 등) REST API 로 폴백', async () => {
    fakeGitHub({
      head: () => new Response(null, { status: 302, headers: { location: 'https://github.com/gmoon92/claude-spyglass/releases' } }),
      rest: restLatest('v1.0.0'),
    });
    await check();
    expect(getVersionCache().latestTag).toBe('v1.0.0');
  });

  it('HEAD 실패 + REST 403(한도 소진) → failed', async () => {
    fakeGitHub({ head: () => { throw new Error('offline'); }, rest: rateLimited });
    await check();
    expect(getVersionCache()).toMatchObject({ checkStatus: 'failed', latestTag: null });
  });
});

describe('확인 간격 — 주기 15분, 요청 합쳐 최소 5분', () => {
  let now = 1_000_000;
  let nowSpy: ReturnType<typeof spyOn>;
  beforeEach(() => {
    now = 1_000_000;
    nowSpy = spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => nowSpy.mockRestore());

  it('5분 안에 다시 요청하면 조회하지 않는다', async () => {
    fakeGitHub({ head: redirectTo('v4.13.0'), rest: rateLimited });
    await requestCheck();
    now += 4 * 60_000;
    await requestCheck();
    expect(headCalls()).toBe(1);
    now += 60_000; // 처음부터 5분
    await requestCheck();
    expect(headCalls()).toBe(2);
  });

  it('조회 중에 연달아 요청하면 같은 조회를 함께 쓴다', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET' });
      await gate;
      return redirectTo('v4.13.0')();
    }) as unknown as typeof fetch;
    const a = requestCheck();
    const b = requestCheck();
    release();
    await Promise.all([a, b]);
    expect(headCalls()).toBe(1);
  });

  it('실패한 조회도 간격에 넣는다 — 한도 소진 때 화면을 열 때마다 두드리지 않게', async () => {
    fakeGitHub({ head: () => { throw new Error('offline'); }, rest: rateLimited });
    await requestCheck();
    now += 60_000;
    await requestCheck();
    expect(headCalls()).toBe(1);
  });

  it('주기는 15분', () => {
    fakeGitHub({ head: redirectTo('v4.13.0'), rest: rateLimited });
    const spy = spyOn(globalThis, 'setInterval');
    startVersionCheckSchedule();
    expect(spy.mock.calls.some((c) => c[1] === 15 * 60_000)).toBe(true);
    spy.mockRestore();
  });
});

describe('GET /api/version?recheck=1 — 화면을 열 때 재확인', () => {
  let now = 5_000_000;
  let nowSpy: ReturnType<typeof spyOn>;
  beforeEach(() => {
    now = 5_000_000;
    nowSpy = spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => nowSpy.mockRestore());

  async function get(query: string): Promise<Record<string, unknown>> {
    const { Database } = await import('bun:sqlite');
    const { versionRouter } = await import('../routes/version');
    const db = new Database(':memory:');
    const url = `http://x/api/version${query}`;
    const res = versionRouter(new Request(url), db, new URL(url), '/api/version', 'GET');
    const body = (await res!.json()) as { data: Record<string, unknown> };
    db.close();
    return body.data;
  }

  it('recheck=1 이면 조회를 시작하고 checking=true 로 알린다 — 없으면 조회하지 않는다', async () => {
    fakeGitHub({ head: redirectTo('v4.13.0'), rest: rateLimited });
    const plain = await get('');
    expect(headCalls()).toBe(0);
    expect(plain.checking).toBe(false);

    const first = await get('?recheck=1');
    expect(headCalls()).toBe(1);
    expect(first.checking).toBe(true);
    await requestCheck(); // 진행 중 조회 마무리(간격 안이라 새 조회 없음)
    expect(headCalls()).toBe(1);
    expect(getVersionCache().latestTag).toBe('v4.13.0');
  });

  it('recheck=now([다시 확인])는 30초만 지나면 5분 안이어도 조회한다 — 30초 안이면 하지 않는다', async () => {
    fakeGitHub({ head: redirectTo('v4.13.0'), rest: rateLimited });
    await get('?recheck=1');
    await requestCheck();
    now += 10_000;
    const tooSoon = await get('?recheck=now');
    expect(headCalls()).toBe(1);
    expect(tooSoon.checking).toBe(false);
    now += 30_000;
    const again = await get('?recheck=now');
    expect(headCalls()).toBe(2);
    expect(again.checking).toBe(true);
    await requestCheck();
  });

  it('5분 안에 다시 열면 조회하지 않는다(checking=false)', async () => {
    fakeGitHub({ head: redirectTo('v4.13.0'), rest: rateLimited });
    await get('?recheck=1');
    await requestCheck();
    now += 60_000;
    const again = await get('?recheck=1');
    expect(headCalls()).toBe(1);
    expect(again.checking).toBe(false);
  });
});
