/**
 * tray-wiring.test.js — 메뉴 막대 1단계의 앱 연결(소스·파일 계약 — main.js·tray.js 는 electron 에 묶여 바로 부를 수 없다).
 *
 * 단정:
 *   - 아이콘 4모양이 16px·32px(@2x) 템플릿 이미지로 있다(이름이 Template 로 끝나야 macOS 가 메뉴 막대 색에 맞춘다).
 *   - 창을 닫아도 앱은 남는다(macOS 에서 window-all-closed 가 종료하지 않음). Dock 은 창이 있을 때만 — 창을 만들 때 보이고,
 *     모든 창이 닫히면 숨긴다(dock-sync 로 1초 묶기).
 *   - Finder·Spotlight 로 다시 실행(activate·second-instance)하면 창이 열린다 — 아이콘이 가려졌을 때의 대체 진입점.
 *   - 메뉴 ⑦ 종료는 app.quit() — 기존 before-quit(활성 세션 확인, quit-guard)을 그대로 거친다.
 *   - 앱이 띄운 서버가 앱 모르게 끝나면 메뉴 막대가 안다(server-process onManagedExit → tray serverExited).
 *   - 절전 중에는 확인을 멈추고 깨어나면 한 번(powerMonitor suspend/resume).
 *   - 로그인 시 시작은 앱 쪽 API(IPC app:login-item:get·set)만 — 묻는 화면은 웹 시작하기 안내.
 */

import { describe, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dir, '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const pngSize = (file) => { const b = readFileSync(file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

describe('아이콘 — 템플릿 이미지 4모양', () => {
  for (const shape of ['pending', 'offline', 'warning', 'normal']) {
    it(shape, () => {
      const dir = path.join(root, 'assets', 'tray');
      expect(pngSize(path.join(dir, `tray-${shape}Template.png`))).toEqual([16, 16]);
      expect(pngSize(path.join(dir, `tray-${shape}Template@2x.png`))).toEqual([32, 32]);
      expect(existsSync(path.join(dir, `${shape}.svg`))).toBe(true);
    });
  }
  it('tray.js 가 모양 이름으로 템플릿 이미지를 고른다', () => {
    expect(read('main/tray.js')).toMatch(/tray-\$\{shape\}Template\.png/);
  });
});

describe('main.js — 상주·Dock·재진입·종료', () => {
  const main = read('main/main.js');
  it('macOS 에서는 창을 모두 닫아도 종료하지 않고 Dock 만 숨긴다', () => {
    const body = /app\.on\('window-all-closed', \(\) => \{([\s\S]*?)\n\}\);/.exec(main)?.[1] ?? '';
    expect(body).toMatch(/if \(process\.platform !== 'darwin'\) app\.quit\(\)/);
    expect(body).toMatch(/dockSync\?\.set\(false\)/);
  });
  it('창을 만들면 Dock 을 보인다', () => {
    const body = /function createMainWindow\(\) \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? '';
    expect(body).toMatch(/dockSync\?\.set\(true\)/);
  });
  it('다시 실행(activate·second-instance)하면 창을 연다', () => {
    expect(/app\.on\('activate', \(\) => \{([\s\S]*?)\n\}\);/.exec(main)?.[1] ?? '').toMatch(/openWindow\('\/'\)/);
    expect(/app\.on\('second-instance', \(\) => \{([\s\S]*?)\n  \}\);/.exec(main)?.[1] ?? '').toMatch(/openWindow\('\/'\)/);
  });
  it('메뉴 막대를 시작하고, 앱이 띄운 서버의 종료를 알린다', () => {
    expect(main).toMatch(/startTray\(/);
    expect(main).toMatch(/onManagedExit\(/);
  });
  it('로그인 시 시작 IPC', () => {
    expect(main).toContain("ipcMain.handle('app:login-item:get'");
    expect(main).toContain("ipcMain.handle('app:login-item:set'");
    const preload = read('preload/preload.cjs');
    expect(preload).toContain("'app:login-item:get'");
    expect(preload).toContain("'app:login-item:set'");
  });
});

describe('tray.js — 종료·절전·열린 메뉴', () => {
  const tray = read('main/tray.js');
  it('⑦ 종료는 기존 종료 확인을 거치는 app.quit()', () => {
    expect(tray).toMatch(/case 'quit':[\s\S]*?app\.quit\(\)/);
  });
  it('절전 중 멈춤·깨어나면 한 번', () => {
    expect(tray).toMatch(/powerMonitor\.on\('suspend'[\s\S]*?pause\(\)/);
    expect(tray).toMatch(/powerMonitor\.on\('resume'[\s\S]*?resume\(\)/);
  });
  it('메뉴가 열려 있는 동안 다시 그리지 않는다(줄 순서 고정)', () => {
    expect(tray).toMatch(/menu-will-show/);
    expect(tray).toMatch(/menu-will-close/);
  });
});

describe('server-process — 앱 모르게 끝난 서버를 알린다', () => {
  it('자식이 앱의 종료 요청 없이 끝나면 onManagedExit 구독자에 알린다', () => {
    const sp = read('main/server-process.js');
    expect(sp).toMatch(/export function onManagedExit\(/);
    const exitHandler = /child\.on\('exit', \(code, signal\) => \{([\s\S]*?)\n  \}\);/.exec(sp)?.[1] ?? '';
    expect(exitHandler).toMatch(/managedExitListeners/);
  });
});

describe('2·3단계 연결 — 가리기·옆 글자·업데이트', () => {
  const main = read('main/main.js');
  const tray = read('main/tray.js');
  const preload = read('preload/preload.cjs');

  it('preload 가 화면의 가리기 표시(<html data-privacy-mask>)를 지켜보다 메인에 알린다 — 웹 코드는 그대로', () => {
    expect(preload).toContain("'data-privacy-mask'");
    expect(preload).toMatch(/MutationObserver/);
    expect(preload).toContain("ipcRenderer.send('app:privacy-mask'");
    expect(main).toContain("ipcMain.on('app:privacy-mask'");
  });

  it('가리기 상태를 모르면(이번 실행에서 창을 연 적 없음) 가린 것으로 본다', () => {
    expect(main).toMatch(/isMasked: \(\) => privacyMask \?\? true/);
  });

  it('아이콘 옆 글자는 setTitle 로', () => {
    expect(tray).toMatch(/tray\.setTitle\(/);
    expect(tray).toMatch(/trayBesideText\(/);
  });

  it('⑤ 업데이트 — 기존 확인 창(openUpdateDialog) 하나, 여는 동안 다시 누르면 무시', () => {
    expect(tray).toMatch(/case 'update':[\s\S]*?ctx\.actions\.openUpdate\(\)/);
    const body = /async function openUpdateFromTray\(\) \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? '';
    expect(body).toMatch(/if \(updateOpening\) return;/);
    expect(body).toMatch(/openUpdateDialog\(\)/);
    expect(body).toMatch(/finally \{\s*updateOpening = false;/);
  });

  it('세부 확인은 활성 세션이 있을 때만 컨텍스트·연속 실패를 부른다', () => {
    const body = /async function checkDetail\(\) \{([\s\S]*?)\n  \}/.exec(tray)?.[1] ?? '';
    expect(body).toContain('/api/sessions/active');
    expect(body).toMatch(/ids\.length > 0[\s\S]*?\/api\/sessions\/context/);
    expect(body).toContain('/api/usage/limits');
  });
});

describe('메뉴 막대 문구는 desktop-text.js 한 곳에', () => {
  it('tray-state.js 코드(주석 제외)에는 화면 글자 조합(구분 기호 — ·)이 없다', () => {
    const code = read('main/tray-state.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/[—·]/);
  });
});

describe('수정 시안·상태 점 연결', () => {
  const tray = read('main/tray.js');
  it('주의·끊김 색 점 이미지가 밝은·어두운 막대 두 벌, 16px·32px 로 있다', () => {
    const dir = path.join(root, 'assets', 'tray');
    for (const shape of ['warning', 'offline']) {
      for (const look of ['light', 'dark']) {
        expect(pngSize(path.join(dir, `tray-${shape}-${look}.png`))).toEqual([16, 16]);
        expect(pngSize(path.join(dir, `tray-${shape}-${look}@2x.png`))).toEqual([32, 32]);
      }
    }
  });
  it('메뉴가 열린(눌린) 동안은 흑백 템플릿, 외관이 바뀌면 다시 그린다', () => {
    expect(tray).toMatch(/tray\.setPressedImage\(pressedIconFor\(/);
    expect(tray).toMatch(/nativeTheme\.on\('updated'/);
    expect(tray).toMatch(/getUserDefault\('AppleInterfaceStyle'/);
  });
  it('메뉴 줄은 menuItemText 로 label·sublabel', () => {
    expect(tray).toMatch(/\.\.\.menuItemText\(r, \{ sublabel: SUBLABEL, locale \}\)/);
  });
});
