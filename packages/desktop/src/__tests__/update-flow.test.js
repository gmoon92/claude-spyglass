/**
 * update-flow.test.js — 데스크톱 업데이트 흐름(4.17.0): 제안 하나 → 창 안 확인 창 → [지금 업데이트] 면 끝까지.
 *
 * 새 버전이 있으면 "업데이트가 있습니다" 확인 창. [나중에] = 배지 "업데이트 있음" 유지,
 *   [지금 업데이트] = 설치하고 자동으로 다시 시작. 중간 상태("설치됨 · 재시작 필요")를 보이지 않는다. 확인 없이 꺼지면 안 된다.
 *   계약: packages/types/src/update.ts.
 *
 * 단정:
 *   - 앱 업데이트와 붙은 brew services 서버 맞추기는 제안 하나다. [지금 업데이트] 는 cask → formula → 다시 시작을 한 번에.
 *   - 알림·메뉴·"업데이트 확인…" 은 창 안 확인 창을 연다(IPC update:open-dialog). macOS 대화상자는 창 안 확인 창을
 *     띄울 수 없을 때만(서버 시작 실패 창·옛 화면) — 그때도 확인은 한 번(세션 수를 같은 창에).
 *   - 알림은 앱이 뒤에 있거나 창 안 확인 창을 못 띄울 때만, 버전마다 한 번(결정 8).
 *   - 실패는 state 'failed' + 이유·출력 끝. 창 안이면 macOS 창을 띄우지 않는다.
 *   - 디스크 번들이 이미 새 버전이면(M4) 다시 시작만. DMG 는 다운로드 페이지. tap 미반영은 보이지 않는다(M7).
 *   - 종료 요청 중(4.16.2): 확인 창이 사용자 클릭 없이 0 으로 끝나도 진행하지 않는다 — 부모 창 없는 macOS 확인 창은
 *     runModal 반환값을 그대로 response 로 넘기고 NSModalResponseCancel 이 0 이라 첫 버튼과 구별되지 않는다
 *     (Electron shell/browser/ui/message_box_mac.mm).
 *   - 개발 실행(패키징 안 됨)은 brew 를 건드리지 않는다(4.16.2).
 *
 * electron·brew 는 모듈 mock, 네트워크는 전역 fetch 대체 — 화면에 아무것도 띄우지 않고 brew 도 돌리지 않는다.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ── 가짜 앱 번들(디스크 버전) — bundleVersionOnDisk 는 process.execPath/../Info.plist 를 읽는다.
const BUNDLE = mkdtempSync(path.join(tmpdir(), 'spyglass-update-flow-'));
mkdirSync(path.join(BUNDLE, 'Contents', 'MacOS'), { recursive: true });
const setDiskVersion = (v) => writeFileSync(path.join(BUNDLE, 'Contents', 'Info.plist'),
  `<plist><dict><key>CFBundleShortVersionString</key>\n<string>${v}</string></dict></plist>`);

const RUNNING = '4.16.0';
const calls = { cask: 0, formula: 0, external: [], relaunch: 0, dialogs: [], notes: [], order: [] };
const electronApp = { isPackaged: true, getVersion: () => RUNNING, getPreferredSystemLanguages: () => ['ko-KR'], on() {}, relaunch() { calls.relaunch++; calls.order.push('relaunch'); }, quit() {} };
let dialogImpl = async () => ({ response: 1 });
class FakeNotification {
  static isSupported() { return true; }
  constructor(o) { this.o = o; }
  on(ev, fn) { if (ev === 'click') this.click = fn; }
  show() { calls.notes.push(this); }
}
mock.module('electron', () => ({
  app: electronApp,
  dialog: { showMessageBox: async (o) => { calls.dialogs.push(o); return dialogImpl(o); } },
  Notification: FakeNotification,
  shell: { openExternal: async (u) => { calls.external.push(u); } },
}));

// mock.module 은 같은 bun 프로세스의 다른 테스트 파일에도 걸린다 — 이 파일이 도는 동안(active)만 가짜를 쓰고,
//   그 밖에는 진짜 함수로 넘긴다(brew-upgrade.test.js 등이 진짜를 본다). 진짜 brew 는 이 파일에서 절대 돌지 않는다.
let active = false;
const brew = { installed: true, tap: '4.17.0', cask: { ok: true, output: 'cask ok', installs: null }, formula: { ok: true, output: 'formula ok' } };
const real = { ...(await import('../main/brew-upgrade.js')) };
mock.module(import.meta.resolve('../main/brew-upgrade.js'), () => ({
  ...real,
  isBrewInstall: (...a) => (active ? brew.installed : real.isBrewInstall(...a)),
  upgradeWithBrew: async (...a) => {
    if (!active) return real.upgradeWithBrew(...a);
    calls.cask++; calls.order.push('cask');
    if (brew.cask.ok && brew.cask.installs) setDiskVersion(brew.cask.installs); // brew 가 번들을 바꾼다
    return { ok: brew.cask.ok, output: brew.cask.output };
  },
  upgradeServerWithBrew: async (...a) => {
    if (!active) return real.upgradeServerWithBrew(...a);
    calls.formula++; calls.order.push('formula');
    return { ok: brew.formula.ok, output: brew.formula.output };
  },
  fetchTapCaskVersion: async (...a) => (active ? { ok: true, version: brew.tap } : real.fetchTapCaskVersion(...a)),
}));

// 최신 버전 출처 — 서버 주소 없이(null) 시작하므로 update-source 가 GitHub releases/latest 에 HEAD 로 묻는다.
let latestTag = 'v4.17.0';
const realFetch = globalThis.fetch;
const realExecPath = process.execPath;
beforeAll(() => {
  active = true;
  process.execPath = path.join(BUNDLE, 'Contents', 'MacOS', 'Claude Spyglass');
  globalThis.fetch = async () => new Response(null, { status: 302, headers: { location: `https://github.com/gmoon92/claude-spyglass/releases/tag/${latestTag}` } });
});
afterAll(() => {
  active = false;
  globalThis.fetch = realFetch;
  process.execPath = realExecPath;
  rmSync(BUNDLE, { recursive: true, force: true });
});

const updater = await import('../main/auto-updater.js');

// 창·세션 쪽(main.js 가 넣는 ui) — 테스트가 상황마다 바꾼다.
const ui = { inWindow: true, knowsFound: true, found: [], foreground: false, sessions: 0, opened: 0, restarted: 0, sessionPlans: [] };
beforeAll(async () => {
  updater.startAutoUpdate(null, {
    ui: {
      inWindow: () => ui.inWindow,
      openInWindow: () => { if (!ui.inWindow) return false; ui.opened++; return true; },
      showFoundInWindow: async (found) => { if (!ui.inWindow || !ui.knowsFound) return false; ui.found.push(found); return true; },
      isForeground: () => ui.foreground,
      activeSessions: async (plan) => { ui.sessionPlans.push(plan); return ui.sessions; },
      onServerRestarted: async () => { ui.restarted++; calls.order.push('reload'); },
    },
  });
  await new Promise((r) => setTimeout(r, 0));
});

beforeEach(() => {
  Object.assign(calls, { cask: 0, formula: 0, external: [], relaunch: 0, dialogs: [], notes: [], order: [] });
  Object.assign(ui, { inWindow: true, knowsFound: true, found: [], foreground: false, sessions: 0, opened: 0, restarted: 0, sessionPlans: [] });
  Object.assign(brew, { installed: true, tap: '4.17.0', cask: { ok: true, output: 'cask ok', installs: null }, formula: { ok: true, output: 'formula ok' } });
  electronApp.isPackaged = true;
  dialogImpl = async () => ({ response: 1 });
  latestTag = 'v4.17.0';
  setDiskVersion(RUNNING);
  updater.setQuitting(false);
  updater.updateOffer.set(null);
  updater.updateOffer.setServer(null);
  updater.updateOffer.setFailure(null);
  updater.updateOffer.setPhase(null);
  updater.updateOffer.setBlocked(null);
});

const state = () => updater.updateOffer.rendererState();

describe('제안 하나 — 알림·메뉴는 창 안 확인 창을 연다', () => {
  it('새 버전을 찾으면 available · action app 하나, 앱이 뒤에 있으면 알림 한 번(다음 확인에서 다시 안 뜸)', async () => {
    latestTag = 'v4.17.1'; brew.tap = '4.17.1';
    await updater.checkForUpdates();
    expect(state()).toMatchObject({ state: 'available', version: 'v4.17.1', current: 'v4.16.0', action: 'app' });
    expect(calls.notes).toHaveLength(1);
    expect(calls.notes[0].o.title).toBe('Claude Spyglass 업데이트 있음');
    await updater.checkForUpdates();
    expect(calls.notes).toHaveLength(1);
    expect(calls.cask).toBe(0); // 제안만 — 설치하지 않는다
  });

  it('앱이 앞에 있고 창 안 확인 창을 쓸 수 있으면 알림 없이 화면에 맡긴다', async () => {
    latestTag = 'v4.17.2'; brew.tap = '4.17.2'; ui.foreground = true;
    await updater.checkForUpdates();
    expect(state().state).toBe('available');
    expect(calls.notes).toHaveLength(0);
  });

  it('알림을 누르면 창 안 확인 창을 연다 — macOS 대화상자도 설치도 없다', async () => {
    latestTag = 'v4.17.3'; brew.tap = '4.17.3';
    await updater.checkForUpdates();
    await calls.notes[0].click();
    expect(ui.opened).toBe(1);
    expect(calls.dialogs).toHaveLength(0);
    expect(calls.cask).toBe(0);
  });

  it('창 안 확인 창을 못 띄우면 macOS 확인 창 한 번 — 세션 수를 같은 창에, [나중에] 면 아무것도 하지 않는다', async () => {
    ui.inWindow = false; ui.sessions = 2;
    await updater.checkForUpdates();
    await updater.openUpdateDialog();
    expect(calls.dialogs).toHaveLength(1);
    const d = calls.dialogs[0];
    expect(d.message).toBe('새 버전 v4.17.0 로 업데이트할 수 있습니다');
    expect(d.detail).toContain('지금 v4.16.0 → v4.17.0');
    expect(d.detail).toContain('답하고 있는 대화가 2개');
    expect(d.buttons).toEqual(['지금 업데이트', '나중에']);
    expect(d.cancelId).toBe(1);
    expect(calls.cask).toBe(0);
    expect(state().activeSessions).toBe(2);
  });

  it('macOS 확인 창에서 [지금 업데이트] 면 두 번 묻지 않고 설치한다', async () => {
    ui.inWindow = false; ui.sessions = 2; brew.cask.installs = '4.17.0';
    dialogImpl = async () => ({ response: 0 });
    await updater.checkForUpdates();
    await updater.openUpdateDialog();
    expect(calls.dialogs).toHaveLength(1);
    expect(calls.cask).toBe(1);
    expect(calls.relaunch).toBe(1);
  });

  it('메뉴 "업데이트 확인…" 으로 새 버전을 찾으면 같은 창 안 확인 창', async () => {
    await updater.checkForUpdates({ interactive: true });
    expect(ui.opened).toBe(1);
    expect(calls.dialogs).toHaveLength(0);
  });

  const FOUND = [
    ['최신', () => { latestTag = `v${RUNNING}`; }, { kind: 'latest', version: RUNNING }],
    ['아직 설치할 수 없음', () => { latestTag = 'v4.17.6'; }, { kind: 'not-ready', version: '4.17.6' }],
    ['확인 실패', () => { latestTag = null; }, { kind: 'failed', version: null }],
  ];
  for (const [name, arrange, found] of FOUND) {
    it(`메뉴 "업데이트 확인…" 의 결과(${name})는 창 안에서, 창이 없거나 옛 화면이면 macOS 대화상자로`, async () => {
      arrange();
      await updater.checkForUpdates({ interactive: true });
      expect(ui.found).toEqual([found]);
      expect(calls.dialogs).toHaveLength(0);
      ui.knowsFound = false;
      await updater.checkForUpdates({ interactive: true });
      expect(calls.dialogs).toHaveLength(1);
      await updater.checkForUpdates();
      expect(calls.dialogs).toHaveLength(1);
    });
  }
});

describe('[지금 업데이트] — 필요한 일을 끝까지', () => {
  it('앱 설치 → 다시 시작. 붙은 brew 서버가 옛 버전이면 함께 올린다(cask → formula → 다시 시작)', async () => {
    brew.cask.installs = '4.17.0';
    updater.setBrewServer({ version: '4.16.0', channel: 'brew' });
    await updater.checkForUpdates();
    const phases = [];
    const off = updater.updateOffer.subscribe((s) => phases.push(s.phase));
    await updater.applyUpdate();
    off();
    expect(calls.order).toEqual(['cask', 'formula', 'relaunch']);
    expect(phases).toContain('install');
    expect(phases.at(-1)).toBe('restart');
  });

  it('앱은 최신이고 붙은 brew 서버만 옛 버전이면 서버만 — 앱은 다시 열지 않고 화면을 다시 불러온다', async () => {
    latestTag = 'v4.16.0';
    updater.setBrewServer({ version: '4.15.0', channel: 'brew' });
    await updater.checkForUpdates();
    expect(state()).toMatchObject({ state: 'available', version: 'v4.16.0', current: 'v4.15.0' });
    await updater.applyUpdate();
    expect(calls.order).toEqual(['formula', 'reload']);
    expect(calls.relaunch).toBe(0);
    expect(state().state).toBe('none');
  });

  it('git·packaged 서버는 서버 맞추기 대상이 아니다', () => {
    updater.setBrewServer({ version: '4.15.0', channel: 'git' });
    expect(updater.updateOffer.plan()).toBeNull();
  });

  it('brew 가 실패하면 failed · brew-failed · 출력 끝 — 창 안이면 macOS 창을 띄우지 않는다', async () => {
    brew.cask = { ok: false, output: 'Error: permission denied', installs: null };
    await updater.checkForUpdates();
    await updater.applyUpdate();
    expect(state()).toMatchObject({ state: 'failed', phase: null, failure: { reason: 'brew-failed', log: ['Error: permission denied'] } });
    expect(calls.dialogs).toHaveLength(0);
    expect(calls.relaunch).toBe(0);
  });

  it('창 안 확인 창이 없으면 실패를 macOS 창으로 — 지금 버전은 그대로 쓸 수 있다는 말과 명령', async () => {
    ui.inWindow = false;
    brew.cask = { ok: false, output: 'Error: x', installs: null };
    await updater.checkForUpdates();
    await updater.applyUpdate();
    expect(calls.dialogs).toHaveLength(1);
    expect(calls.dialogs[0].detail).toContain('지금 버전(v4.16.0)은 그대로 쓸 수 있습니다.');
    expect(calls.dialogs[0].detail).toContain('brew upgrade --cask gmoon92/spyglass/spyglass-app');
  });

  it('다시 시도하면 실패를 지우고 다시 진행한다', async () => {
    brew.cask = { ok: false, output: 'Error: x', installs: null };
    await updater.checkForUpdates();
    await updater.applyUpdate();
    brew.cask = { ok: true, output: '', installs: '4.17.0' };
    await updater.applyUpdate();
    expect(calls.relaunch).toBe(1);
  });

  it('디스크 번들이 이미 새 버전이면(터미널 brew upgrade, M4) 같은 available · pending installed — brew 없이 다시 시작만', async () => {
    latestTag = 'v4.17.0';
    setDiskVersion('4.17.0');
    await updater.checkForUpdates();
    expect(state()).toMatchObject({ state: 'available', version: 'v4.17.0', pending: 'installed', action: 'app' });
    await updater.applyUpdate();
    expect(calls.cask).toBe(0);
    expect(calls.relaunch).toBe(1);
  });

  it('DMG 직접 설치 — action download, 알림은 버전마다 한 번(15분 확인마다 쌓이지 않음), 누르면 다운로드 페이지', async () => {
    brew.installed = false; latestTag = 'v4.17.4';
    await updater.checkForUpdates();
    await updater.checkForUpdates();
    expect(calls.notes).toHaveLength(1);
    expect(state()).toMatchObject({ action: 'download', downloadUrl: 'https://github.com/gmoon92/claude-spyglass/releases/tag/v4.17.4' });
    await updater.applyUpdate();
    expect(calls.external).toEqual(['https://github.com/gmoon92/claude-spyglass/releases/tag/v4.17.4']);
    expect(calls.cask).toBe(0);
  });

  it('tap 이 아직 모르면 보이지 않는다(none + blocked) — 알림도 없다', async () => {
    latestTag = 'v4.17.5'; brew.tap = '4.17.0';
    await updater.checkForUpdates();
    expect(state()).toMatchObject({ state: 'none', blocked: 'tap-not-ready' });
    expect(calls.notes).toHaveLength(0);
  });
});

describe('확인 창이 열린 채 종료 요청(4.16.2)', () => {
  it('macOS 확인 창이 진행(0)으로 끝나도 그 사이 종료 요청이 들어왔으면 brew 를 돌리지 않는다', async () => {
    ui.inWindow = false;
    await updater.checkForUpdates();
    dialogImpl = async () => { updater.setQuitting(true); return { response: 0 }; }; // before-quit 가 창이 열린 동안 들어옴
    await updater.openUpdateDialog();
    expect(calls.cask).toBe(0);
  });

  it('이미 종료 중이면 확인 창을 열지 않고, 설치도 하지 않는다', async () => {
    await updater.checkForUpdates();
    updater.setQuitting(true);
    await updater.openUpdateDialog();
    await updater.applyUpdate();
    expect(ui.opened).toBe(0);
    expect(calls.dialogs).toHaveLength(0);
    expect(calls.cask).toBe(0);
  });
});

describe('개발 실행(패키징 안 된 앱, 4.16.2)', () => {
  it('Caskroom 이 있어도 brew 업데이트를 제안·실행하지 않는다', async () => {
    electronApp.isPackaged = false;
    await updater.checkForUpdates();
    expect(updater.updateOffer.plan()).toBeNull();
    await updater.applyUpdate();
    expect(calls.cask).toBe(0);
  });

  it('주기 확인은 조용히 넘어가고, 메뉴 확인은 릴리스 페이지만 연다', async () => {
    electronApp.isPackaged = false;
    await updater.checkForUpdates();
    expect(calls.external).toHaveLength(0);
    await updater.checkForUpdates({ interactive: true });
    expect(calls.external).toHaveLength(1);
    expect(calls.cask).toBe(0);
  });

  it('붙은 brew services 서버 맞추기도 제안하지 않는다', () => {
    electronApp.isPackaged = false;
    updater.setBrewServer({ version: '4.15.0', channel: 'brew' });
    expect(updater.updateOffer.plan()).toBeNull();
  });

  it('디스크 번들 버전(개발 실행이면 Electron 자체 버전)으로 다시 시작을 제안하지 않는다', async () => {
    electronApp.isPackaged = false;
    setDiskVersion('42.0.0');
    await updater.checkForUpdates();
    expect(updater.updateOffer.plan()).toBeNull();
  });
});

describe('main.js before-quit 계약(소스 — electron 에 묶여 바로 부를 수 없다)', () => {
  const { readFileSync } = require('node:fs');
  const main = readFileSync(new URL('../main/main.js', import.meta.url), 'utf8');
  const handler = /app\.on\('before-quit', \(\) => \{([\s\S]*?)\n\}\);/.exec(main)?.[1] ?? '';
  it('종료 요청이 오면 종료 표시를 켠다(업데이트 확인 창이 열려 있어도 brew 를 돌리지 않게)', () => {
    expect(handler).toContain('setQuitting(true)');
  });
  it('앱은 보기 전용 — 종료를 막지도, 묻지도, 서버를 끄지도 않는다', () => {
    expect(handler).not.toMatch(/preventDefault|showMessageBox|shutdownServer|stopChild/);
    expect(main).not.toMatch(/shutdownServer|shouldConfirmQuit|quitConfirmOptions/);
  });
});
