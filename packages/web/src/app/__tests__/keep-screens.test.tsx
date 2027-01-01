/**
 * keep-screens.test.tsx — 떠난 화면을 떼지 않고 숨겨 두었다가 그대로 다시 보인다.
 *
 * 단정: 다시 열어도 같은 DOM 이고 읽던 자리가 남는다. 숨은 화면은 그리지도, 읽지도, 키를 받지도 않는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useLayoutEffect, useMemo, useRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { AppRoutes } from '../App';
import { KEPT_SCREENS, KeepScreens } from '../KeepScreens';
import { TalksScreen } from '../../features/talks/TalksScreen';
import { ChatRoom } from '../../features/llm-input/ChatRoom';
import { useSSEStore } from '../../stores/sse-store';
import { useAppStore } from '../../stores/app-store';
import { useViewStore } from '../../stores/view-store';
import { StableFrame, saveFrameHeight } from '../../components/StableFrame';
import { Toast } from '../../components/settings/Toast';
import { SystemPromptDetailModal } from '../../features/dashboard/SystemPromptDetailModal';
import { SystemReminderChip } from '../../features/session-detail/SystemReminderChip';
import { TooltipLayer } from '../../hooks/use-tooltip';
import { useTooltipStore } from '../../stores/tooltip-store';
import { ContextChart } from '../../features/dashboard/ContextChart';
import { useDocsHealth } from '../../lib/docs-health-api';
import { useTabScroll } from '../../features/session-detail/use-tab-scroll';
import { BeforeHide, useScreen, useScreenEffect, useWhenHidden } from '../../lib/screen-visible';
import { restTurns } from '../../features/session-detail/rest-turns';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let go: NavigateFunction;
let path = '';
function Nav(): null {
  go = useNavigate();
  path = useLocation().pathname;
  return null;
}
const visit = async (to: string | number): Promise<void> => {
  await act(async () => { go(to as string); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
/** 늦게 받는 화면의 코드가 올 때까지. */
const loaded = (): Promise<void> => vi.waitFor(async () => {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(container.querySelector('.layout-loading')).toBeNull();
}, { timeout: 5_000 });
const hidden = (el: Element | null): boolean => (el as HTMLElement).style.display === 'none';

beforeEach(() => {
  useViewStore.setState({ views: new Map() });
  useSSEStore.setState({ sessions: [], sessionsRange: null, feed: [] });
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default', activeRange: null });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('KeepScreens', () => {
  let renders: Record<string, number>;
  let log: string[];
  function Screen({ name }: { name: string }): ReactElement {
    const { pathname } = useLocation();
    const { visit: nth } = useScreen();
    const feed = useSSEStore((s) => s.feed);
    const box = useRef<HTMLDivElement>(null);
    renders[name] = (renders[name] ?? 0) + 1;
    useScreenEffect(() => {
      log.push(`${name} 켬`);
      return () => { log.push(`${name} 끔`); };
    }, [name]);
    useWhenHidden(() => log.push(`${name} 숨음`));
    useLayoutEffect(() => {
      const shown = [...container.querySelectorAll<HTMLElement>('[data-screen]')].filter((e) => !hidden(e)).map((e) => e.dataset.screen);
      log.push(`${name} 잼: ${shown.join('+')}`);
    }, [name]);
    return <div ref={box} data-screen={name} data-path={pathname} data-nth={nth} data-feed={feed.length} />;
  }
  const SCREENS = [['a', <Screen name="a" />], ['b', <Screen name="b" />]] as const;
  function Two(): ReactElement {
    const location = useLocation();
    return <KeepScreens screens={SCREENS} current={location.pathname.startsWith('/b') ? 'b' : 'a'} location={location} fallback={null} />;
  }
  const at = (name: string): HTMLElement => container.querySelector<HTMLElement>(`[data-screen="${name}"]`)!;

  beforeEach(async () => {
    renders = {};
    log = [];
    await act(async () => { root.render(<MemoryRouter initialEntries={['/a/1']}><Nav /><Two /></MemoryRouter>); });
  });

  it('처음 갈 때 붙이고, 떠나면 같은 DOM 을 숨겨 두었다가 다시 보인다', async () => {
    expect(at('b')).toBeNull();
    const a = at('a');
    await visit('/b/1');
    expect([at('a') === a, hidden(a), hidden(at('b'))]).toEqual([true, true, false]);
    await visit('/a/1');
    expect([at('a') === a, hidden(a), hidden(at('b'))]).toEqual([true, false, true]);
    expect(a.dataset.nth).toBe('2');
  });

  it('숨은 화면은 떠날 때의 주소를 보고, 값이 바뀌어도 그리지 않다가 다시 보일 때 맞춘다', async () => {
    await visit('/b/1');
    const before = renders.a;
    await visit('/b/2');
    act(() => useSSEStore.setState({ feed: [{ id: 'r1' }] as never }));
    expect(renders.a).toBe(before);
    expect(at('a').dataset.path).toBe('/a/1');
    expect(at('b').dataset.feed).toBe('1');
    await visit('/a/9');
    expect([at('a').dataset.path, at('a').dataset.feed]).toEqual(['/a/9', '1']);
  });

  it('새 화면은 앞 화면이 숨은 뒤에 크기를 재고, 숨은 화면의 일은 멈췄다가 다시 보일 때 한 번 돈다', async () => {
    log = [];
    await visit('/b/1');
    expect(log).toEqual(['a 숨음', 'a 끔', 'b 잼: b', 'b 켬']);
    log = [];
    await visit('/a/1');
    expect(log).toEqual(['b 숨음', 'b 끔', 'a 잼: a', 'a 켬']);
  });
});

describe('화면 하나의 오류', () => {
  const open = async (first: ReactElement): Promise<void> => {
    const screens = [['first', first], ['other', <p id="other">다른 화면</p>]] as const;
    function Two(): ReactElement {
      const location = useLocation();
      return <KeepScreens screens={screens} current={location.pathname === '/settings' ? 'other' : 'first'} location={location} fallback={null} />;
    }
    await act(async () => { root.render(<MemoryRouter initialEntries={['/sessions']}><Nav /><Two /></MemoryRouter>); });
  };
  const broken = (): Element | null => container.querySelector('.screen-broken');

  it('「대화」를 연 뒤 다른 화면에서 언어를 바꾸고 돌아와도 찾는 칸이 그대로 선다', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    // 찾는 칸은 너비를 안 뒤에만 글이 들어가는지 잰다.
    const sizes = (['clientWidth', 'clientHeight'] as const).map((name) => vi.spyOn(Element.prototype, name, 'get').mockImplementation(function (this: Element) { return this.classList.contains('kit-field') ? 200 : 0; }));
    const field = (): string | undefined => container.querySelector<HTMLInputElement>('.talks-list [data-pane-search]')?.placeholder;
    await open(<TalksScreen />);
    expect(field()).toBe('ui:talks.search');
    await visit('/settings');
    (globalThis as { __setTestT?: (fn: (key: string) => string) => void }).__setTestT?.((key) => `en ${key}`);
    await visit('/sessions');
    expect([broken(), field()]).toEqual([null, 'en ui:talks.search']);
    sizes.forEach((s) => s.mockRestore());
  });

  it('깨진 화면만 깨졌다고 말하고 다른 화면은 그대로다. 다시 누르거나 돌아오면 다시 그려 본다', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let bad = true;
    function Fragile(): ReactElement { if (bad) throw new Error('깨짐'); return <p id="whole">멀쩡함</p>; }
    const again = (): Promise<void> => act(async () => { broken()!.querySelector('button')!.click(); });
    await open(<Fragile />);
    expect(broken()?.textContent).toContain('ui:screen.broken');
    await again();
    expect(broken()).not.toBeNull();
    await visit('/settings');
    expect([hidden(broken()), container.querySelector('#other')?.textContent]).toEqual([true, '다른 화면']);
    bad = false;
    await visit('/sessions');
    expect([broken(), container.querySelector('#whole')?.textContent]).toEqual([null, '멀쩡함']);
    said.mockRestore();
  });
});

describe('숨기 직전에 재기', () => {
  it('BeforeHide 는 새 화면의 틀로 바뀌기 전에, 숨을 때마다 한 번 부른다', async () => {
    const seen: string[] = [];
    const frame = (): string => container.querySelector<HTMLElement>('#frame')!.className;
    const SCREENS = [['list', <BeforeHide run={() => seen.push(frame())} />], ['other', <p>다른 화면</p>]] as const;
    function Two(): ReactElement {
      const location = useLocation();
      const current = location.pathname === '/other' ? 'other' : 'list';
      return <div id="frame" className={current}><KeepScreens screens={SCREENS} current={current} location={location} fallback={null} /></div>;
    }
    await act(async () => { root.render(<MemoryRouter><Nav /><Two /></MemoryRouter>); });
    expect(seen).toEqual([]);
    await visit('/other');
    expect([seen, frame()]).toEqual([['list'], 'other']);
    await visit('/');
    await visit('/other');
    expect(seen).toEqual(['list', 'list']);
  });
});

describe('쉬는 턴 줄', () => {
  let resized: () => void;
  let list: HTMLOListElement;
  const resting = (): string[] => [...list.querySelectorAll<HTMLElement>('[data-rest]')].map((row) => row.dataset.turn!);
  const setWidth = (px: number): void => { Object.defineProperty(list, 'clientWidth', { value: px, configurable: true }); };

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class {
      constructor(run: () => void) { resized = run; }
      observe(): void {}
      disconnect(): void {}
    });
    list = document.createElement('ol');
    list.innerHTML = '<li data-turn="t3"><p>셋</p></li><li data-turn="t2" aria-busy="true"></li><li data-turn="t1"><p>하나</p></li>';
    container.append(list);
    setWidth(900);
    restTurns(list, 900);
  });

  it('속을 그린 줄만 쉬고, 내용이 바뀐 줄은 다시 배치한다', async () => {
    expect(resting()).toEqual(['t3', 't1']);
    list.querySelector('[data-turn="t1"] p')!.append('더해진 칩');
    await vi.waitFor(() => expect(resting()).toEqual(['t3']));
  });

  it('숨은 동안과 같은 폭에서는 그대로 쉬고, 폭이 바뀌면 모두 다시 배치한다', () => {
    for (const px of [0, 900]) { setWidth(px); resized(); }
    expect(resting()).toEqual(['t3', 't1']);
    setWidth(1200);
    resized();
    expect(resting()).toEqual([]);
  });

  it('배치된 적이 없는 목록은 쉬게 하지 않는다', () => {
    const fresh = list.cloneNode(true) as HTMLOListElement;
    fresh.querySelectorAll('[data-rest]').forEach((row) => row.removeAttribute('data-rest'));
    restTurns(fresh, 0);
    expect(fresh.querySelector('[data-rest]')).toBeNull();
  });
});

describe('남겨 두는 수', () => {
  it('상한을 넘으면 가장 오래전에 본 화면부터 뗀다', async () => {
    const names = Array.from({ length: KEPT_SCREENS + 1 }, (_, i) => `s${i}`);
    const screens = names.map((n) => [n, <p id={n} />] as const);
    function All(): ReactElement {
      const location = useLocation();
      return <KeepScreens screens={screens} current={location.pathname.slice(1)} location={location} fallback={null} />;
    }
    await act(async () => { root.render(<MemoryRouter initialEntries={['/s0']}><Nav /><All /></MemoryRouter>); });
    for (const n of names.slice(1, -1)) await visit(`/${n}`);
    await visit('/s0');
    await visit(`/${names[KEPT_SCREENS]}`);
    expect([...container.querySelectorAll('p')].map((e) => e.id)).toEqual(names.filter((n) => n !== 's1'));
  });
});

/** 설정 화면이 읽는 주소. */
const SETTINGS = /settings|hooks|proxy|status|doctor/;

describe('메뉴의 화면', () => {
  let asked: string[];
  let answer: (url: string) => Promise<unknown> | unknown;
  beforeEach(async () => {
    asked = [];
    answer = () => null;
    vi.stubGlobal('fetch', vi.fn(async (u: RequestInfo | URL) => {
      asked.push(String(u));
      const data = await answer(String(u));
      if (SETTINGS.test(String(u))) return new Response('{}', { status: 500 });
      return new Response(JSON.stringify({ success: true, status: 'ready', data }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
  });
  const open = async (first: string): Promise<void> => {
    await act(async () => { root.render(<MemoryRouter initialEntries={[first]}><Nav /><AppRoutes /></MemoryRouter>); });
    await loaded();
  };

  it('오가도 네 화면의 DOM 이 그대로고 하나만 보인다', async () => {
    await open('/');
    const paths = ['/', '/sessions', '/docs', '/settings'];
    const tops = (): HTMLElement[] => [...container.children].filter((e) => !hidden(e)) as HTMLElement[];
    const first = new Map<string, HTMLElement[]>();
    for (const p of paths) {
      await visit(p);
      await loaded();
      first.set(p, tops());
    }
    for (const p of [...paths, ...paths]) {
      await visit(p);
      const now = tops();
      expect(now.length).toBe(first.get(p)!.length);
      now.forEach((e, i) => expect(e).toBe(first.get(p)![i]));
    }
  });

  it('숨은 화면은 창을 다시 볼 때 읽지 않는다', async () => {
    await open('/sessions');
    asked = [];
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(asked.length).toBeGreaterThan(0);
    await visit('/settings');
    asked = [];
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(asked.filter((u) => !SETTINGS.test(u))).toEqual([]);
  });

  for (const p of ['/sessions', '/sessions/s1', '/docs', '/docs/7', '/settings']) {
    it(`${p} — 다시 보일 때 같은 것을 두 번 읽지 않고, 숨은 동안에는 새 기록이 와도 읽지 않는다`, async () => {
      const away = p === '/settings' ? '/docs' : '/settings';
      await open(p);
      await visit(away);
      await loaded();
      asked = [];
      act(() => useSSEStore.setState((s) => ({ feed: [{ id: 'new', session_id: 's1' }, ...s.feed] as never })));
      await act(async () => { await new Promise((r) => setTimeout(r, 700)); }); // 새 기록을 모으는 시간(0.5초)보다 길게
      expect(asked.filter((u) => SETTINGS.test(u) === (p === '/settings'))).toEqual([]);
      asked = [];
      await visit(p);
      const seen = asked.map((u) => u.replace(/\d{10,}/g, 'T'));
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.filter((u, i) => seen.indexOf(u) !== i)).toEqual([]);
    });
  }

  it('문서 상세를 열어 둔 채 세션 화면에서 Esc 를 눌러도 주소가 그대로다', async () => {
    await open('/docs/11');
    await visit('/sessions');
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(path).toBe('/sessions');
    await visit(-1);
    expect(path).toBe('/docs/11');
  });

  it('옛 주소는 새 주소로 한 번 옮긴다', async () => {
    await open('/meta-docs/11');
    expect(path).toBe('/docs/11');
    await visit('/sessions/s1');
    await visit('/docs');
    await visit(-1);
    expect(path).toBe('/sessions/s1');
  });
});

describe('숨은 화면의 다시 읽기', () => {
  function Reader(): ReactElement {
    const { status } = useDocsHealth({ from: 1, to: 2, project: null } as never, 'x');
    return <p>{status}</p>;
  }
  it('「계산 중」 재시도는 숨으면 멈추고, 다시 보이면 한 번 읽는다', async () => {
    const calls = vi.fn(async () => new Response(JSON.stringify({ success: true, status: 'computing', retry_after_ms: 20 }), { status: 202, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', calls);
    const SCREENS = [['docs', <Reader />], ['other', <p>다른 화면</p>]] as const;
    function Two(): ReactElement {
      const location = useLocation();
      return <KeepScreens screens={SCREENS} current={location.pathname === '/other' ? 'other' : 'docs'} location={location} fallback={null} />;
    }
    const rest = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
    await act(async () => { root.render(<MemoryRouter><Nav /><Two /></MemoryRouter>); });
    await rest(1_200);
    expect(calls.mock.calls.length).toBeGreaterThan(1);
    await visit('/other');
    calls.mockClear();
    await rest(1_200);
    expect(calls).not.toHaveBeenCalled();
    calls.mockImplementation(() => new Promise<never>(() => {}));
    await visit('/');
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('상세 탭은 숨기 전에 읽던 자리 그대로다', async () => {
    function Tab(): ReactElement {
      const { boxProps } = useTabScroll('s1', 'flow');
      return <div id="box" {...boxProps} />;
    }
    const SCREENS = [['detail', <Tab />], ['other', <p>다른 화면</p>]] as const;
    function Two(): ReactElement {
      const location = useLocation();
      return <KeepScreens screens={SCREENS} current={location.pathname === '/other' ? 'other' : 'detail'} location={location} fallback={null} />;
    }
    await act(async () => { root.render(<MemoryRouter><Nav /><Two /></MemoryRouter>); });
    const box = container.querySelector<HTMLElement>('#box')!;
    for (const top of [300, 120]) {
      act(() => { box.scrollTop = top; box.dispatchEvent(new Event('scroll', { bubbles: true })); });
      await visit('/other');
      await visit('/');
      expect(box.scrollTop).toBe(top);
    }
  });
});

describe('기억한 높이로 잡은 틀', () => {
  it('짧은 답이 와도 보는 동안은 그 높이를 지키고, 나갔다 오면 실제 높이로 돌아간다', async () => {
    saveFrameHeight('list', 612);
    function List(): ReactElement {
      const waiting = useSSEStore((s) => s.feed.length === 0);
      return <StableFrame id="list" pending={waiting}><p>목록</p></StableFrame>;
    }
    const SCREENS = [['list', <List />], ['other', <p>다른 화면</p>]] as const;
    function Two(): ReactElement {
      const location = useLocation();
      return <KeepScreens screens={SCREENS} current={location.pathname === '/other' ? 'other' : 'list'} location={location} fallback={null} />;
    }
    await act(async () => { root.render(<MemoryRouter><Nav /><Two /></MemoryRouter>); });
    act(() => useSSEStore.setState({ feed: [{ id: 'r1' }] as never }));
    const frame = container.querySelector<HTMLElement>('.stable-frame')!;
    expect(frame.style.minHeight).toBe('612px');
    await visit('/other');
    await visit('/');
    expect(frame.style.minHeight).toBe('');
  });

  it('높이를 모르는 조건을 기다리다 나갔다 와도 잡아 둔 높이 그대로다', async () => {
    const box = (id: string, pending: boolean): ReactElement => <StableFrame id={id} pending={pending}><p>목록</p></StableFrame>;
    function List(): ReactElement {
      const range = useAppStore((s) => s.selectedProject);
      return range ? box('wait-b', true) : box('wait-a', false);
    }
    const SCREENS = [['list', <List />], ['other', <p>다른 화면</p>]] as const;
    function Two(): ReactElement {
      const location = useLocation();
      return <KeepScreens screens={SCREENS} current={location.pathname === '/other' ? 'other' : 'list'} location={location} fallback={null} />;
    }
    await act(async () => { root.render(<MemoryRouter><Nav /><Two /></MemoryRouter>); });
    const frame = container.querySelector<HTMLElement>('.stable-frame')!;
    Object.defineProperty(frame, 'offsetHeight', { value: 480 });
    act(() => useAppStore.setState({ selectedProject: 'hub' }));
    expect(frame.style.height).toBe('480px');
    await visit('/other');
    await visit('/');
    expect([frame.style.height, frame.hasAttribute('data-hold')]).toEqual(['480px', false]);
  });
});

describe('body 에 띄운 것', () => {
  /** 화면 하나에 띄우고 다른 화면으로 옮긴다. 말풍선 층은 실제처럼 화면 밖에 둔다. */
  async function mount(screen: ReactElement): Promise<void> {
    const SCREENS = [['one', screen], ['other', <p>다른 화면</p>]] as const;
    function Two(): ReactElement {
      const location = useLocation();
      return (
        <>
          <KeepScreens screens={SCREENS} current={location.pathname === '/other' ? 'other' : 'one'} location={location} fallback={null} />
          <TooltipLayer closeKey={location.key} />
        </>
      );
    }
    await act(async () => { root.render(<MemoryRouter><Nav /><Two /></MemoryRouter>); });
  }
  const onBody = (sel: string): HTMLElement | null => document.body.querySelector<HTMLElement>(sel);

  it('시스템 프롬프트 창을 연 채 떠나면 창이 사라지고, 그동안 Esc 를 받지 않는다', async () => {
    const close = vi.fn();
    await mount(<SystemPromptDetailModal hash="h1" loading detail={null} onClose={close} />);
    expect(onBody('#sysLibDetailModal')).not.toBeNull();
    await visit('/other');
    expect(onBody('#sysLibDetailModal')).toBeNull();
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(close).not.toHaveBeenCalled();
  });

  it('「복사함」 알림이 다른 화면에 남지 않는다', async () => {
    await mount(<Toast message="복사함" />);
    expect(onBody('.settings-toast')).not.toBeNull();
    await visit('/other');
    expect(onBody('.settings-toast')).toBeNull();
  });

  it('열어 둔 팝오버가 사라지고, 돌아오면 닫혀 있다', async () => {
    await mount(<SystemReminderChip turnIndex={1} reminders={['알림 글']} />);
    act(() => container.querySelector<HTMLElement>('.turn-system-reminder-chip')!.click());
    expect(onBody('.turn-system-reminder-popover')!.hidden).toBe(false);
    await visit('/other');
    expect(onBody('.turn-system-reminder-popover')).toBeNull();
    await visit('/');
    expect(onBody('.turn-system-reminder-popover')!.hidden).toBe(true);
  });

  it('말풍선이 떠 있을 때 주소를 옮기면 설명도 차트 수치도 닫힌다', async () => {
    await mount(<button type="button" data-tip="설명 글">단추</button>);
    const hover = (): void => act(() => { container.querySelector('[data-tip]')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    hover();
    expect(onBody('.stat-tooltip')).not.toBeNull();
    await visit('/other');
    expect(onBody('.stat-tooltip')).toBeNull();
    await visit('/');
    act(() => useTooltipStore.getState().setPointHover({ kind: 'timeline', detail: { label: '09:00', count: 3, clientX: 1, clientY: 1 } }));
    expect(onBody('.stat-tooltip')).not.toBeNull();
    await visit('/other');
    expect(onBody('.stat-tooltip')).toBeNull();
  });
});

describe('차트', () => {
  it('숨은 동안에는 값이 바뀌어도 그리지 않고, 다시 보일 때 그리기 전에 한 번 그린다', async () => {
    const draw = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    let drawnAt = 0;
    function Charted(): ReactElement {
      useScreenEffect(() => { drawnAt = draw.mock.calls.length; }, []);
      const count = useSSEStore((s) => s.feed.length);
      const turns = useMemo(() => Array.from({ length: count }, (_, i) => ({ turn_index: i, prompt: { context_tokens: 1_000 } })) as never, [count]);
      return <ContextChart turns={turns} sessionKey="s1" />;
    }
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    useSSEStore.setState({ feed: [{ id: 'r1' }] as never });
    const SCREENS = [['chart', <Charted />], ['other', <p>다른 화면</p>]] as const;
    function Two(): ReactElement {
      const location = useLocation();
      return <KeepScreens screens={SCREENS} current={location.pathname === '/other' ? 'other' : 'chart'} location={location} fallback={null} />;
    }
    await act(async () => { root.render(<MemoryRouter><Nav /><Two /></MemoryRouter>); });
    expect(draw).toHaveBeenCalled();
    await visit('/other');
    draw.mockClear();
    act(() => useSSEStore.setState({ feed: [{ id: 'r2' }, { id: 'r1' }] as never }));
    expect(draw).not.toHaveBeenCalled();
    await visit('/');
    expect(drawnAt).toBe(1); // useEffect 는 그린 뒤에 돈다 — 그때 이미 그려져 있었다
    expect(draw).toHaveBeenCalledTimes(1);
    draw.mockRestore();
  });
});

describe('원본 대화', () => {
  it('중간을 읽다 나갔다 와도 그 자리다', async () => {
    const jump = vi.fn();
    const real = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = jump as never;
    const messages = [{ role: 'user', content: '안녕' }, { role: 'assistant', content: '네' }] as never;
    const SCREENS = [['chat', <ChatRoom messages={messages} search="" conversationKey="s1" />], ['other', <p>다른 화면</p>]] as const;
    function Two(): ReactElement {
      const location = useLocation();
      return <KeepScreens screens={SCREENS} current={location.pathname === '/other' ? 'other' : 'chat'} location={location} fallback={null} />;
    }
    await act(async () => { root.render(<MemoryRouter><Nav /><Two /></MemoryRouter>); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(jump).toHaveBeenCalled();
    jump.mockClear();
    await visit('/other');
    await visit('/');
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(jump).not.toHaveBeenCalled();
    HTMLElement.prototype.scrollTo = real;
  });
});
