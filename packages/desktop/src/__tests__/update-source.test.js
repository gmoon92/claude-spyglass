/**
 * update-source.test.js — 데스크톱 업데이트 확인이 서버 /api/version 한 곳만 보는지에 대한 계약.
 *
 * 단정:
 *   - 서버 GET /api/version 을 부른다(GitHub API 직접 호출 없음). 응답 못 함·404·이상한 응답이면 null.
 *   - latestTag 가 있으면 installViaBrew 가 쓰는 { tag_name, html_url } 모양으로 바꾼다.
 *     checkStatus 가 'ok' 가 아니면 stale=true — 새 버전 판단에는 쓰되 "최신" 이라고 단정하지 않는다.
 *   - latestTag 가 없으면(아직 확인 전) null — 아무것도 하지 않는다.
 *   - 창 포커스 확인은 마지막 확인 뒤 최소 간격(5분)이 지나야 다시 한다.
 */

import { describe, expect, it } from 'bun:test';
import { fetchServerVersion, releaseFromVersion, createCheckGate, FOCUS_MIN_INTERVAL_MS } from '../main/update-source.js';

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
