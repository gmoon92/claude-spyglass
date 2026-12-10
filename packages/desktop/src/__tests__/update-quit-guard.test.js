/**
 * update-quit-guard.test.js — 종료 중·개발 실행에서는 brew 업데이트를 돌리지 않는다(4.16.2).
 *
 * 버그 1(ops 실측): "업데이트 후 다시 시작 / 취소" 확인 창이 열린 채 앱이 종료 요청(SIGTERM·⌘Q → before-quit)을 받으면
 *   brew upgrade 가 진행됐다(로그: active-sessions → upgradeWithBrew CALLED).
 *   근거(Electron message_box_mac.mm ShowMessageBoxForNSWindow): 부모 창 없이 띄운 확인 창은 `[alert runModal]` 의
 *   반환값을 그대로 response 로 넘기고(시트 경로의 "음수면 cancelId" 보정 없음), 버튼 tag 는 순번이다. AppKit 의
 *   NSModalResponseCancel 은 0 이라, 사용자가 누르지 않고 모달이 끝나면 첫 버튼(= 업데이트 후 다시 시작)과 구별되지 않는다.
 *   → response 만 믿지 않고, 종료 요청이 들어왔으면 확인 뒤에도 진행하지 않는다.
 * 버그 2(ops 확인): Caskroom/spyglass-app 이 있는 머신에서는 개발 실행(electron ., 패키징 안 됨)도 isBrewInstall()=true 라
 *   알림을 누르면 진짜 `brew upgrade --cask` 가 돌았다. → 패키징된 앱만 brew 로 업데이트·서버 맞추기를 한다.
 *
 * electron·brew·업데이트 출처는 모듈 mock(화면에 아무것도 띄우지 않는다).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';

const calls = { upgrade: 0, serverUpgrade: 0, external: 0 };
const electronApp = { isPackaged: true, getVersion: () => '4.16.0', getLocale: () => 'ko', on() {}, relaunch() {}, quit() {} };
mock.module('electron', () => ({
  app: electronApp,
  dialog: { showMessageBox: async () => ({ response: 1 }) },
  Notification: { isSupported: () => false },
  shell: { openExternal: async () => { calls.external++; } },
}));

// mock.module 은 같은 bun 프로세스의 다른 테스트 파일에도 걸린다 — 이 파일이 도는 동안(active)만 가짜를 쓰고,
//   그 밖에는 진짜 함수로 넘긴다(brew-upgrade.test.js 등이 진짜를 본다). 진짜 brew 는 이 파일에서 절대 돌지 않는다.
let active = false;
const real = { ...(await import('../main/brew-upgrade.js')) };
mock.module(import.meta.resolve('../main/brew-upgrade.js'), () => ({
  ...real,
  isBrewInstall: (...a) => (active ? true : real.isBrewInstall(...a)),
  upgradeWithBrew: async (...a) => (active ? (calls.upgrade++, { ok: false, output: '' }) : real.upgradeWithBrew(...a)),
  upgradeServerWithBrew: async (...a) => (active ? (calls.serverUpgrade++, { ok: true, output: '' }) : real.upgradeServerWithBrew(...a)),
  fetchTapCaskVersion: async (...a) => (active ? { ok: true, version: '4.17.0' } : real.fetchTapCaskVersion(...a)),
}));

// 최신 버전 출처 — 서버 주소 없이(null) 시작하므로 update-source 가 GitHub releases/latest 에 HEAD 로 묻는다.
//   이 파일 동안만 전역 fetch 를 302 Location 응답으로 바꾼다(네트워크 없음).
const realFetch = globalThis.fetch;
beforeAll(() => {
  active = true;
  globalThis.fetch = async () => new Response(null, { status: 302, headers: { location: 'https://github.com/gmoon92/claude-spyglass/releases/tag/v4.17.0' } });
});
afterAll(() => {
  active = false;
  globalThis.fetch = realFetch;
});

const updater = await import('../main/auto-updater.js');

/** 확인 창 — 사용자가 누르기 전에 앱 종료가 들어와 모달이 0(NSModalResponseCancel)으로 끝난 상황. */
let confirm = async () => true;
// 가짜(active·fetch)를 켠 뒤에 시작한다 — 시작 직후 확인이 진짜 네트워크·brew 에 닿지 않게.
beforeAll(async () => {
  updater.startAutoUpdate(null, { confirmRestart: (v) => confirm(v) });
  await new Promise((r) => setTimeout(r, 0));
});

beforeEach(async () => {
  calls.upgrade = 0; calls.serverUpgrade = 0; calls.external = 0;
  electronApp.isPackaged = true;
  updater.setQuitting(false);
  updater.updateOffer.set(null);
  updater.serverUpgradeOffer.set(null);
  confirm = async () => true;
});

describe('확인 창이 열린 채 종료 요청', () => {
  it('확인이 진행(0)으로 끝나도 그 사이 종료 요청이 들어왔으면 brew upgrade 를 하지 않는다', async () => {
    await updater.checkForUpdates();
    expect(updater.updateOffer.get()?.version).toBe('4.17.0');
    confirm = async () => { updater.setQuitting(true); return true; }; // before-quit 가 확인 창이 열린 동안 들어옴
    await updater.applyUpdate();
    expect(calls.upgrade).toBe(0);
  });

  it('이미 종료 중이면 확인 창도 띄우지 않고 멈춘다', async () => {
    await updater.checkForUpdates();
    let asked = 0;
    confirm = async () => { asked++; return true; };
    updater.setQuitting(true);
    await updater.applyUpdate();
    expect(asked).toBe(0);
    expect(calls.upgrade).toBe(0);
  });

  it('종료 요청이 없으면 그대로 진행한다(사용자가 누른 업데이트)', async () => {
    await updater.checkForUpdates();
    await updater.applyUpdate();
    expect(calls.upgrade).toBe(1);
  });

  it('서버 맞추기도 같다 — 확인 사이 종료 요청이면 brew upgrade·services restart 를 하지 않는다', async () => {
    updater.offerServerUpgrade({ version: '4.15.0', channel: 'brew' }, {
      confirm: async () => { updater.setQuitting(true); return true; },
    });
    await updater.applyServerUpgrade();
    expect(calls.serverUpgrade).toBe(0);
  });
});

describe('개발 실행(패키징 안 된 앱)', () => {
  it('Caskroom 이 있어도 brew 업데이트를 제안·실행하지 않는다', async () => {
    electronApp.isPackaged = false;
    await updater.checkForUpdates();
    expect(updater.updateOffer.get()).toBeNull();
    await updater.applyUpdate();
    expect(calls.upgrade).toBe(0);
  });

  it('주기 확인은 조용히 넘어가고, 메뉴 확인은 릴리스 페이지만 연다', async () => {
    electronApp.isPackaged = false;
    await updater.checkForUpdates();
    expect(calls.external).toBe(0);
    await updater.checkForUpdates({ interactive: true });
    expect(calls.external).toBe(1);
    expect(calls.upgrade).toBe(0);
  });

  it('brew services 서버 맞추기도 제안하지 않는다', async () => {
    electronApp.isPackaged = false;
    updater.offerServerUpgrade({ version: '4.15.0', channel: 'brew' }, { confirm: async () => true });
    expect(updater.serverUpgradeOffer.get()).toBeNull();
    await updater.applyServerUpgrade();
    expect(calls.serverUpgrade).toBe(0);
  });
});

describe('main.js before-quit 계약(소스 — electron 에 묶여 바로 부를 수 없다)', () => {
  const { readFileSync } = require('node:fs');
  const main = readFileSync(new URL('../main/main.js', import.meta.url), 'utf8');
  const handler = /app\.on\('before-quit', async \(event\) => \{([\s\S]*?)\n\}\);/.exec(main)?.[1] ?? '';
  it('종료 요청이 오면 맨 먼저 종료 표시를 켠다(업데이트 확인 창보다 먼저)', () => {
    expect(handler.indexOf('setQuitting(true)')).toBeGreaterThanOrEqual(0);
    expect(handler.indexOf('setQuitting(true)')).toBeLessThan(handler.indexOf('if (shuttingDown)'));
  });
  it('사용자가 종료 확인을 취소하면 종료 표시를 끈다', () => {
    expect(handler).toMatch(/if \(response !== 0\) \{ setQuitting\(false\); return; \}/);
  });
});
