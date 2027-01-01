/**
 * window.test.tsx — 창 뼈대
 *
 * 메뉴 넷과 설정, 평소에는 없는 한 줄, 주소, 키(⌘B · ⌘K · Esc 로 온 곳에 돌아가기)를 본다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { AppShell } from '../../AppShell';
import { AppRoutes } from '../../App';
import { useAppStore } from '../../../stores/app-store';
import { useVersionStore } from '../../../stores/version-store';
import { LANGS, msg } from '../../../test-support/locales';
import { MENU_PAGES, pageOf, pagePath } from '../pages';
import { sideNote } from '../side-note';

const condition = (tone: 'danger' | 'warning') => ({ id: 'hooks', tone, label: '기록 연결이 빠졌습니다', tip: '', path: '/settings#hooks' });
const calm = { connected: true, restarting: false, conditions: [], update: 'none' } as const;

describe('주소', () => {
  it.each([
    ['/', 'now'], ['/no-such', 'now'], ['/sessions', 'sessions'], ['/sessions/a', 'sessions'], ['/docs', 'docs'], ['/docs/11', 'docs'],
    ['/meta-docs', 'docs'], ['/usage', 'usage'], ['/usage/today', 'usage'], ['/weekly', 'usage'], ['/settings', 'settings'],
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
    expect(sideNote({ ...all, connected: true })).toEqual({ kind: 'settings', label: '기록 연결이 빠졌습니다', path: '/settings#hooks' });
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
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    vi.stubGlobal('EventSource', class { constructor() { return Object.assign(source, { addEventListener() {}, removeEventListener() {}, close() {} }); } });
    useAppStore.setState({ selectedSession: null, rightView: 'default', searchQuery: '' });
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    useVersionStore.setState((s) => ({ update: { ...s.update, state: 'none' }, modalOpen: false }));
    vi.unstubAllGlobals();
  });

  it('메뉴 넷과 설정만 있고, 맨 위 줄과 한 줄 알림은 없다', async () => {
    await open('/', <div />);
    expect([...container.querySelectorAll('[data-page]')].map((e) => e.getAttribute('data-page'))).toEqual(['now', 'sessions', 'docs', 'usage', 'settings']);
    expect(q('.win-side svg')).toBeNull();
    for (const gone of ['.app-status', '.product-rail', '.win-note', '.notice', '.error-banner']) expect(q(gone), gone).toBeNull();
  });

  it('누르면 그 주소로 가고, 그 칸만 지금 화면이다', async () => {
    await open('/', <div />);
    for (const [page, path] of [['usage', '/usage'], ['docs', '/docs'], ['settings', '/settings'], ['sessions', '/sessions'], ['now', '/']]) {
      await act(async () => q(`[data-page="${page}"]`)!.click());
      expect(here).toBe(path);
      expect([...container.querySelectorAll('[aria-current="page"]')].map((e) => e.getAttribute('data-page'))).toEqual([page]);
    }
  });

  it('연결이 끊기면 한 줄이 나오고, 이어지면 사라진다', async () => {
    await open('/', <div />);
    act(() => source.onerror?.());
    expect(q('[data-side-note="offline"]')!.textContent).toBe('ui:window.offline');
    act(() => source.onopen?.());
    expect(q('.win-note')).toBeNull();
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
    for (const path of ['/', '/sessions', '/docs', '/usage', '/settings']) {
      await act(async () => go(path));
      await key({ key: 'b', metaKey: true });
      expect(q('.win-side'), path).toBeNull();
      await key({ key: 'b', metaKey: true });
      expect(q('.win-side'), path).not.toBeNull();
    }
  });

  it('⌘K 는 어느 화면에서나 대화의 찾는 칸으로 간다. 대화를 보던 중이면 그 대화를 그대로 둔다', async () => {
    await open('/');
    for (const [path, to] of [['/', '/sessions'], ['/sessions/s1/all', '/sessions/s1/all'], ['/usage', '/sessions'], ['/settings', '/sessions']]) {
      await act(async () => go(path));
      (document.activeElement as HTMLElement | null)?.blur();
      await key({ key: 'k', metaKey: true });
      expect(here, path).toBe(to);
      await vi.waitFor(() => expect(document.activeElement === q('[data-pane-search]') || q('[data-pane-search]')!.contains(document.activeElement), path).toBe(true));
    }
  });

  it('「대화」는 마지막으로 연 대화로 돌아간다. 「자세히」에서 떠났어도 같다', async () => {
    await open('/sessions/a%2Fb/all/t1');
    act(() => q('[data-page="usage"]')!.click());
    await act(async () => q('[data-page="sessions"]')!.click());
    expect(here).toBe('/sessions/a%2Fb');
  });

  it('다른 화면에서 넘어온 대화에서 Esc 는 온 곳으로 돌아간다. 메뉴로 연 대화는 그대로다', async () => {
    await open('/');
    await act(async () => go('/sessions/s1', { state: { from: { path: '/usage', state: null } } }));
    await key({ key: 'Escape' });
    expect(here).toBe('/usage');
    await act(async () => go('/sessions/s1'));
    await key({ key: 'Escape' });
    expect(here).toBe('/sessions/s1');
  });

  it('한글을 치는 중의 키는 받지 않는다', async () => {
    await open('/');
    await act(async () => go('/sessions/s1', { state: { from: { path: '/usage', state: null } } }));
    await key({ key: 'Escape', isComposing: true });
    await key({ key: 'Escape', keyCode: 229 } as KeyboardEventInit);
    expect(here).toBe('/sessions/s1');
  });

  it.each([['/#limits', '/usage/limit'], ['/usage#limits', '/usage/limit'], ['/weekly', '/usage/week'], ['/meta-docs/tools', '/docs/tools'], ['/?session=s1', '/sessions/s1'], ['/sessions/s1?turn=t1', '/sessions/s1/all/t1']])('옛 주소 %s 는 %s 로 간다', async (old, now) => {
    await open(old);
    expect(here).toBe(now);
    expect(q('.pane')).not.toBeNull();
  });

  it('옛 주소를 바꿔 보낼 때 온 곳을 지킨다', async () => {
    await open('/usage/full');
    const from = { from: { path: '/usage/full', state: null } };
    await act(async () => go('/sessions/s1?turn=t1', { state: from }));
    expect(here).toBe('/sessions/s1/all/t1');
    expect(state).toEqual(from);
    await key({ key: 'Escape' });
    expect(here).toBe('/usage/full');
  });

  it('찾은 것에서 넘어온 화면의 돌아가기 이름은 「찾기」다', async () => {
    await open('/');
    await act(async () => go('/docs', { state: { from: { path: '/find?q=a', state: null } } }));
    expect(q('.pane-back')!.textContent).toBe('ui:window.find');
  });

  it('알림·가리기·도움말은 설정 안에 있고, 도움말 단추가 창을 연다', async () => {
    await open('/settings');
    await vi.waitFor(() => expect(q('.settings-tools')).not.toBeNull());
    for (const one of ['[data-alerts-toggle]', '[data-privacy-mask-toggle]', '[data-help-open]']) expect(q(`.settings-tools ${one}`), one).not.toBeNull();
    act(() => q('[data-help-open]')!.click());
    expect(q('#kbdHelpBackdrop')).not.toBeNull();
    await key({ key: 'Escape' });
    expect(q('#kbdHelpBackdrop')).toBeNull();
  });
});

describe('문구', () => {
  it.each(LANGS)('%s — 메뉴 이름이 옆 메뉴 폭에 한 줄로 든다', (lang) => {
    // 14px 굵은 글자: 한글·한자 14px, 로마자 8px 로 넉넉히 잡는다. 쓸 수 있는 폭은 168 - 24 - 20, 수가 붙는 「지금」은 24 를 더 뺀다.
    const width = (s: string): number => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 14 : 8), 0);
    for (const p of [...MENU_PAGES, 'settings']) expect(width(msg(lang, `ui:window.${p}`)!)).toBeLessThanOrEqual(p === 'now' ? 100 : 124);
  });
});
