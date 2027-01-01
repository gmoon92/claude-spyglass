/**
 * tray-wiring.test.js — 메뉴 막대 1단계의 앱 연결(소스·파일 계약 — main.js·tray.js 는 electron 에 묶여 바로 부를 수 없다).
 *
 * 단정:
 *   - 아이콘 모양마다 18px·36px(@2x) 템플릿 이미지로 있다(이름이 Template 로 끝나야 macOS 가 메뉴 막대 색에 맞춘다).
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
import { PLAIN_FACE } from '../main/window-face.js';

const root = path.resolve(import.meta.dir, '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const pngSize = (file) => { const b = readFileSync(file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

describe('아이콘 — 템플릿 이미지', () => {
  for (const shape of ['ok', 'wait', 'near']) {
    it(shape, () => {
      const dir = path.join(root, 'assets', 'tray');
      expect(pngSize(path.join(dir, `tray-${shape}Template.png`))).toEqual([18, 18]);
      expect(pngSize(path.join(dir, `tray-${shape}Template@2x.png`))).toEqual([36, 36]);
      expect(existsSync(path.join(root, '..', 'brand', `tray-${shape}.svg`))).toBe(true);
    });
  }
  it('tray.js 가 모양 이름으로 템플릿 이미지를 고른다', () => {
    expect(read('main/tray.js')).toMatch(/tray-\$\{PICTURES\[icon\]\}Template\.png/);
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
  it('다시 실행(activate·second-instance)하면 보던 화면으로 창을 연다', () => {
    expect(/app\.on\('activate', \(\) => \{([\s\S]*?)\n\}\);/.exec(main)?.[1] ?? '').toMatch(/openWindow\(\)/);
    expect(/app\.on\('second-instance', \(\) => \{([\s\S]*?)\n  \}\);/.exec(main)?.[1] ?? '').toMatch(/openWindow\(\)/);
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

describe('tray.js — 절전', () => {
  const tray = read('main/tray.js');
  it('절전 중 멈춤·깨어나면 한 번', () => {
    expect(tray).toMatch(/powerMonitor\.on\('suspend'[\s\S]*?pause\(\)/);
    expect(tray).toMatch(/powerMonitor\.on\('resume'[\s\S]*?resume\(\)/);
  });
});

describe('메뉴 막대 누르기', () => {
  const tray = read('main/tray.js');
  it('어느 쪽을 눌러도 작은 창이고 맥의 메뉴는 없다', () => {
    expect(tray).toMatch(/tray\.on\('click', toggle\)/);
    expect(tray).toMatch(/tray\.on\('right-click', toggle\)/);
    expect(tray).not.toMatch(/Menu\b/);
  });
  it('작은 창의 일은 main.js 가 그 창이 보낸 것만 듣고, 종료는 묻지 않고 앱만 끝낸다', () => {
    const main = read('main/main.js');
    const preload = read('preload/preload.cjs');
    for (const ch of ['resize', 'act']) {
      expect(preload).toContain(`ipcRenderer.send('app:menubar:${ch}'`);
      expect(main).toMatch(new RegExp(`ipcMain\\.on\\('app:menubar:${ch}'[^;]*menubarWindow\\.owns\\(event\\.sender\\.id\\)`));
    }
    expect(main).toMatch(/quit: \(\) => app\.quit\(\)/);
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

describe('연결 — 가리기·업데이트', () => {
  const main = read('main/main.js');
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

  it('업데이트 — 기존 확인 창(openUpdateDialog) 하나, 여는 동안 다시 누르면 무시', () => {
    expect(main).toMatch(/update: \(\) => \{ menubarWindow\.close\(\); openUpdateFromTray\(\)/);
    const body = /async function openUpdateFromTray\(\) \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? '';
    expect(body).toMatch(/if \(updateOpening\) return;/);
    expect(body).toMatch(/openUpdateDialog\(\)/);
    expect(body).toMatch(/finally \{\s*updateOpening = false;/);
  });
});

describe('창의 바탕', () => {
  it('시스템의 밝기를 따르고, 화면이 그려지기 전의 바탕이 웹의 바탕과 같다', () => {
    const main = read('main/main.js');
    const [dark, light] = [...readFileSync(path.join(root, '../../web/assets/css/design-tokens.css'), 'utf8').matchAll(/--win-bg: (#\w+);/g)].map((m) => m[1]);
    expect(PLAIN_FACE).toEqual({ light, dark });
    expect(main).not.toContain('themeSource');
    expect(main.match(/backgroundColor: (?:windowFace\(\)\.color\(isDark\(\)\)|plainColor\(\))/g)).toHaveLength(2);
  });
});
