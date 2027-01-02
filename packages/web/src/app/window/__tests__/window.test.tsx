/**
 * window.test.tsx — 창 뼈대
 *
 * 메뉴 셋과 설정, 평소에는 없는 한 줄, 주소, 키(⌘B · ⌘K · Esc 로 온 곳에 돌아가기)를 본다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { AppShell } from '../../AppShell';
import { AppRoutes } from '../../App';
import { useAppStore } from '../../../stores/app-store';
import { useVersionStore } from '../../../stores/version-store';
import { useNowStore } from '../../../features/now/now-store';
import { useViewStore } from '../../../stores/view-store';
import { LANGS, msg } from '../../../test-support/locales';
import { MENU_PAGES, pageOf, pagePath } from '../pages';
import { SideMenu } from '../SideMenu';
import { sideNote } from '../side-note';
import { FRAME_START, useFrameStore } from '../../../components/frame/frame-store';
import { panels } from '../../../components/panels/list';
import type { Panel } from '../../../components/panels/types';

const condition = (tone: 'danger' | 'warning') => ({ id: 'hooks', tone, label: '기록 연결이 빠졌습니다', todo: '연결하기', tip: '', path: '/settings#hooks' });
const calm = { connected: true, restarting: false, conditions: [], update: 'none' } as const;

describe('주소', () => {
  it.each([
    ['/', 'today'], ['/no-such', 'today'], ['/today/2027-01-01/09', 'today'], ['/sessions', 'sessions'], ['/sessions/a', 'sessions'], ['/docs', 'docs'], ['/docs/11', 'docs'],
    ['/meta-docs', 'docs'], ['/usage', 'today'], ['/usage/limit', 'today'], ['/weekly', 'today'], ['/settings', 'settings'],
  ])('%s 는 %s', (path, page) => expect(pageOf(path)).toBe(page));
  it('화면의 주소로 다시 그 화면이 열린다', () => {
    for (const page of [...MENU_PAGES, 'settings'] as const) expect(pageOf(pagePath(page, 'a/b'))).toBe(page);
    expect(pagePath('sessions', 'a/b')).toBe('/sessions/a%2Fb');
  });
});

describe('설정 위의 한 줄', () => {
  it('평소와 가벼운 주의에는 없다', () => {
    expect(sideNote(calm)).toBeNull();
    expect(sideNote({ ...calm, conditions: [condition('warning')] })).toBeNull();
  });
  it('여럿이면 급한 것 하나 — 끊김, 설정, 업데이트 차례', () => {
    const all = { connected: false, restarting: false, conditions: [condition('danger')], update: 'available' } as const;
    expect(sideNote(all)?.kind).toBe('offline');
    expect(sideNote({ ...all, connected: true })).toEqual({ kind: 'settings', label: '기록 연결이 빠졌습니다', todo: '연결하기', path: '/settings#hooks' });
    expect(sideNote({ ...all, connected: true, conditions: [] })).toEqual({ kind: 'update', state: 'available' });
  });
  it('업데이트로 다시 시작하는 동안의 끊김은 알리지 않는다', () => {
    expect(sideNote({ ...calm, connected: false, restarting: true })).toBeNull();
  });
});

describe('창', () => {
  let container: HTMLDivElement;
  let root: Root;
  let go: NavigateFunction;
  let here = '';
  let state: unknown;
  const source: { onopen?: () => void; onerror?: () => void } = {};
  /** 답하지 않은 읽기. 상태는 진행 중인 읽기를 함께 쓰므로, 끝내 두지 않으면 다음 시험이 그것을 기다린다. */
  const hung: Array<() => void> = [];

  function Spy(): null {
    const l = useLocation();
    here = l.pathname + l.search + l.hash;
    state = l.state;
    go = useNavigate();
    return null;
  }
  const q = <E extends HTMLElement>(s: string): E | null => container.querySelector<E>(s);
  const key = (init: KeyboardEventInit, at: EventTarget = document): Promise<void> =>
    act(async () => { at.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })); await new Promise((r) => setTimeout(r, 5)); });
  const open = (path: string, body: ReactElement = <AppRoutes />): Promise<void> =>
    act(async () => { root.render(<MemoryRouter initialEntries={[path]}><Spy /><AppShell>{body}</AppShell></MemoryRouter>); });

  beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((done) => { hung.push(() => done({ ok: false, status: 500, json: async () => ({}) } as Response)); })));
    vi.stubGlobal('EventSource', class { constructor() { return Object.assign(source, { addEventListener() {}, removeEventListener() {}, close() {} }); } });
    sessionStorage.clear();
    useFrameStore.setState(FRAME_START);
    useAppStore.setState({ selectedSession: null, rightView: 'default', searchQuery: '' });
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(async () => {
    act(() => root.unmount());
    container.remove();
    hung.splice(0).forEach((end) => end());
    await new Promise((r) => setTimeout(r));
    useVersionStore.setState((s) => ({ update: { ...s.update, state: 'none' }, modalOpen: false }));
    vi.unstubAllGlobals();
  });

  it('메뉴 셋과 설정만 있고, 맨 위 줄과 한 줄 알림은 없다', async () => {
    await open('/', <div />);
    expect([...container.querySelectorAll('[data-page]')].map((e) => e.getAttribute('data-page'))).toEqual(['today', 'sessions', 'docs', 'settings']);
    for (const gone of ['.app-status', '.product-rail', '.win-note', '.notice', '.error-banner']) expect(q(gone), gone).toBeNull();
  });

  it('누르면 그 주소로 가고, 그 칸만 지금 화면이다', async () => {
    await open('/', <div />);
    for (const [page, path] of [['docs', '/docs'], ['settings', '/settings'], ['sessions', '/sessions'], ['today', '/']]) {
      await act(async () => q(`[data-page="${page}"]`)!.click());
      expect(here).toBe(path);
      expect([...container.querySelectorAll('[aria-current="page"]')].map((e) => e.getAttribute('data-page'))).toEqual([page]);
    }
  });

  it('창 머리의 기간은 「오늘」에만, 프로젝트는 「대화」에도 있고, 고르면 그 값으로 다시 읽는다', async () => {
    const asked = (): string[] => vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    await open('/', <div />);
    await act(async () => q('[data-range="week"]')!.click());
    expect(q('[data-range="week"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(asked()).toContain('/api/picture/day?range=week');
    expect(asked().some((u) => u.startsWith('/api/projects'))).toBe(false); // 펴기 전에는 읽지 않는다
    vi.mocked(fetch).mockImplementation((u) => (String(u).startsWith('/api/projects')
      ? Promise.resolve({ ok: true, status: 200, json: async () => ({ success: true, data: [{ project_name: 'garden', project_alias_no: 2 }] }) } as Response)
      : new Promise(() => {})));
    await act(async () => q('.win-project')!.click());
    const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    expect(rows().map((r) => r.textContent)).toEqual(['ui:frame.all-projects', 'garden']);
    await act(async () => rows()[1].click());
    expect(rows()).toHaveLength(0);
    expect(q('.win-project')!.textContent).toBe('garden');
    expect(asked()).toContain('/api/picture/day?range=week&project=garden');
    for (const path of ['/sessions', '/docs', '/settings']) {
      await act(async () => go(path));
      expect(q('.win-head [data-range]'), path).toBeNull();
      expect(q('.win-grip'), path).not.toBeNull();
      expect(q('.win-project') !== null, path).toBe(path === '/sessions');
    }
    // 대화의 목록은 기간을 따르지 않는다
    await act(async () => go('/sessions'));
    await act(async () => q('.win-project')!.click());
    const days = (Date.now() - Number(new URL(asked().findLast((u) => u.startsWith('/api/projects'))!, 'http://x').searchParams.get('from'))) / 86_400_000;
    expect(Math.round(days)).toBe(30);
  });

  it('프로젝트가 서른이면 서른이 모두 있고, 목록은 단추 아래에서 창의 끝까지만 선다', async () => {
    const names = Array.from({ length: 30 }, (_, i) => `toy-${i}`);
    await open('/', <div />);
    // 서버는 limit 이 없으면 다섯 줄만 준다
    vi.mocked(fetch).mockImplementation((u) => (String(u).startsWith('/api/projects')
      ? Promise.resolve({ ok: true, status: 200, json: async () => ({ success: true, data: names.slice(0, Number(new URL(String(u), 'http://x').searchParams.get('limit') ?? 5)).map((project_name) => ({ project_name, project_alias_no: null })) }) } as Response)
      : new Promise(() => {})));
    q('.win-project')!.getBoundingClientRect = () => ({ left: 20, right: 120, top: 16, bottom: 44 }) as DOMRect;
    await act(async () => q('.win-project')!.click());
    expect([...document.querySelectorAll('[role="menuitemradio"]')].map((r) => r.textContent)).toEqual(['ui:frame.all-projects', ...names]);
    const menu = document.querySelector<HTMLElement>('.panel-menu')!;
    expect(menu.style.top).toBe('48px');
    expect(menu.style.maxHeight).toContain('48px');
  });

  it('창 머리의 언어 고르기는 연결하기 전과 첫 요청을 기다리는 동안에만 있다', async () => {
    await open('/');
    const seen: boolean[] = [];
    for (const blank of ['first', 'ready', 'cut', null] as const) {
      await act(async () => useNowStore.setState({ blank }));
      seen.push(q('.win-head .win-lang select') !== null);
    }
    expect(seen).toEqual([true, true, false, false]);
  });

  // 상태를 읽어 판정한 「처음」에는 메뉴와 패널 단추가 사라진다. 그때도 언어는 남아야 한다.
  it.each([['연결하기 전', 'not-registered', 'error', false], ['첫 요청을 기다리는 동안', 'idle', 'ok', true]])('%s — 서버의 답으로 그린 화면에 언어 고르기가 있다', async (_name, reason, level, rest) => {
    const items = [{ id: 'hooks', level, reason, detail: { lastEventAt: null } }, { id: 'proxy', level: 'ok', reason: 'idle', detail: { lastRequestAt: null } }];
    const now = { asOf: Date.now(), waiting: [], finished: { rows: [], more: 0, workers: 0 }, running: [], settling: [] };
    const answers: Record<string, unknown> = { '/api/status': { overall: level, checkedAt: Date.now(), items }, '/api/now': now };
    vi.mocked(fetch).mockImplementation(async (url) => {
      const data = answers[String(url).split('?')[0]];
      return { ok: data !== undefined, status: data === undefined ? 500 : 200, headers: new Headers(), json: async () => ({ success: true, data }) } as Response;
    });
    useViewStore.setState({ views: new Map() });
    useNowStore.setState({ data: null, blank: undefined, seen: false });
    await open('/');
    await vi.waitFor(() => expect(q('.win-head .win-lang select')).not.toBeNull());
    expect(useNowStore.getState().blank).toBe(rest ? 'ready' : 'first');
    for (const other of ['.win-head [data-range]', '.win-head .win-project', '.win-head .panels-button']) expect(q(other) !== null, other).toBe(rest);
    act(() => { useViewStore.setState({ views: new Map() }); useNowStore.setState({ data: null, blank: undefined }); });
  });

  it('창 머리의 언어 고르기에는 다른 화면의 모양(#lang-switcher)이 걸리지 않는다', () => {
    const rules = readFileSync(join(__dirname, '../../../../assets/css/header.css'), 'utf8').match(/^#lang-switcher.*\{$/gm)!;
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule).toContain(':not(.win-lang *)');
  });

  it.each([[true, ['ui:window.today', 'ui:window.sessions-short', 'ui:window.docs-short']], [false, ['ui:window.today', 'ui:window.sessions', 'ui:window.docs']]])('좁은 메뉴(%s)는 짧은 이름을 쓴다', async (slim, names) => {
    await open('/', <SideMenu page="today" todo={null} note={null} hidden={false} slim={slim} talks={false} onSelect={() => undefined} onNote={() => undefined} />);
    const menu = [...document.querySelectorAll('.win-side')].at(-1)!;
    expect([...menu.querySelectorAll('.win-nav:not([data-page=settings])')].map((e) => e.textContent)).toEqual(names);
    for (const lang of LANGS) expect([...msg(lang, 'ui:window.docs-short')!].length, lang).toBeLessThanOrEqual(4);
  });

  it('연결이 끊기면 한 줄이 나오고, 이어지면 사라진다', async () => {
    await open('/', <div />);
    act(() => source.onerror?.());
    expect(q('[data-side-note="offline"]')!.textContent).toBe('ui:window.offline');
    act(() => source.onopen?.());
    expect(q('.win-note')).toBeNull();
  });

  it('첫 화면이 기록을 못 읽었다고 말하는 동안에도 다시 연결하는 줄은 남는다. 업데이트 줄은 그동안 쉰다', async () => {
    vi.mocked(fetch).mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response);
    useNowStore.setState({ data: null, blank: undefined, seen: false });
    await open('/', <div />);
    act(() => useVersionStore.setState((s) => ({ update: { ...s.update, state: 'available', version: 'v9.0.0' } })));
    await vi.waitFor(() => expect(useNowStore.getState().blank).toBe('down'));
    expect(q('[data-side-note]')).toBeNull();
    act(() => source.onerror?.());
    expect(q('[data-side-note="offline"]')).not.toBeNull();
  });

  it('업데이트 한 줄을 누르면 확인 창이 열린다. 메뉴를 접어도 그 줄은 남는다', async () => {
    await open('/', <div />);
    act(() => useVersionStore.setState((s) => ({ update: { ...s.update, state: 'available', version: 'v9.0.0' } })));
    await key({ key: 'b', metaKey: true });
    expect(q('.win-side')).toBeNull();
    act(() => q('[data-side-note="update"]')!.click());
    expect(useVersionStore.getState().modalOpen).toBe(true);
  });

  it('⌘B 는 어느 화면에서나 옆 메뉴를 접고 편다', async () => {
    await open('/', <div />);
    for (const path of ['/', '/today/2027-01-01', '/sessions', '/docs', '/settings']) {
      await act(async () => go(path));
      await key({ key: 'b', metaKey: true });
      expect(q('.win-side'), path).toBeNull();
      await key({ key: 'b', metaKey: true });
      expect(q('.win-side'), path).not.toBeNull();
    }
  });

  it.each(['k', 'f'])('⌘%s 는 어느 화면에서나 대화의 찾는 칸으로 간다. 대화를 보던 중이면 그 대화를 그대로 둔다', async (letter) => {
    await open('/');
    for (const [path, to] of [['/', '/sessions'], ['/sessions/s1/all', '/sessions/s1/all'], ['/today/2027-01-01', '/sessions'], ['/docs', '/sessions'], ['/settings', '/sessions']]) {
      await act(async () => go(path));
      (document.activeElement as HTMLElement | null)?.blur();
      await key({ key: letter, metaKey: true });
      expect(here, path).toBe(to);
      await vi.waitFor(() => expect(document.activeElement === q('[data-pane-search]') || q('[data-pane-search]')!.contains(document.activeElement), path).toBe(true));
    }
  });

  it('확인 창이 떠 있으면 ⌘ 키로 뒤의 화면을 바꾸지 않는다', async () => {
    await open('/settings');
    await key({ key: '?' });
    for (const letter of ['k', 'f', 'b']) await key({ key: letter, metaKey: true });
    expect(here).toBe('/settings');
    expect(q('.win-side')).not.toBeNull();
    await key({ key: 'Escape' });
  });

  it('「대화」는 마지막으로 연 대화로 돌아간다. 「자세히」에서 떠났어도 같다', async () => {
    await open('/sessions/a%2Fb/all/t1');
    act(() => q('[data-page="docs"]')!.click());
    await act(async () => q('[data-page="sessions"]')!.click());
    expect(here).toBe('/sessions/a%2Fb');
  });

  it('「문서」에서 창을 새로 읽어도 「대화」는 마지막으로 연 대화로 간다', async () => {
    await open('/sessions/s1');
    await act(async () => q('[data-page="docs"]')!.click());
    act(() => root.unmount());
    root = createRoot(container);
    await open('/docs');
    await act(async () => q('[data-page="sessions"]')!.click());
    expect(here).toBe('/sessions/s1');
  });

  it('다른 화면에서 넘어온 대화에서 Esc 는 온 곳으로 돌아간다. 메뉴로 연 대화는 그대로다', async () => {
    await open('/');
    await act(async () => go('/sessions/s1', { state: { from: { path: '/today/2027-01-01', state: null } } }));
    await key({ key: 'Escape' });
    expect(here).toBe('/today/2027-01-01');
    await act(async () => go('/sessions/s1'));
    await key({ key: 'Escape' });
    expect(here).toBe('/sessions/s1');
  });

  it('한글을 치는 중의 키는 받지 않는다', async () => {
    await open('/');
    await act(async () => go('/sessions/s1', { state: { from: { path: '/today/2027-01-01', state: null } } }));
    await key({ key: 'Escape', isComposing: true });
    await key({ key: 'Escape', keyCode: 229 } as KeyboardEventInit);
    expect(here).toBe('/sessions/s1');
  });

  it.each([['/usage', '/'], ['/#limits', '/'], ['/usage#limits', '/'], ['/usage/limit', '/'], ['/weekly', '/'], ['/usage/requests?failed=1&tool=Bash', '/docs'], ['/meta-docs/tools', '/docs'], ['/?session=s1', '/sessions/s1'], ['/sessions/s1?turn=t1', '/sessions/s1/all/t1']])('옛 주소 %s 는 %s 로 간다', async (old, now) => {
    await open(old);
    expect(here).toBe(now);
    expect(q('.docs, .today, .talks')).not.toBeNull();
  });

  it('옛 주소를 바꿔 보낼 때 온 곳을 지킨다', async () => {
    await open('/docs/7');
    const from = { from: { path: '/docs/7', state: null } };
    await act(async () => go('/sessions/s1?turn=t1', { state: from }));
    expect(here).toBe('/sessions/s1/all/t1');
    expect(state).toEqual(from);
    await key({ key: 'Escape' });
    expect(here).toBe('/docs/7');
  });

  it('주소에 대화가 없으면 패널은 화면이 보이는 대화를 읽고, 다른 장면에는 주지 않는다', async () => {
    const probe: Panel = { id: 'probe', titleKey: 'probe', whatKey: 'probe', scenes: ['docs', 'talk'], first: true, render: ({ talkId }) => <i data-probe>{String(talkId)}</i> };
    panels.unshift(probe);
    try {
      await open('/sessions', <div />);
      await act(async () => useFrameStore.setState({ talk: 's2' }));
      expect(q('[data-probe]')!.textContent).toBe('s2');
      await act(async () => go('/sessions/s1'));
      expect(q('[data-probe]')!.textContent).toBe('s1');
      await act(async () => go('/docs'));
      expect(q('[data-probe]')!.textContent).toBe('undefined');
    } finally {
      panels.splice(panels.indexOf(probe), 1);
    }
  });

  it('찾은 것에서 넘어온 화면의 돌아가기 이름은 「찾기」다', async () => {
    await open('/');
    await act(async () => go('/settings', { state: { from: { path: '/find?q=a', state: null } } }));
    await vi.waitFor(() => expect(q('.pane-back')!.textContent).toBe('ui:window.find'));
  });

  it('설정은 서버가 보내는 옛 이름의 주소로도 그 줄이 열린다', async () => {
    await open('/settings#storage');
    await vi.waitFor(() => expect(q('.pane-row[aria-current="true"]')!.textContent).toContain('ui:settings-pane.disk.name'), { timeout: 15_000 }); // 설정 화면의 코드는 이때 처음 받는다
  }, 20_000);

  it('? 는 설정에서도 도움말 창을 열고 Esc 가 닫는다', async () => {
    await open('/settings');
    await key({ key: '?' });
    expect(q('#kbdHelpBackdrop')).not.toBeNull();
    await key({ key: 'Escape' });
    expect(q('#kbdHelpBackdrop')).toBeNull();
  });
});

describe('문구', () => {
  it.each(LANGS)('%s — 메뉴 이름이 옆 메뉴 폭에 한 줄로 든다', (lang) => {
    // 14px 굵은 글자: 한글·한자 14px, 로마자 8px 로 넉넉히 잡는다. 쓸 수 있는 폭은 192 - 16 - 24 - 32(기호), 수가 붙는 「오늘」은 32 를 더 뺀다.
    const width = (s: string): number => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 14 : 8), 0);
    for (const p of [...MENU_PAGES, 'settings']) expect(width(msg(lang, `ui:window.${p}`)!)).toBeLessThanOrEqual(p === 'today' ? 88 : 120);
    expect(width(msg(lang, 'ui:window.look-settings')!)).toBeLessThanOrEqual(120);
  });
});
