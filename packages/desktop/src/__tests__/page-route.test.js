/**
 * page-route.test.js — 메뉴 막대로 화면을 열 때 떠 있는 화면은 다시 불러오지 않는다.
 *
 * 단정: 알린 화면에는 주소를 보내고 true. 알리지 않은 옛 화면·불러오는 중·죽은 화면·다른 서버 주소면 보내지 않고 false.
 *   preload 는 등록하면 알리고, 해제하면 거둔다. main.js openWindow 는 false 일 때만 loadURL 한다.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPageRoutes } from '../main/page-route.js';

const ORIGIN = 'http://127.0.0.1:4527';
const page = (over = {}) => {
  const sent = [];
  return {
    id: 7, sent,
    getURL: () => `${ORIGIN}/docs`, isLoadingMainFrame: () => false, isCrashed: () => false,
    send: (...args) => sent.push(args),
    ...over,
  };
};
const routesFor = (contents, origin = ORIGIN) => {
  const routes = createPageRoutes({ getServerOrigin: () => origin });
  routes.setReady(contents.id, true);
  return routes;
};

describe('createPageRoutes', () => {
  it('알린 화면에는 주소를 보내고 다시 불러오지 않게 한다', () => {
    const p = page();
    expect(routesFor(p).open(p, '/settings#hooks')).toBe(true);
    expect(p.sent).toEqual([['app:open-route', '/settings#hooks']]);
  });

  it.each([
    ['불러오는 중', { isLoadingMainFrame: () => true }, ORIGIN],
    ['죽은 화면', { isCrashed: () => true }, ORIGIN],
    ['오류 안내 화면', { getURL: () => 'data:text/html,x' }, ORIGIN],
    ['앞부분만 같은 다른 포트', { getURL: () => `${ORIGIN}7/docs` }, ORIGIN],
    ['서버 주소 없음', {}, null],
  ])('%s 이면 보내지 않는다', (_name, over, origin) => {
    const p = page(over);
    expect(routesFor(p, origin).open(p, '/settings')).toBe(false);
    expect(p.sent).toEqual([]);
  });

  it('알리지 않았거나 알림을 거둔 화면에는 보내지 않는다', () => {
    const p = page();
    expect(createPageRoutes({ getServerOrigin: () => ORIGIN }).open(p, '/settings')).toBe(false);
    const routes = routesFor(p);
    routes.setReady(p.id, false);
    expect(routes.open(p, '/settings')).toBe(false);
    expect(p.sent).toEqual([]);
  });
});

describe('preload navigation.onOpen', () => {
  const src = readFileSync(path.join(import.meta.dir, '../preload/preload.cjs'), 'utf8');
  it('등록하면 알리고, 받은 주소만 넘기고, 해제하면 거둔다', () => {
    const listeners = new Map();
    const sent = [];
    let api = null;
    const electron = {
      contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } },
      ipcRenderer: {
        on: (ch, fn) => listeners.set(ch, fn),
        removeListener: (ch) => listeners.delete(ch),
        listenerCount: (ch) => (listeners.has(ch) ? 1 : 0),
        send: (...args) => sent.push(args),
      },
    };
    new Function('require', 'window', src)(() => electron, { addEventListener: () => {} });
    const got = [];
    const off = api.navigation.onOpen((...args) => got.push(args));
    expect(sent).toEqual([['app:route-ready', true]]);
    listeners.get('app:open-route')({ sender: '숨길 것' }, '/settings#config');
    expect(got).toEqual([['/settings#config']]);
    off();
    expect(sent.at(-1)).toEqual(['app:route-ready', false]);
    expect(listeners.has('app:open-route')).toBe(false);
  });
});

describe('main.js 연결', () => {
  const main = readFileSync(path.join(import.meta.dir, '../main/main.js'), 'utf8');
  it('떠 있는 창에서는 화면에 맡기지 못했을 때만 loadURL 한다', () => {
    const body = /function openWindow\(route\) \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? '';
    expect(body).toContain('if (route) showRoute(mainWindow, route);');
    expect(main).toMatch(/function showRoute\(win, route\) \{\n  if \(!pageRoutes\.open\(win\.webContents, route\)\) win\.loadURL/);
  });
  it('우리 화면의 알림만 받고, 새 문서로 가거나 화면이 죽으면 거둔다', () => {
    expect(main).toMatch(/ipcMain\.on\('app:route-ready', \(event, on\) => \{\s*if \(fromOurPage\(event\)\)/);
    for (const ev of ['did-navigate', 'render-process-gone', 'destroyed']) {
      expect(main).toMatch(new RegExp(`'${ev}', \\(\\) => \\{[^\\n]*pageRoutes\\.setReady\\(contentsId, false\\)`));
    }
  });
});
