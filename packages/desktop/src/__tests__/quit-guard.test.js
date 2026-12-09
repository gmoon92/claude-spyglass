/**
 * quit-guard.test.js — 앱 종료 전 "활성 프록시 세션이 끊깁니다" 확인 판단 계약.
 *
 * 단정:
 *   - 서버 API(/api/proxy/active-sessions)의 count 를 읽는다. 실패·404·시간 초과·이상한 응답이면 null.
 *   - 확인 창은 (앱이 띄운 서버 + 업데이트 재시작 아님 + count > 0) 일 때만. 그 외는 묻지 않고 종료.
 *   - 확인 창 문구에 세션 수가 들어가고, 기본 버튼은 취소다.
 */

import { describe, expect, it } from 'bun:test';
import { countActiveProxySessions, shouldConfirmQuit, quitConfirmOptions } from '../main/quit-guard.js';

const ORIGIN = 'http://127.0.0.1:45277';
const ok = (data) => async () => new Response(JSON.stringify({ success: true, data }), { status: 200 });

describe('countActiveProxySessions', () => {
  it('API 의 count 를 돌려준다', async () => {
    let called = '';
    const fetchImpl = async (url) => { called = url; return ok({ count: 3, window_seconds: 1800, sessions: [] })(); };
    expect(await countActiveProxySessions(ORIGIN, { fetchImpl })).toBe(3);
    expect(called).toBe(`${ORIGIN}/api/proxy/active-sessions`);
  });

  it('404(옛 서버)·네트워크 오류·이상한 응답이면 null', async () => {
    expect(await countActiveProxySessions(ORIGIN, { fetchImpl: async () => new Response('{}', { status: 404 }) })).toBeNull();
    expect(await countActiveProxySessions(ORIGIN, { fetchImpl: async () => { throw new Error('ECONNREFUSED'); } })).toBeNull();
    expect(await countActiveProxySessions(ORIGIN, { fetchImpl: ok({ count: 'x' }) })).toBeNull();
  });

  it('응답이 늦으면 시간 초과로 null(종료를 붙잡지 않는다)', async () => {
    const fetchImpl = (_url, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
    const started = Date.now();
    expect(await countActiveProxySessions(ORIGIN, { fetchImpl, timeoutMs: 50 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('shouldConfirmQuit', () => {
  it('앱이 띄운 서버 + 업데이트 재시작 아님 + 세션 1개 이상일 때만 묻는다', () => {
    expect(shouldConfirmQuit({ managedMode: 'spawned', relaunching: false, count: 2 })).toBe(true);
  });

  it('그 외에는 묻지 않는다', () => {
    expect(shouldConfirmQuit({ managedMode: 'spawned', relaunching: false, count: 0 })).toBe(false);
    expect(shouldConfirmQuit({ managedMode: 'spawned', relaunching: false, count: null })).toBe(false);
    // 이미 떠 있던 서버(brew services 등)에 붙은 경우 — 앱을 꺼도 서버는 계속 돈다
    expect(shouldConfirmQuit({ managedMode: 'attached', relaunching: false, count: 5 })).toBe(false);
    // 자동 업데이트 재시작 — 사용자가 자리에 없을 수 있어 확인 창이 업데이트를 멈추면 안 된다
    expect(shouldConfirmQuit({ managedMode: 'spawned', relaunching: true, count: 5 })).toBe(false);
  });
});

describe('quitConfirmOptions', () => {
  it('세션 수를 문구에 넣고 기본 버튼은 취소', () => {
    const o = quitConfirmOptions(2, 'ko');
    expect(o.message).toContain('2개');
    expect(o.buttons).toHaveLength(2);
    expect(o.defaultId).toBe(1);
    expect(o.cancelId).toBe(1);
  });
});

describe('updateConfirmOptions — 클릭한 업데이트의 다시 시작 전 확인(사용자 결정 2026-12-10)', () => {
  it('세션 수와 "업데이트 후 다시 시작" 버튼, 기본은 취소', async () => {
    const { updateConfirmOptions } = await import('../main/quit-guard.js');
    const o = updateConfirmOptions(2, '4.16.0', 'ko');
    expect(o.message).toContain('2개');
    expect(o.buttons).toEqual(['업데이트 후 다시 시작', '취소']);
    expect(o.defaultId).toBe(1);
    expect(o.cancelId).toBe(1);
  });
});

describe('서버 업그레이드 다시 시작 전 확인 — 앱이 붙은 brew services 서버도 세션을 끊는다', () => {
  it('활성 세션이 1개 이상일 때만 묻는다(모드와 무관 — 서버 자체를 다시 시작하므로)', async () => {
    const { shouldConfirmServerRestart } = await import('../main/quit-guard.js');
    expect(shouldConfirmServerRestart(2)).toBe(true);
    expect(shouldConfirmServerRestart(0)).toBe(false);
    expect(shouldConfirmServerRestart(null)).toBe(false);
  });

  it('창 옵션: 세션 수와 "업데이트 후 서버 다시 시작" 버튼, 기본은 취소', async () => {
    const { serverRestartConfirmOptions } = await import('../main/quit-guard.js');
    const o = serverRestartConfirmOptions(3, '4.15.0', 'ko');
    expect(o.message).toContain('3개');
    expect(o.buttons).toEqual(['업데이트 후 서버 다시 시작', '취소']);
    expect(o.defaultId).toBe(1);
    expect(o.cancelId).toBe(1);
  });
});
