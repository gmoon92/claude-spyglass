/** menubar-window.test.js — 작은 창의 열고 닫기, 자리, 서버가 답하지 않을 때의 쪽. 창은 가짜다. */
import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test';
import { EventEmitter } from 'node:events';
import { menubarPageHtml } from '../main/menubar-page.js';
import { createMenubarWindow, MENUBAR_PATH, MENUBAR_WIDTH, placeUnder } from '../main/menubar-window.js';

const AREA = { x: 0, y: 25, width: 1440, height: 800 };
const ICON = { x: 1000, y: 0, width: 24, height: 25 };
const SERVER = `http://127.0.0.1:1${MENUBAR_PATH}`;

function setup({ server = 'up', load = () => Promise.resolve() } = {}) {
  const wins = [];
  const state = { now: 1000 };
  const popup = createMenubarWindow({
    getOrigin: () => 'http://127.0.0.1:1',
    ownPage: (page) => `own:${page}`,
    areaOf: () => AREA,
    now: () => state.now,
    makeWindow: () => {
      const win = Object.assign(new EventEmitter(), {
        webContents: Object.assign(new EventEmitter(), { id: wins.length + 1 }),
        gone: false, shown: 0, bounds: null, urls: [],
        isDestroyed: () => win.gone,
        destroy: () => { win.gone = true; win.emit('closed'); },
        show: () => { win.shown += 1; },
        setBounds: (b) => { win.bounds = b; },
        loadURL: (url) => { win.urls.push(url); return url.startsWith('own:') ? Promise.resolve() : load(); },
      });
      wins.push(win);
      return win;
    },
  });
  popup.show(server);
  return { popup, wins, state, click: () => popup.toggle(ICON) };
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('자리', () => {
  it('아이콘 아래 가운데', () => {
    expect(placeUnder(ICON, 400, AREA)).toEqual({ x: 852, y: 31, width: MENUBAR_WIDTH, height: 400 });
  });
  it('화면 오른쪽 끝과 아래를 넘지 않는다', () => {
    const at = placeUnder({ ...ICON, x: 1420 }, 5000, AREA);
    expect(at.x + at.width).toBeLessThan(1440);
    expect(at.y + at.height).toBeLessThan(825);
  });
});

describe('열고 닫기', () => {
  it('화면이 높이를 알린 뒤에야 보인다', () => {
    const { wins, popup, click } = setup();
    click();
    expect(wins[0].urls).toEqual([SERVER]);
    expect(wins[0].shown).toBe(0);
    popup.resize(Number.NaN);
    expect(wins[0].shown).toBe(0);
    popup.resize(300);
    popup.resize(340);
    expect([wins[0].shown, wins[0].bounds.height]).toEqual([1, 340]);
  });
  it('밖을 누르면 창을 없애고, 그 누름이 아이콘이었으면 다시 열지 않는다', () => {
    const { wins, popup, click, state } = setup();
    click();
    popup.resize(300);
    wins[0].emit('blur');
    expect([wins[0].gone, popup.owns(1)]).toEqual([true, false]);
    state.now += 100;
    click();
    expect(wins).toHaveLength(1);
    state.now += 1000;
    click();
    expect(wins).toHaveLength(2);
  });
});

describe('서버가 답하지 않을 때', () => {
  it('멈췄으면 앱의 한 장, 떠 있는 동안 살아나면 서버의 화면으로', () => {
    const { wins, popup, click } = setup({ server: 'stopped' });
    click();
    popup.resize(200);
    popup.show('stopped');
    popup.show('up');
    expect(wins[0].urls).toEqual(['own:stopped', SERVER]);
    expect(wins[0].gone).toBe(false);
  });
  it('서버의 화면을 읽지 못하면 앱의 한 장', async () => {
    const { wins, click } = setup({ load: () => Promise.reject(new Error('refused')) });
    click();
    await settle();
    expect(wins[0].urls).toEqual([SERVER, 'own:no-page']);
  });
  it('읽는 사이에 서버가 멈추면 앞서 읽던 것의 실패가 쪽을 덮지 않는다', async () => {
    let fail;
    const { wins, popup, click } = setup({ load: () => new Promise((_, reject) => { fail = reject; }) });
    click();
    popup.show('stopped');
    fail(new Error('aborted'));
    await settle();
    expect(wins[0].urls).toEqual([SERVER, 'own:stopped']);
  });
  it('이 화면이 없는 옛 서버면 한 번 겪은 뒤로는 바로, 서버를 새로 띄우면 다시 묻는다', async () => {
    const { wins, popup, click, state } = setup();
    const again = () => { popup.close(); state.now += 1000; click(); };
    click();
    await settle();
    jest.advanceTimersByTime(3000);
    expect(wins[0].urls).toEqual([SERVER, 'own:no-page']);
    again();
    expect(wins[1].urls).toEqual(['own:no-page']);
    popup.serverStarted();
    again();
    expect(wins[2].urls).toEqual([SERVER]);
  });
});

describe('앱의 한 장', () => {
  const NOW = new Date(2027, 0, 1, 12, 0).getTime();
  const page = (server, since = new Date(2027, 0, 1, 11, 20).getTime(), locale = 'ko') => menubarPageHtml(server, { since, now: NOW, locale });
  const acts = (html) => [...html.matchAll(/<button data-act="([\w-]+)"/g)].map((m) => m[1]);
  it('언제부터 멈췄는지와 다시 시작', () => {
    expect(page('stopped')).toContain('11:20부터 기록이 멈췄습니다');
    expect(acts(page('stopped'))).toEqual(['restart', 'open', 'quit']);
    expect(page('stopped', null)).toContain('<h1>기록이 멈췄습니다</h1>');
  });
  it('다시 시작하지 못했거나 앱이 띄우지 않은 서버면 까닭과 진단 정보', () => {
    for (const server of ['restart-failed', 'external-down']) expect(acts(page(server))).toEqual(['recovery', 'diagnostics', 'open', 'quit']);
  });
  it('고른 테마의 색을 입는다. 들은 것이 없으면 앱의 색이다', () => {
    const colors = (face) => ({ face, ink: '#111', sub: '#555', line: '#ccc', brand: '#06c', 'brand-ink': '#fff' });
    const html = menubarPageHtml('stopped', { since: null, now: NOW, locale: 'ko', colors: { light: colors('#e0f0ff'), dark: colors('#001020') } });
    expect(html).toContain(':root{--face:#e0f0ff;');
    expect(html).toContain('(prefers-color-scheme:dark){:root{--face:#001020;');
    expect(page('stopped')).toContain('--face:#1e1f20;');
  });
  it('줄바꿈과 글꼴은 그 언어의 것이다', () => {
    const body = (lang) => /body\{font:[^}]+\}/.exec(page('stopped', null, lang))[0];
    expect(body('ko')).toContain('word-break:keep-all');
    expect(body('ja')).toMatch(/-apple-system,"Hiragino Sans",.*word-break:auto-phrase/);
    expect(body('zh')).toMatch(/-apple-system,"PingFang SC",.*word-break:normal/);
  });
  it('켜는 중과 업데이트 중에는 시킬 것이 없다', () => {
    for (const server of ['checking', 'updating', 'no-page']) expect(acts(page(server))).toEqual(['open', 'quit']);
  });
});
