/**
 * login-item.test.js — 로그인 시 시작(기획 menubar-plan.md 결정 4) 앱 쪽 API.
 *
 * 배경: 프록시 스니펫은 셸이 열릴 때 spyglass 가 떠 있어야 연결된다 — 앱을 켜기 전에 연 터미널은 끝까지 기록되지 않는다.
 *   그래서 시작하기 안내(웹)가 "Mac 을 켤 때 spyglass 도 시작할까요?" 를 한 번 묻고(기본 예), 앱은 macOS 로그인 항목만 켜고 끈다.
 *   앱 설정 키는 만들지 않는다 — 끄기는 macOS 로그인 항목에서(또는 같은 API).
 * 단정:
 *   - 패키징된 macOS 앱만 지원(개발 실행은 Electron 바이너리를 로그인 항목에 넣게 되므로 supported=false, 켜지 않는다).
 *   - getState 는 macOS 의 지금 값(openAtLogin)을 그대로 읽는다. set 은 그 값만 바꾼다.
 */

import { describe, expect, it } from 'bun:test';
import { loginItemState, setLoginItem } from '../main/login-item.js';

function fakeApp({ isPackaged = true, openAtLogin = false } = {}) {
  const calls = [];
  return {
    calls,
    isPackaged,
    getLoginItemSettings: () => ({ openAtLogin }),
    setLoginItemSettings: (o) => { calls.push(o); openAtLogin = o.openAtLogin; },
  };
}

describe('loginItemState · setLoginItem', () => {
  it('패키징된 macOS 앱 — macOS 로그인 항목 값을 읽고 바꾼다', () => {
    const app = fakeApp();
    expect(loginItemState(app, 'darwin')).toEqual({ supported: true, enabled: false });
    expect(setLoginItem(app, 'darwin', true)).toEqual({ supported: true, enabled: true });
    expect(app.calls).toEqual([{ openAtLogin: true }]);
    expect(setLoginItem(app, 'darwin', false).enabled).toBe(false);
  });

  it('개발 실행·macOS 밖에서는 지원하지 않고 바꾸지 않는다', () => {
    for (const [app, platform] of [[fakeApp({ isPackaged: false }), 'darwin'], [fakeApp(), 'linux']]) {
      expect(loginItemState(app, platform)).toEqual({ supported: false, enabled: false });
      expect(setLoginItem(app, platform, true)).toEqual({ supported: false, enabled: false });
      expect(app.calls).toEqual([]);
    }
  });

  it('켜기 값은 true 일 때만 켠다(문자열 등은 끔)', () => {
    const app = fakeApp({ openAtLogin: true });
    setLoginItem(app, 'darwin', 'yes');
    expect(app.calls).toEqual([{ openAtLogin: false }]);
  });
});
