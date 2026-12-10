/**
 * server-update.test.js — 앱이 붙은 brew services 서버를 올릴 때 서버에 맡긴다(4.17.0).
 *
 * 배경: 4.17.0 서버는 brew 채널도 [지금 업데이트] 를 스스로 끝까지 한다(POST /api/update → brew upgrade + services restart,
 *   진행·실패·90초 다시 시작 시한은 서버가 /api/version 의 update 로 알린다). 예전 데스크톱은 같은 일을 앱이 brew 로 직접 했다 —
 *   두 길이 겹치면 진행 상태가 둘로 갈린다. 그래서 서버에 먼저 맡긴다.
 *   하지만 서버 맞추기가 필요한 것은 붙은 서버가 옛 버전일 때다 — 4.17.0 전 서버는 brew 채널 POST 를 409 not_git_channel 로 거절한다.
 *   그때만(그리고 서버 주소가 없을 때) 앱이 brew 로 직접 한다.
 *
 * 단정:
 *   - POST 는 처음부터 ?confirm-active-sessions=1(세션 수는 확인 창에서 이미 알렸다).
 *   - 202 면 /api/version 을 2초 간격으로 보고 runningVersion 이 목표 이상이면 성공. 서버가 내려간 동안의 실패는 기다린다.
 *   - 서버가 update.state 'failed' 를 알리면 그 이유·출력 끝으로 실패. 진행 단계(phase)는 그대로 넘긴다.
 *   - 409 not_git_channel(옛 서버)·주소 없음 → brew 직접(예비 경로). 그 밖의 거절은 서버가 준 이유로 실패.
 *   - 끝없이 기다리지 않는다(시한).
 */

import { describe, expect, it } from 'bun:test';
import { upgradeAttachedServer } from '../main/server-update.js';

const ORIGIN = 'http://127.0.0.1:45999';
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const version = (runningVersion, update = { state: 'installing', phase: 'install', failure: null }) =>
  json(200, { success: true, data: { runningVersion, currentVersion: runningVersion, update } });

/** 호출을 기록하는 가짜 fetch — 응답을 차례로 꺼낸다(GET 이 남지 않으면 마지막 응답 반복). */
function fakeFetch(post, gets) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(`${init.method ?? 'GET'} ${url}`);
    if (init.method === 'POST') return post();
    const next = gets.length > 1 ? gets.shift() : gets[0];
    return next();
  };
  return { calls, fetchImpl };
}
const fast = { sleep: async () => {}, pollMs: 2000 };

describe('upgradeAttachedServer — 서버에 맡긴다', () => {
  it('확인을 받은 요청으로 POST 하고, 새 버전이 뜰 때까지 기다린다(내려간 동안은 계속 기다림)', async () => {
    const phases = [];
    const { calls, fetchImpl } = fakeFetch(() => json(202, { success: true }), [
      () => version('4.16.0', { state: 'installing', phase: 'install', failure: null }),
      () => { throw new Error('ECONNREFUSED'); },
      () => version('4.17.0', { state: 'none', phase: null, failure: null }),
    ]);
    let brew = 0;
    const r = await upgradeAttachedServer(ORIGIN, '4.17.0', { ...fast, fetchImpl, onPhase: (p) => phases.push(p), brewFallback: async () => { brew++; return { ok: true, output: '' }; } });
    expect(r).toEqual({ ok: true, via: 'server' });
    expect(calls[0]).toBe(`POST ${ORIGIN}/api/update?confirm-active-sessions=1`);
    expect(calls.filter((c) => c.startsWith('GET'))).toHaveLength(3);
    expect(phases).toContain('install');
    expect(brew).toBe(0);
  });

  it('서버가 실패를 알리면 그 이유와 출력 끝으로 끝낸다', async () => {
    const { fetchImpl } = fakeFetch(() => json(202, { success: true }), [
      () => version('4.16.0', { state: 'failed', phase: null, failure: { reason: 'brew-failed', log: ['Error: x'] } }),
    ]);
    const r = await upgradeAttachedServer(ORIGIN, '4.17.0', { ...fast, fetchImpl, brewFallback: async () => ({ ok: true, output: '' }) });
    expect(r).toEqual({ ok: false, via: 'server', reason: 'brew-failed', log: ['Error: x'] });
  });

  it('진행 중 두 번째 요청(202 + installing)도 같은 기다림으로 이어진다', async () => {
    const { fetchImpl } = fakeFetch(() => json(202, { success: true, data: { update: { state: 'installing' } } }), [
      () => version('4.17.0', { state: 'none', phase: null, failure: null }),
    ]);
    expect((await upgradeAttachedServer(ORIGIN, '4.17.0', { ...fast, fetchImpl })).ok).toBe(true);
  });

  it('끝없이 기다리지 않는다 — 시한을 넘으면 restart-timeout', async () => {
    let t = 0;
    const { fetchImpl } = fakeFetch(() => json(202, { success: true }), [() => version('4.16.0')]);
    const r = await upgradeAttachedServer(ORIGIN, '4.17.0', { fetchImpl, pollMs: 2000, timeoutMs: 10_000, now: () => t, sleep: async (ms) => { t += ms; } });
    expect(r).toMatchObject({ ok: false, via: 'server', reason: 'restart-timeout' });
  });
});

describe('upgradeAttachedServer — 옛 서버는 앱이 brew 로 직접(예비 경로)', () => {
  it('4.17.0 전 서버(409 not_git_channel)면 brew 로 직접 하고 그 결과를 돌려준다', async () => {
    const { fetchImpl } = fakeFetch(() => json(409, { success: false, error: 'not_git_channel', data: { updateChannel: 'brew' } }), [() => version('4.16.0')]);
    let brew = 0;
    const r = await upgradeAttachedServer(ORIGIN, '4.17.0', { ...fast, fetchImpl, brewFallback: async () => { brew++; return { ok: false, output: 'Error: y' }; } });
    expect(brew).toBe(1);
    expect(r).toEqual({ ok: false, via: 'brew', reason: 'brew-failed', log: ['Error: y'] });
  });

  it('서버 주소를 모르면 brew 로 직접', async () => {
    let brew = 0;
    const r = await upgradeAttachedServer(null, '4.17.0', { ...fast, brewFallback: async () => { brew++; return { ok: true, output: '' }; } });
    expect(r).toEqual({ ok: true, via: 'brew' });
    expect(brew).toBe(1);
  });

  it('그 밖의 거절(할 것 없음·brew 없음)은 서버가 준 이유로 실패 — brew 로 직접 하지 않는다', async () => {
    const { fetchImpl } = fakeFetch(() => json(409, { success: false, error: 'no_update', data: { update: { state: 'none', failure: null } } }), [() => version('4.16.0')]);
    let brew = 0;
    const r = await upgradeAttachedServer(ORIGIN, '4.17.0', { ...fast, fetchImpl, brewFallback: async () => { brew++; return { ok: true, output: '' }; } });
    expect(brew).toBe(0);
    expect(r).toEqual({ ok: false, via: 'server', reason: 'other', log: ['POST /api/update 409 no_update'] });
  });
});
