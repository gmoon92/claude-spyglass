/**
 * quit-guard.test.js — 업데이트가 프록시 세션을 끊는지 판단하는 계약. 앱 종료는 묻지 않는다(5.0.2 앱은 보기 전용).
 *
 * 단정:
 *   - 서버 API(/api/proxy/active-sessions)의 count 를 읽는다. 실패·404·시간 초과·이상한 응답이면 null.
 *   - 앱 종료 확인 창은 없다 — 앱이 띄운 서버도 앱 종료와 무관하게 계속 돈다(server-process.test.js 가 실제로 확인).
 *   - [지금 업데이트] 는 서버가 다시 시작할 때만 세션이 끊긴다고 본다: brew 서버 올림, 앱 번들 서버에서 앱 다시 열기.
 */

import { describe, expect, it } from 'bun:test';
import * as quitGuard from '../main/quit-guard.js';

const { countActiveProxySessions, restartCutsSessions } = quitGuard;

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

describe('앱 종료는 묻지 않는다 — 앱은 보기 전용', () => {
  it('종료 확인 판단·문구가 없다(끊기는 세션도, 멈추는 기록도 없다)', () => {
    expect(quitGuard.shouldConfirmQuit).toBeUndefined();
    expect(quitGuard.quitConfirmOptions).toBeUndefined();
  });
});

describe('restartCutsSessions — [지금 업데이트] 가 프록시 세션을 끊는가', () => {
  it('붙은 brew 서버를 올리면 그 서버가 다시 시작해 끊는다', () => {
    expect(restartCutsSessions({ formula: true, relaunch: false }, 'brew')).toBe(true);
  });
  it('앱을 다시 열 때는 앱 번들 서버(packaged)만 끊는다 — 새 앱이 옛 버전 서버를 새 번들 서버로 바꾼다', () => {
    expect(restartCutsSessions({ formula: false, relaunch: true }, 'packaged')).toBe(true);
  });
  it('개발 서버·모르는 서버는 앱을 다시 열어도 그대로 돈다', () => {
    expect(restartCutsSessions({ formula: false, relaunch: true }, 'git')).toBe(false);
    expect(restartCutsSessions({ formula: false, relaunch: true }, null)).toBe(false);
    expect(restartCutsSessions(null, 'packaged')).toBe(false);
  });
});

describe('updateDialogOptions — 창 안 확인 창을 못 띄울 때의 확인 창 하나(4.17.0)', () => {
  const info = (n, action = 'app') => ({ version: 'v4.17.0', current: 'v4.16.0', action, activeSessions: n });
  it('버튼은 행동 이름 [지금 업데이트]/[나중에], 세션이 없으면 기본은 지금 업데이트', async () => {
    const { updateDialogOptions } = await import('../main/quit-guard.js');
    const o = updateDialogOptions(info(0), { relaunch: true }, 'ko');
    expect(o.message).toBe('새 버전 v4.17.0 로 업데이트할 수 있습니다');
    expect(o.detail).toContain('지금 v4.16.0 → v4.17.0');
    expect(o.detail).toContain('앱이 다시 열립니다');
    expect(o.detail).not.toContain('세션');
    expect(o.buttons).toEqual(['지금 업데이트', '나중에']);
    expect(o.defaultId).toBe(0);
    expect(o.cancelId).toBe(1);
  });
  it('세션이 끊기면 같은 창에 세션 수 — 버튼 이름은 그대로, 기본만 [나중에]', async () => {
    const { updateDialogOptions } = await import('../main/quit-guard.js');
    const o = updateDialogOptions(info(2), { relaunch: false }, 'ko');
    expect(o.detail).toContain('Claude 세션이 2개');
    expect(o.detail).toContain('몇 초 동안 다시 시작');
    expect(o.buttons).toEqual(['지금 업데이트', '나중에']);
    expect(o.defaultId).toBe(1);
  });
  it('DMG 직접 설치는 [다운로드 페이지 열기]', async () => {
    const { updateDialogOptions } = await import('../main/quit-guard.js');
    const o = updateDialogOptions(info(0, 'download'), { relaunch: false }, 'ko');
    expect(o.buttons).toEqual(['다운로드 페이지 열기', '나중에']);
  });
});
