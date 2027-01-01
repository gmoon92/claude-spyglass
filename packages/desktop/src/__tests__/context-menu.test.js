/**
 * context-menu.test.js — 오른쪽 누르기 메뉴.
 *
 * 단정: 고른 글은 복사, 입력 칸은 오려두기·복사·붙여넣기·전체 선택, 번호·경로가 있는 줄은 번호·경로 복사.
 *   보여 줄 것이 없으면 빈 목록. preload 는 누른 자리에서 가장 가까운 값을 메뉴가 뜨기 전에 넘긴다.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { contextMenuItems, readCopyTarget } from '../main/context-menu.js';
import { DESKTOP_TEXT } from '../main/desktop-text.js';

const m = DESKTOP_TEXT.ko.menu;
const flags = (over = {}) => ({ canCut: false, canCopy: false, canPaste: true, canSelectAll: true, ...over });
const params = (over = {}) => ({ isEditable: false, selectionText: '', editFlags: flags(), ...over });
const menu = (p, target = null) => {
  const copied = [];
  const items = contextMenuItems(p, target, m, (text) => copied.push(text));
  return { items, copied, names: items.map((i) => (i.type === 'separator' ? '-' : i.label)) };
};

describe('contextMenuItems', () => {
  it('파일의 줄이면 Finder 에서 보기와 경로 복사를 보인다', () => {
    const shown = [];
    const items = contextMenuItems(params(), { id: null, path: '/a/b.md', file: '/a/b.md' }, m, () => {}, (file) => shown.push(file));
    expect(items.map((i) => i.label)).toEqual(['Finder 에서 보기', '경로 복사']);
    items[0].click();
    expect(shown).toEqual(['/a/b.md']);
  });
  it('고른 글이 있으면 복사만', () => {
    const { items } = menu(params({ selectionText: '오류' }));
    expect(items).toEqual([{ role: 'copy', label: '복사하기' }]);
  });
  it('입력 칸이면 네 가지를 보이고 지금 할 수 없는 것은 흐리게 한다', () => {
    const { items, names } = menu(params({ isEditable: true }));
    expect(names).toEqual(['오려두기', '복사하기', '붙여넣기', '-', '전체 선택']);
    expect(items.filter((i) => i.role).map((i) => i.enabled)).toEqual([false, false, true, true]);
  });
  it('번호·경로가 있는 줄이면 그 값을 복사한다', () => {
    const { items, names, copied } = menu(params(), { id: 'abc-1', path: '/w/CLAUDE.md' });
    expect(names).toEqual(['번호 복사', '경로 복사']);
    items.forEach((i) => i.click());
    expect(copied).toEqual(['abc-1', '/w/CLAUDE.md']);
  });
  it('고른 글과 번호가 함께 있으면 줄로 나눈다', () => {
    expect(menu(params({ selectionText: 'a' }), { id: 'abc-1', path: null }).names).toEqual(['복사하기', '-', '번호 복사']);
  });
  it('보여 줄 것이 없으면 빈 목록', () => {
    expect(menu(params()).items).toEqual([]);
    expect(menu(params({ selectionText: ' \n ' }), { id: null, path: null }).items).toEqual([]);
  });
});

describe('readCopyTarget', () => {
  it('글자만 받고 빈 값과 다른 모양은 버린다', () => {
    expect(readCopyTarget({ id: 'a', path: '/b' })).toEqual({ id: 'a', path: '/b', file: null });
    expect(readCopyTarget({ id: '', path: 3 })).toEqual({ id: null, path: null, file: null });
    expect(readCopyTarget(null)).toEqual({ id: null, path: null, file: null });
  });
});

describe('preload — 누른 자리의 값', () => {
  const src = readFileSync(path.join(import.meta.dir, '../preload/preload.cjs'), 'utf8');
  const load = () => {
    const sent = [];
    const onWindow = new Map();
    const onMain = new Map();
    const events = [];
    const electron = {
      contextBridge: { exposeInMainWorld: () => {} },
      // 언어는 창이 뜨며 한 번 묻는다. 여기서는 누른 자리의 값만 본다
      ipcRenderer: { on: (ch, fn) => onMain.set(ch, fn), send: () => {}, sendSync: (...args) => { if (args[0] !== 'app:language:get') sent.push(args); } },
    };
    class Key { constructor(type, init) { Object.assign(this, { type }, init); } }
    new Function('require', 'window', 'document', 'KeyboardEvent', src)(
      () => electron, { addEventListener: (type, fn, capture) => onWindow.set(type, { fn, capture }) },
      { dispatchEvent: (e) => events.push(e) }, Key,
    );
    return { sent, onWindow, onMain, events };
  };
  const node = (values) => ({
    closest: (sel) => { const name = sel.slice(1, -1); return name in values ? { getAttribute: () => values[name] } : null; },
  });

  it('가장 가까운 번호·경로를 메뉴가 뜨기 전에 넘긴다', () => {
    const { sent, onWindow } = load();
    const { fn, capture } = onWindow.get('contextmenu');
    expect(capture).toBe(true);
    fn({ target: node({ 'data-copy-id': 's-1', 'data-copy-path': '/a', 'data-file-path': '/a' }) });
    expect(sent).toEqual([['app:copy-target', { id: 's-1', path: '/a', file: '/a' }]]);
  });
  it('값이 없는 자리도 알려 앞서 누른 값이 남지 않게 한다', () => {
    const { sent, onWindow } = load();
    onWindow.get('contextmenu').fn({ target: node({}) });
    onWindow.get('contextmenu').fn({ target: {} });
    expect(sent).toEqual([['app:copy-target', { id: null, path: null, file: null }], ['app:copy-target', { id: null, path: null, file: null }]]);
  });
  it('메뉴의 찾기는 화면의 ⌘F 와 같은 키로 넘긴다', () => {
    const { onMain, events } = load();
    onMain.get('app:find')();
    expect(events).toEqual([expect.objectContaining({ type: 'keydown', key: 'f', metaKey: true, bubbles: true, cancelable: true })]);
  });
});

describe('main.js 연결', () => {
  const main = readFileSync(path.join(import.meta.dir, '../main/main.js'), 'utf8');
  it('우리 화면이 보낸 값만 받고, 어느 쪽이든 답해 화면이 멈추지 않게 한다', () => {
    const body = /ipcMain\.on\('app:copy-target', \(event, raw\) => \{([\s\S]*?)\n\}\);/.exec(main)?.[1] ?? '';
    expect(body).toMatch(/fromOurPage\(event\) \? readCopyTarget\(raw\) : null/);
    expect(body).toMatch(/event\.returnValue = /);
  });
  it('보여 줄 것이 없으면 띄우지 않는다', () => {
    expect(main).toMatch(/if \(items\.length > 0\) Menu\.buildFromTemplate\(items\)\.popup\(\{ window: win \}\)/);
  });
  it('화면의 맞춤법 검사를 끈다', () => {
    expect(main).toMatch(/spellcheck: false/);
  });
});
