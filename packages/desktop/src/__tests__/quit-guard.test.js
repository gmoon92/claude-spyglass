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

describe('shouldConfirmQuit — 종료 확인 창이 기록 영향을 말한다(기획 대장 확정, 메뉴 막대 ⑦ 을 "종료"·"아이콘 닫기"로 줄였으므로)', () => {
  it('앱이 띄운 서버는 세션 수와 무관하게 묻는다(세션 0개도 — "기록이 멈춥니다")', () => {
    expect(shouldConfirmQuit({ managedMode: 'spawned', relaunching: false, count: 2 })).toBe(true);
    expect(shouldConfirmQuit({ managedMode: 'spawned', relaunching: false, count: 0 })).toBe(true);
    expect(shouldConfirmQuit({ managedMode: 'spawned', relaunching: false, count: null })).toBe(true);
  });
  it('이미 떠 있던 서버에 붙은 경우도 묻는다 — "기록은 계속됩니다"(아이콘 닫기)', () => {
    expect(shouldConfirmQuit({ managedMode: 'attached', relaunching: false, count: null })).toBe(true);
  });
  it('업데이트 재시작·서버 없음은 묻지 않는다', () => {
    // 자동 업데이트 재시작 — 설치 전에 확인 창에서 이미 물었다. 사용자가 자리에 없을 수 있어 멈추면 안 된다
    expect(shouldConfirmQuit({ managedMode: 'spawned', relaunching: true, count: 5 })).toBe(false);
    expect(shouldConfirmQuit({ managedMode: 'attached', relaunching: true, count: null })).toBe(false);
    expect(shouldConfirmQuit({ managedMode: 'none', relaunching: false, count: null })).toBe(false);
  });
});

describe('quitConfirmOptions — 모드별 문구, 기본 버튼은 취소', () => {
  it('앱이 띄운 서버 + 세션 있음: 세션이 끊긴다', () => {
    const o = quitConfirmOptions(2, 'ko', 'spawned');
    expect(o.message).toContain('2개');
    expect(o.buttons).toHaveLength(2);
    expect(o.defaultId).toBe(1);
    expect(o.cancelId).toBe(1);
  });
  it('앱이 띄운 서버 + 세션 없음·알 수 없음: 기록이 멈춘다', () => {
    for (const n of [0, null]) {
      const o = quitConfirmOptions(n, 'ko', 'spawned');
      expect(o.message).toContain('기록이 멈춥니다');
      expect(o.defaultId).toBe(1);
    }
  });
  it('외부 서버: 아이콘 닫기 — 기록은 계속된다', () => {
    const o = quitConfirmOptions(null, 'ko', 'attached');
    expect(o.title).toBe('아이콘 닫기');
    expect(o.detail).toContain('기록은 계속됩니다');
    expect(o.buttons[0]).toBe('닫기');
    expect(o.cancelId).toBe(1);
  });
  it('영어 문구에 한글이 없다', () => {
    for (const [n, m] of [[2, 'spawned'], [0, 'spawned'], [null, 'attached']]) {
      expect(JSON.stringify(quitConfirmOptions(n, 'en', m))).not.toMatch(/[가-힣]/);
    }
  });
});

describe('restartCutsSessions — [지금 업데이트] 가 프록시 세션을 끊는가', () => {
  it('붙은 brew 서버를 올리면 모드와 무관하게 끊는다', async () => {
    const { restartCutsSessions } = await import('../main/quit-guard.js');
    expect(restartCutsSessions({ formula: true, relaunch: false }, 'attached')).toBe(true);
  });
  it('앱을 다시 열 때는 앱이 띄운 서버(spawned)만 끊는다 — 이미 떠 있던 서버는 계속 돈다', async () => {
    const { restartCutsSessions } = await import('../main/quit-guard.js');
    expect(restartCutsSessions({ formula: false, relaunch: true }, 'spawned')).toBe(true);
    expect(restartCutsSessions({ formula: false, relaunch: true }, 'attached')).toBe(false);
    expect(restartCutsSessions(null, 'spawned')).toBe(false);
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
