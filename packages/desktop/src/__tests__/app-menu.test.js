/**
 * app-menu.test.js — 맥 앱 메뉴의 창 닫기·설정·찾기·화면 이동.
 *
 * 단정: 단축키와 갈 곳, 4개 언어 이름, 「윈도우」 안에 이름 없는 항목(영어 「Window」)이 없다.
 */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

let template = null;
let locale = 'ko';
mock.module('electron', () => ({
  app: { getPreferredSystemLanguages: () => [locale], getPath: () => '/없는 자리', name: '@spyglass/desktop', getVersion: () => '0.0.0', on() {}, relaunch() {}, quit() {} },
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => { template = t; return t; } },
  shell: { openExternal: async () => {} },
  dialog: { showMessageBox: async () => ({ response: 1 }) },
  Notification: class { static isSupported() { return false; } },
}));

const { buildAppMenu } = await import('../main/menu.js');
const { DESKTOP_TEXT } = await import('../main/desktop-text.js');

const calls = [];
const actions = { goTo: (route) => calls.push(route), find: () => calls.push('find'), travel: (way) => calls.push(way), pickLanguage: (lang) => calls.push(lang) };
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
    ['CmdOrCtrl+1', '오늘', '/'],
    ['CmdOrCtrl+2', '대화', '/sessions'],
    ['CmdOrCtrl+3', '문서', '/docs'],
    ['CmdOrCtrl+[', '뒤로', 'back'],
    ['CmdOrCtrl+]', '앞으로', 'forward'],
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

  it('앱 이름은 꾸러미 이름이 아니라 묶은 앱의 이름이다', () => {
    const built = /^productName: (.+)$/m.exec(readFileSync(path.join(import.meta.dir, '../../electron-builder.yml'), 'utf8'))?.[1];
    build('ko');
    expect(template[0].label).toBe(built);
    expect(template[0].submenu.find((i) => i.role === 'about').label).toBe(`${built}에 관하여`);
  });

  it.each([['ko', '언어 (Language)'], ['en', 'Language'], ['ja', '言語 (Language)'], ['zh', '语言 (Language)']])('%s — 「설정」 바로 밑에서 언어를 그 말로 고른다', (lang, label) => {
    build(lang);
    const app = template[0].submenu;
    const language = app[app.findIndex((i) => i.accelerator === 'CmdOrCtrl+,') + 1];
    expect(language.label).toBe(label);
    expect(language.submenu.map((i) => i.label)).toEqual(['한국어', 'English', '日本語', '中文']);
    expect(language.submenu.filter((i) => i.checked).map((i) => i.label)).toEqual([DESKTOP_TEXT[lang].name]);
    language.submenu[2].click();
    expect(calls).toEqual(['ja']);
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
    expect(main).toMatch(/buildAppMenu\(updateOffer\.plan\(\), \{ goTo, find: findInPage, travel, pickLanguage \}\)/);
  });
  it('시작이 끝나기 전에는 받지 않는다', () => {
    expect(/function goTo\(route\) \{([\s\S]*?)\n\}/.exec(main)?.[1].trim()).toBe('if (started) openWindow(route);');
  });
  it('갈 화면을 주지 않으면 떠 있던 창은 그대로이고, 닫혀 있던 창은 보던 화면으로 연다', () => {
    const body = /function openWindow\(route\) \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? '';
    expect(body).toContain('loadURL(route ? serverOrigin + route : lastUrl())');
    expect(body).toContain('if (route) showRoute(mainWindow, route);');
  });
});
