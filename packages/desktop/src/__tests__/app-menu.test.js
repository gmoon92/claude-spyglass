/**
 * app-menu.test.js — 맥 앱 메뉴의 창 닫기·설정·찾기·화면 이동.
 *
 * 단정: 단축키와 갈 곳, 4개 언어 이름, 「윈도우」 안에 이름 없는 항목(영어 「Window」)이 없다.
 *   홈으로 가기는 떠 있는 창에서도 화면을 옮긴다(openWindow('/') 는 창을 앞으로 가져오기만 한다).
 */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

let template = null;
let locale = 'ko';
mock.module('electron', () => ({
  app: { getLocale: () => locale, name: 'Claude Spyglass', getVersion: () => '0.0.0', on() {}, relaunch() {}, quit() {} },
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => { template = t; return t; } },
  shell: { openExternal: async () => {} },
  dialog: { showMessageBox: async () => ({ response: 1 }) },
  Notification: class { static isSupported() { return false; } },
}));

const { buildAppMenu } = await import('../main/menu.js');
const { DESKTOP_TEXT } = await import('../main/desktop-text.js');

const calls = [];
const actions = { goTo: (route) => calls.push(route), find: () => calls.push('find') };
const build = (lang) => {
  locale = lang;
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  buildAppMenu(null, actions);
};
const items = () => template.flatMap((top) => top.submenu);
const byKey = (accelerator) => items().filter((i) => i.accelerator === accelerator);

beforeEach(() => { calls.length = 0; });

describe('앱 메뉴', () => {
  it.each([
    ['CmdOrCtrl+,', '설정…', '/settings'],
    ['CmdOrCtrl+F', '찾기', 'find'],
    ['CmdOrCtrl+1', '지금', '/'],
    ['CmdOrCtrl+2', '대화', '/sessions'],
    ['CmdOrCtrl+3', '문서', '/docs'],
    ['CmdOrCtrl+4', '사용량', '/usage'],
  ])('%s 는 %s', (key, label, want) => {
    build('ko');
    const found = byKey(key);
    expect(found.map((i) => i.label)).toEqual([label]);
    found[0].click();
    expect(calls).toEqual([want]);
  });

  it('「윈도우」에 창 닫기가 있고, 이름 없는 항목이 없다', () => {
    build('ko');
    const win = template.find((top) => top.label === '윈도우');
    expect(win.role).toBe('window');
    expect(win.submenu.find((i) => i.role === 'close')?.label).toBe('윈도우 닫기');
    expect(win.submenu.some((i) => i.role === 'window')).toBe(false);
  });

  it.each(['ko', 'en', 'ja', 'zh'])('%s — 모든 항목에 그 언어 이름이 있다', (lang) => {
    build(lang);
    const names = new Set(Object.values(DESKTOP_TEXT[lang].menu).map((v) => (typeof v === 'function' ? v('Claude Spyglass') : v)));
    for (const i of items()) if (i.type !== 'separator') expect(names.has(i.label)).toBe(true);
  });

  it('다시 불러오기와 개발자 도구는 그대로 있다', () => {
    build('ko');
    const roles = items().map((i) => i.role);
    for (const role of ['reload', 'forceReload', 'toggleDevTools']) expect(roles).toContain(role);
  });
});

describe('main.js 연결', () => {
  const main = readFileSync(path.join(import.meta.dir, '../main/main.js'), 'utf8');
  it('메뉴를 그릴 때마다 같은 동작을 넘긴다', () => {
    expect(main.match(/buildAppMenu\(/g)).toHaveLength(1);
    expect(main).toMatch(/buildAppMenu\(updateOffer\.plan\(\), \{ goTo, find: findInPage \}\)/);
  });
  it('시작이 끝나기 전에는 받지 않고, 떠 있는 창에서는 홈으로도 옮긴다', () => {
    const body = /function goTo\(route\) \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? '';
    expect(body).toMatch(/if \(!started\) return;/);
    expect(body).toMatch(/openWindow\(route\)/);
    expect(body).toMatch(/route === '\/'\) showRoute\(mainWindow, route\)/);
  });
});
