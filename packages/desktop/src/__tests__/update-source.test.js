/**
 * update-source.test.js — 데스크톱 업데이트 확인이 서버 /api/version 한 곳만 보는지에 대한 계약.
 *
 * 단정:
 *   - 서버 GET /api/version 을 부른다(GitHub API 직접 호출 없음). 응답 못 함·404·이상한 응답이면 null.
 *   - latestTag 가 있으면 installViaBrew 가 쓰는 { tag_name, html_url } 모양으로 바꾼다.
 *     checkStatus 가 'ok' 가 아니면 stale=true — 새 버전 판단에는 쓰되 "최신" 이라고 단정하지 않는다.
 *   - latestTag 가 없으면(아직 확인 전) null — 아무것도 하지 않는다.
 *   - 창 포커스 확인은 마지막 확인 뒤 최소 간격(5분)이 지나야 다시 한다.
 *   - 주기는 서버(version-checker CHECK_INTERVAL_MS)와 같은 15분 — 로컬 서버 호출이라 GitHub 한도와 무관.
 *   - 메뉴 "Check for Updates…" 는 /api/version?recheck=1 로 서버에 재확인을 요청하고, 응답이 checking 이면
 *     3초 뒤 한 번 더 받아 그 값으로 판단한다(fetchLatestRelease).
 *   - 서버가 답하지 못할 때만(주소 없음·꺼짐·태그 모름) GitHub releases/latest 에 HEAD 로 직접 묻고 302 Location 의
 *     태그를 쓴다(4.16.2 — 서버 없이 업데이트 확인). 서버가 태그를 알면 GitHub 에 묻지 않는다.
 */

import { describe, expect, it } from 'bun:test';
import {
  fetchServerVersion,
  fetchLatestRelease,
  releaseFromVersion,
  createCheckGate,
  CHECK_INTERVAL_MS,
  FOCUS_MIN_INTERVAL_MS,
  RECHECK_FOLLOWUP_MS,
} from '../main/update-source.js';

const ORIGIN = 'http://127.0.0.1:45277';
const ok = (data) => async () => new Response(JSON.stringify({ success: true, data }), { status: 200 });

describe('fetchServerVersion', () => {
  it('서버 /api/version 의 data 를 돌려준다', async () => {
    let called = '';
    const fetchImpl = async (url) => { called = url; return ok({ latestTag: 'v4.5.0', updateAvailable: true, checkStatus: 'ok' })(); };
    expect(await fetchServerVersion(ORIGIN, { fetchImpl })).toEqual({ latestTag: 'v4.5.0', updateAvailable: true, checkStatus: 'ok' });
    expect(called).toBe(`${ORIGIN}/api/version`);
  });

  it('서버가 응답 못 하면 null(아무것도 하지 않는다)', async () => {
    expect(await fetchServerVersion(ORIGIN, { fetchImpl: async () => { throw new Error('ECONNREFUSED'); } })).toBeNull();
    expect(await fetchServerVersion(ORIGIN, { fetchImpl: async () => new Response('{}', { status: 500 }) })).toBeNull();
    expect(await fetchServerVersion(ORIGIN, { fetchImpl: async () => new Response('not json', { status: 200 }) })).toBeNull();
    expect(await fetchServerVersion(ORIGIN, { fetchImpl: async () => new Response(JSON.stringify({ success: false }), { status: 200 }) })).toBeNull();
  });

  it('서버 주소를 모르면 부르지 않고 null', async () => {
    let calls = 0;
    expect(await fetchServerVersion(null, { fetchImpl: async () => { calls++; return ok({})(); } })).toBeNull();
    expect(calls).toBe(0);
  });

  it('응답이 늦으면 시간 초과로 null', async () => {
    const fetchImpl = (_url, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
    expect(await fetchServerVersion(ORIGIN, { fetchImpl, timeoutMs: 50 })).toBeNull();
  });
});

describe('releaseFromVersion', () => {
  it('latestTag 를 릴리스 모양으로 바꾼다', () => {
    expect(releaseFromVersion({ latestTag: 'v4.5.0', checkStatus: 'ok' })).toEqual({
      tag_name: 'v4.5.0',
      html_url: 'https://github.com/gmoon92/claude-spyglass/releases/tag/v4.5.0',
      stale: false,
    });
  });

  it('v 없는 태그도 같은 페이지 주소', () => {
    expect(releaseFromVersion({ latestTag: '4.5.0', checkStatus: 'ok' })?.html_url)
      .toBe('https://github.com/gmoon92/claude-spyglass/releases/tag/v4.5.0');
  });

  it('최근 확인이 실패면 마지막으로 알던 태그를 쓰되 stale', () => {
    expect(releaseFromVersion({ latestTag: 'v4.5.0', checkStatus: 'failed' })?.stale).toBe(true);
  });

  it('태그를 모르면 null', () => {
    expect(releaseFromVersion({ latestTag: null, checkStatus: 'pending' })).toBeNull();
    expect(releaseFromVersion({ latestTag: '  ', checkStatus: 'ok' })).toBeNull();
    expect(releaseFromVersion(null)).toBeNull();
  });
});

describe('createCheckGate', () => {
  it('처음은 통과, 최소 간격 안에서는 막고, 지나면 다시 통과', () => {
    let t = 1_000_000;
    const gate = createCheckGate({ minIntervalMs: FOCUS_MIN_INTERVAL_MS, now: () => t });
    expect(gate.tryEnter()).toBe(true);
    t += FOCUS_MIN_INTERVAL_MS - 1;
    expect(gate.tryEnter()).toBe(false);
    t += 1;
    expect(gate.tryEnter()).toBe(true);
  });

  it('다른 경로(시작·주기·메뉴)의 확인도 기록해 포커스 확인이 바로 겹치지 않는다', () => {
    let t = 0;
    const gate = createCheckGate({ minIntervalMs: 1000, now: () => t });
    gate.mark();
    t = 999;
    expect(gate.tryEnter()).toBe(false);
  });

  it('최소 간격은 5분', () => {
    expect(FOCUS_MIN_INTERVAL_MS).toBe(5 * 60 * 1000);
  });
});

describe('재확인 요청(메뉴 "Check for Updates…")', () => {
  it('recheck 면 /api/version?recheck=1 을 부른다', async () => {
    let called = '';
    const fetchImpl = async (url) => { called = url; return ok({ latestTag: 'v4.5.0', checkStatus: 'ok' })(); };
    await fetchServerVersion(ORIGIN, { fetchImpl, recheck: true });
    expect(called).toBe(`${ORIGIN}/api/version?recheck=1`);
  });

  it('checking=true 면 3초 뒤 한 번 더 받아 그 값으로 판단한다(다시 받을 때는 recheck 없이)', async () => {
    const urls = [];
    const replies = [
      { latestTag: 'v4.13.0', checkStatus: 'ok', checking: true },
      { latestTag: 'v4.14.0', checkStatus: 'ok', checking: false },
    ];
    const fetchImpl = async (url) => { urls.push(url); return ok(replies.shift())(); };
    const waits = [];
    const sleep = async (ms) => { waits.push(ms); };
    const r = await fetchLatestRelease(ORIGIN, { recheck: true, fetchImpl, sleep });
    expect(r?.tag_name).toBe('v4.14.0');
    expect(urls).toEqual([`${ORIGIN}/api/version?recheck=1`, `${ORIGIN}/api/version`]);
    expect(waits).toEqual([RECHECK_FOLLOWUP_MS]);
    expect(RECHECK_FOLLOWUP_MS).toBe(3000);
  });

  it('checking=false 면 한 번만 받는다', async () => {
    let n = 0;
    const fetchImpl = async () => { n++; return ok({ latestTag: 'v4.13.0', checkStatus: 'ok', checking: false })(); };
    const r = await fetchLatestRelease(ORIGIN, { recheck: true, fetchImpl, sleep: async () => {} });
    expect(r?.tag_name).toBe('v4.13.0');
    expect(n).toBe(1);
  });

  it('다시 받은 응답이 또 checking 이어도 그 값으로 끝낸다(반복 금지)', async () => {
    let n = 0;
    const fetchImpl = async () => { n++; return ok({ latestTag: 'v4.13.0', checkStatus: 'pending', checking: true })(); };
    await fetchLatestRelease(ORIGIN, { recheck: true, fetchImpl, sleep: async () => {} });
    expect(n).toBe(2);
  });

  it('다시 받기가 실패하면 첫 응답으로 판단한다', async () => {
    const replies = [ok({ latestTag: 'v4.13.0', checkStatus: 'ok', checking: true }), async () => { throw new Error('ECONNREFUSED'); }];
    const fetchImpl = async () => replies.shift()();
    const r = await fetchLatestRelease(ORIGIN, { recheck: true, fetchImpl, sleep: async () => {} });
    expect(r?.tag_name).toBe('v4.13.0');
  });

  it('주기·포커스 확인(recheck 아님)은 checking 이어도 기다리지 않는다', async () => {
    let n = 0;
    const fetchImpl = async (url) => { n++; expect(url).toBe(`${ORIGIN}/api/version`); return ok({ latestTag: 'v4.13.0', checkStatus: 'ok', checking: true })(); };
    await fetchLatestRelease(ORIGIN, { fetchImpl, sleep: async () => { throw new Error('should not wait'); } });
    expect(n).toBe(1);
  });
});

describe('확인 주기', () => {
  it('서버와 같은 15분', () => {
    expect(CHECK_INTERVAL_MS).toBe(15 * 60 * 1000);
  });
});

describe('서버 없이 확인 — GitHub releases/latest 리다이렉트로 직접', () => {
  const GH = 'https://github.com/gmoon92/claude-spyglass/releases/latest';
  /** GitHub HEAD 는 302 + Location, 서버는 응답 못 함(꺼짐). */
  const offline = (location, calls = []) => async (url, init) => {
    calls.push({ url, method: init?.method ?? 'GET', redirect: init?.redirect });
    if (url.startsWith(ORIGIN)) throw new Error('ECONNREFUSED');
    return new Response(null, { status: 302, headers: location ? { location } : {} });
  };

  it('서버가 꺼져 있으면 GitHub 에 HEAD 로 물어 Location 의 태그를 쓴다(리다이렉트는 따라가지 않는다)', async () => {
    const calls = [];
    const r = await fetchLatestRelease(ORIGIN, { fetchImpl: offline('https://github.com/gmoon92/claude-spyglass/releases/tag/v4.17.0', calls) });
    expect(r).toEqual({ tag_name: 'v4.17.0', html_url: 'https://github.com/gmoon92/claude-spyglass/releases/tag/v4.17.0', stale: false });
    expect(calls.map((c) => c.url)).toEqual([`${ORIGIN}/api/version`, GH]);
    expect(calls[1]).toMatchObject({ method: 'HEAD', redirect: 'manual' });
  });

  it('서버를 못 띄워 주소가 없어도 GitHub 에 직접 묻는다', async () => {
    const calls = [];
    const r = await fetchLatestRelease(null, { fetchImpl: offline('/gmoon92/claude-spyglass/releases/tag/v4.17.0', calls) });
    expect(r?.tag_name).toBe('v4.17.0');
    expect(calls.map((c) => c.url)).toEqual([GH]);
  });

  it('서버가 태그를 알면 GitHub 에 묻지 않는다(한 곳 확인 유지)', async () => {
    const urls = [];
    const fetchImpl = async (url) => { urls.push(url); return ok({ latestTag: 'v4.16.1', checkStatus: 'ok' })(); };
    expect((await fetchLatestRelease(ORIGIN, { fetchImpl }))?.tag_name).toBe('v4.16.1');
    expect(urls).toEqual([`${ORIGIN}/api/version`]);
  });

  it('GitHub 도 답이 없거나 태그가 없으면 null(아무것도 하지 않는다)', async () => {
    expect(await fetchLatestRelease(null, { fetchImpl: offline(null) })).toBeNull();
    expect(await fetchLatestRelease(null, { fetchImpl: offline('https://github.com/login') })).toBeNull();
    expect(await fetchLatestRelease(null, { fetchImpl: async () => { throw new Error('offline'); } })).toBeNull();
  });
});
