/**
 * shell-stable.test.tsx — 화면을 옮길 때 틀이 비거나 줄었다 늘지 않는다.
 *
 * 단정: 화면 숨김을 정하는 body 속성은 새 화면이 그려지기 전에 바뀐다. 칸 너비는 접기를 누른 화면에서만 움직인다.
 *   늦게 받는 화면의 대기 자리는 최종 화면과 바깥 틀이 같고, 미리 받아 둔 화면은 대기 자리를 거치지 않는다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Suspense, act, useEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { AppShell } from '../AppShell';
import { RouteFrame } from '../RouteFrame';
import { preloadable } from '../preloadable';
import { SessionsLayout } from '../SessionsLayout';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { SettingsLayout } from '../SettingsLayout';
import { useAppStore } from '../../stores/app-store';
import { initialSSEState, useSSEStore } from '../../stores/sse-store';

const realFetch = globalThis.fetch;
const realEventSource = globalThis.EventSource;
let container: HTMLDivElement;
let root: Root;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  globalThis.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
  globalThis.EventSource = class { addEventListener(): void {} removeEventListener(): void {} close(): void {} } as unknown as typeof EventSource;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
  globalThis.EventSource = realEventSource;
});

describe('화면을 옮길 때', () => {
  let go: NavigateFunction;
  let seen: Array<[path: string, mode: string | undefined]>;
  /** 자식의 effect 는 껍데기의 effect 보다 먼저 돈다 — 여기서 보이는 속성이 그려질 때의 속성이다. */
  function Probe(): ReactElement {
    const { pathname } = useLocation();
    go = useNavigate();
    useEffect(() => { seen.push([pathname, document.body.dataset.appMode]); }, [pathname]);
    return <div />;
  }
  const layout = (): string => container.querySelector('.main-layout')!.className;

  beforeEach(() => {
    seen = [];
    act(() => root.render(<MemoryRouter initialEntries={['/docs']}><AppShell><Probe /></AppShell></MemoryRouter>));
  });

  it('첫 상태를 받기 전에는 한도 칸 자리에 스켈레톤이 있다', () => {
    expect(container.querySelector('.status-actions > .quota-chip .sk')).not.toBeNull();
  });

  it('⌘F 는 세션 화면과 문서 건강에서만 찾기로 이어진다', () => {
    const signal = (): number => useAppStore.getState().searchFocusSignal;
    const find = (): void => act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true, cancelable: true })); });
    const reached = ['/docs', '/sessions', '/', '/settings', '/weekly'].filter((path) => {
      act(() => go(path));
      const before = signal();
      find();
      return signal() > before;
    });
    expect(reached).toEqual(['/docs', '/sessions']);
  });

  it('body 속성이 새 화면과 함께 바뀐다', () => {
    act(() => go('/sessions'));
    act(() => go('/settings'));
    act(() => go('/docs'));
    expect(seen).toEqual([['/docs', 'metadocs'], ['/sessions', 'browse'], ['/settings', 'settings'], ['/docs', 'metadocs']]);
  });

  it('칸 너비는 접기를 누른 화면에서만 움직이고, 옮기면 바로 제 폭이다', () => {
    expect(layout()).not.toContain('panel-moves');
    act(() => container.querySelector<HTMLButtonElement>('#btnPanelCollapse')!.click());
    expect(layout()).toContain('left-panel-hidden');
    expect(layout()).toContain('panel-moves');
    act(() => go('/sessions'));
    expect(layout()).toContain('left-panel-hidden');
    expect(layout()).not.toContain('panel-moves');
  });
});

describe('문서 건강과 세션을 번갈아 열 때', () => {
  let go: NavigateFunction;
  function Screens(): ReactElement {
    const { pathname } = useLocation();
    go = useNavigate();
    return pathname === '/docs' ? <MetaDocsLayout /> : <SessionsLayout />;
  }
  /** 왼쪽 칸의 자리와 크기를 정하는 것 — 격자 클래스, 격자에 놓이는 칸의 순서, 폭 변수. */
  const frame = (): string => {
    const grid = container.querySelector('.main-layout')!;
    const cells = [...grid.children].filter((e) => !e.classList.contains('sidebar-edge-toggle'));
    const kind = (e: Element): string => (e.matches('.left-panel') ? '왼쪽' : e.matches('.right-panel, .meta-docs-root') ? '오른쪽' : e.tagName);
    const shape = grid.className.replace(' main-layout--sessions', ''); // 폭 960 미만에서만 쓰는 표시
    return `${shape} | ${cells.map(kind).join('+')} | ${document.documentElement.style.getPropertyValue('--left-panel-width')}`;
  };
  const roundTrips = (): string[] => {
    act(() => root.render(<MemoryRouter initialEntries={['/docs']}><AppShell><Screens /></AppShell></MemoryRouter>));
    const seen = new Set([frame()]);
    for (let i = 0; i < 20; i += 1) {
      act(() => go('/sessions'));
      seen.add(frame());
      act(() => go('/docs'));
      seen.add(frame());
    }
    return [...seen];
  };
  afterEach(() => {
    localStorage.clear();
    document.documentElement.style.removeProperty('--left-panel-width');
  });

  it('20번 오가도 왼쪽 칸의 틀이 한 가지다', () => {
    expect(roundTrips()).toEqual(['main-layout | 왼쪽+오른쪽 | ']);
  });
  it('끌어서 바꾼 폭도 두 화면이 같다', () => {
    localStorage.setItem('spyglass:sessions-list-width', '300');
    expect(roundTrips()).toEqual(['main-layout | 왼쪽+오른쪽 | 300px']);
  });
  it('왼쪽 칸 폭은 css 한 곳에서만 정한다', () => {
    const dir = join(__dirname, '../../../assets/css');
    const defs = readdirSync(dir).filter((f) => f.endsWith('.css'))
      .flatMap((f) => (readFileSync(join(dir, f), 'utf8').match(/^\s*--left-panel-width\s*:/gm) ?? []).map(() => f));
    expect(defs).toEqual(['design-tokens.css']);
  });
});

describe('늦게 받는 화면의 대기 자리', () => {
  /** 바깥 틀 = 화면이 그리드에 바로 놓는 칸들의 태그·id·화면 클래스. */
  const frame = (screen: ReactElement, path: string): string[] => {
    act(() => root.render(<MemoryRouter initialEntries={[path]}>{screen}</MemoryRouter>));
    return [...container.children].map((e) => `${e.tagName}#${e.id}.${[...e.classList].filter((c) => c !== 'layout-loading').join('.')}`);
  };
  it.each([
    ['/docs', <MetaDocsLayout key="d" />],
    ['/settings', <SettingsLayout key="s" />],
  ])('"%s" 는 최종 화면과 바깥 틀이 같다', (path, screen) => {
    const waiting = frame(<RouteFrame />, path);
    expect(waiting.length).toBeGreaterThan(0);
    expect(frame(screen, path)).toEqual(waiting);
  });

  it('미리 받아 둔 화면은 대기 자리를 거치지 않는다', async () => {
    let waits = 0;
    const Waiting = (): null => { waits += 1; return null; };
    const Screen = preloadable(() => Promise.resolve(() => <p>화면</p>));
    await Screen.preload();
    act(() => root.render(<Suspense fallback={<Waiting />}><Screen /></Suspense>));
    expect(container.textContent).toBe('화면');
    expect(waits).toBe(0);
  });

  it('미리 받지 못했으면 대기 자리를 보이고, 받으면 그린다', async () => {
    const Screen = preloadable(() => Promise.resolve(() => <p>화면</p>));
    act(() => root.render(<Suspense fallback={<i>대기</i>}><Screen /></Suspense>));
    expect(container.textContent).toBe('대기');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(container.querySelector('p')!.textContent).toBe('화면');
  });
});

describe('공통 레이아웃 css', () => {
  const css = (f: string): string => readFileSync(join(__dirname, '../../../assets/css', f), 'utf8');
  const rule = (file: string, selector: string): string => {
    const at = css(file).indexOf(`\n${selector} {`);
    expect(at, selector).toBeGreaterThanOrEqual(0);
    return css(file).slice(at, css(file).indexOf('}', at));
  };
  it('칸 너비 전환은 접기를 누른 때만 걸린다', () => {
    expect(rule('layout.css', '.main-layout')).not.toContain('transition');
    expect(rule('layout.css', '.main-layout.panel-moves')).toContain('grid-template-columns');
  });
  it('목록 표와 상세는 전환 없이 바뀐다', () => {
    expect(rule('default-view.css', '.right-view')).not.toMatch(/transition|transform/);
  });
  it('목록 표와 상세를 담은 상자는 보이지 않고 고른 쪽만 보인다 — 상세 차트가 들어와 상자가 내려가도 움직인 것이 아니다', () => {
    expect(rule('default-view.css', '.content-switcher, .right-view')).toContain('visibility: hidden');
    const shown = css('default-view.css').indexOf('.right-view.active { visibility: visible; }');
    expect(shown).toBeGreaterThan(css('default-view.css').indexOf('.content-switcher, .right-view {'));
  });
  it.each([
    ['default-view.css', '.feed-body'], ['default-view.css', '.session-requests-body'], ['left-panel.css', '.panel-body'],
    ['detail-view.css', '.detail-content'], ['layout.css', '.main-layout--single > .right-panel'],
  ])('%s %s 는 스크롤 막대 자리를 늘 잡아 둔다', (file, selector) => {
    expect(rule(file, selector)).toContain('scrollbar-gutter: stable');
  });
  it('상단 오른쪽 묶음과 업데이트 완료 띠는 다른 칸을 밀지 않는다', () => {
    expect(rule('shell.css', '.status-actions')).toContain('display: contents');
    expect(rule('shell.css', '.notice[data-band="done"]')).toContain('position: absolute');
  });
  it('알림 패널이 열린 동안 주간 요약 띠를 감춘다 — 덮인 띠의 닫기 단추만 옆으로 나오지 않는다', () => {
    expect(rule('shell.css', 'body:has(.alerts-fly) .notice[data-band="weekly"]')).toContain('visibility: hidden');
  });
  it('「* + *」처럼 아무 요소의 다음 형제를 고르는 규칙은 두지 않는다 — 턴 한 줄이 끼어들 때마다 목록 전체의 스타일을 다시 계산한다', () => {
    const files = (readdirSync(join(__dirname, '../../../assets/css'), { recursive: true }) as string[]).filter((f) => f.endsWith('.css'));
    const found = files.flatMap((f) =>
      (css(f).replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{};]*(?:^|[\s>,(])\*\s*[+~][^{};]*(?=\{)/gm) ?? []).map((sel) => `${f}: ${sel.trim()}`));
    expect(found).toEqual([]);
  });
  it('숫자 폭은 앱 전체에서 같다', () => {
    expect(rule('shell.css', '.app-shell')).toContain('tabular-nums');
  });
});

describe('탭을 한참 숨겼다 다시 볼 때', () => {
  const sources: Array<{ onopen?: () => void; onerror?: () => void; closed: boolean }> = [];
  let hidden: boolean;
  let go: NavigateFunction;
  let resyncsSeen: Array<[path: string, resyncs: number]>;
  function Probe(): ReactElement {
    const { pathname } = useLocation();
    const resyncs = useSSEStore((s) => s.resyncs);
    go = useNavigate();
    useEffect(() => { resyncsSeen.push([pathname, resyncs]); }, [pathname, resyncs]);
    return <div />;
  }
  const show = (on: boolean): void => act(() => { hidden = !on; document.dispatchEvent(new Event('visibilitychange')); });
  const pass = (ms: number): void => act(() => { vi.advanceTimersByTime(ms); });
  const last = () => sources[sources.length - 1];
  const band = (): Element | null => container.querySelector('.error-banner');

  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    sources.length = 0;
    resyncsSeen = [];
    useSSEStore.setState({ ...initialSSEState });
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    globalThis.EventSource = class {
      closed = false;
      constructor() { sources.push(this); }
      addEventListener(): void {}
      close(): void { this.closed = true; }
    } as unknown as typeof EventSource;
    act(() => root.render(<MemoryRouter initialEntries={['/docs']}><AppShell><Probe /></AppShell></MemoryRouter>));
    act(() => last().onopen?.());
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('연결 끊김 띠 없이 놓았다 잇고, 숨은 사이 옮긴 화면이 다시 읽을 신호를 받는다', () => {
    show(false);
    pass(30_000);
    expect(last().closed).toBe(true);
    expect(band()).toBeNull();
    act(() => go('/sessions'));
    show(true);
    expect(sources).toHaveLength(2);
    expect(band()).toBeNull();
    act(() => last().onopen?.());
    expect(resyncsSeen).toEqual([['/docs', 0], ['/sessions', 0], ['/sessions', 1]]);
  });

  it('숨기 직전의 끊김 띠도 다시 볼 때 남아 있지 않다 — 서버가 정말 꺼져 있으면 그때 뜬다', () => {
    act(() => last().onerror?.());
    expect(band()).not.toBeNull();
    show(false);
    pass(30_000);
    show(true);
    expect(band()).toBeNull();
    act(() => last().onerror?.());
    expect(band()).not.toBeNull();
  });
});
