/**
 * reading-place.test.tsx — 목록 위에 새 행이 더해져도 읽던 행이 그 자리에 있다.
 *
 * jsdom 은 배치를 하지 않으므로 상자 200px, 행 38px(data-h 로 바꿈)로 자리를 흉내 낸다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useInsertionEffect, useRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { KeepScreens } from '../../app/KeepScreens';
import { ReadingPlace, useUnseenRows } from '../reading-place';
import { SessionDetailContainer } from '../../features/session-detail/SessionDetailContainer';
import { FIRST_ROWS } from '../../features/session-detail/SessionRequests';
import { turnsView } from '../../features/session-detail/use-session-detail';
import { putView, useViewStore } from '../../stores/view-store';
import { useAppStore } from '../../stores/app-store';
import { ensureDom } from '../../test-support/ensure-dom';

// 문구 대신 키와 값 — 알림에 실린 개수를 본다.
vi.mock('react-i18next', async (original) => {
  const t = (key: string, values?: object): string => (values ? `${key}${JSON.stringify(values)}` : key);
  const api = { t, i18n: { language: 'ko' } };
  return { ...(await original<typeof import('react-i18next')>()), useTranslation: () => api };
});

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOXES = '.box, .session-requests-body, .turn-list, .log-table-wrap';
const height = (el: Element): number => Number((el as HTMLElement).dataset.h ?? 38);
const rect = (top: number, h: number): DOMRect => ({ top, bottom: top + h, height: h, left: 0, right: 0, width: 0, x: 0, y: top }) as DOMRect;
function fakeRect(this: Element): DOMRect {
  if (this.closest('[style*="display: none"]')) return rect(0, 0);
  if (this.matches(BOXES)) return rect(0, 200);
  const box = this.closest(BOXES);
  if (!box || !this.matches('tr, li')) return rect(0, 0);
  let top = 0 - box.scrollTop;
  for (let p = this.previousElementSibling; p; p = p.previousElementSibling) top += height(p);
  return rect(top, height(this));
}

let container: HTMLDivElement;
let root: Root;
const render = (node: ReactElement): Promise<void> => act(async () => { root.render(node); });
const el = (sel: string): HTMLElement => container.querySelector<HTMLElement>(sel)!;
const at = (id: string): number => fakeRect.call(el(`[data-request-id="${id}"]`)).top;
const scroll = (sel: string, top: number): void => {
  el(sel).scrollTop = top;
  act(() => { el(sel).dispatchEvent(new Event('scroll')); });
};

beforeEach(() => {
  useViewStore.setState({ views: new Map() });
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(fakeRect);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  act(() => useAppStore.setState({ detailTab: 'log' }));
});

const ids = (from: number, to: number): string[] => Array.from({ length: from - to + 1 }, (_, i) => `r${from - i}`);
function List({ rows, tall = {}, resetKey }: { rows: string[]; tall?: Record<string, number>; resetKey?: string }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div className="box" ref={box}>
      <table><tbody>{rows.map((id) => <tr key={id} data-request-id={id} data-h={tall[id]} />)}</tbody></table>
      <ReadingPlace box={box} rowsIn="tbody" resetKey={resetKey} />
    </div>
  );
}

/** 화면 /a(주어진 것)와 /b 를 두고 오가는 함수를 준다. onFrame 은 주소가 바뀌는 그리기에서 틀의 DOM 이 바뀔 때 온다. */
async function twoScreens(screen: () => ReactElement, onFrame?: (path: string) => void): Promise<(to: string) => Promise<void>> {
  let go!: NavigateFunction;
  function Screens(): ReactElement {
    go = useNavigate();
    const location = useLocation();
    useInsertionEffect(() => onFrame?.(location.pathname), [location.pathname]);
    return <KeepScreens screens={[['a', screen()], ['b', <p />]]} current={location.pathname === '/b' ? 'b' : 'a'} location={location} fallback={null} />;
  }
  await render(<MemoryRouter><Screens /></MemoryRouter>);
  return (to) => act(async () => { go(to); });
}

describe('ReadingPlace', () => {
  it('내려 읽는 중이면 새 행이 위에 더해져도 보던 행이 그대로다', async () => {
    await render(<List rows={ids(100, 1)} />);
    el('.box').scrollTop = 390;
    const before = at('r88');
    await render(<List rows={ids(103, 1)} />);
    expect([at('r88'), el('.box').scrollTop]).toEqual([before, 390 + 3 * 38]);
  });

  // 행 높이의 소수 부분에 따라 위로도 아래로도 쌓인다. 단위와 다듬는 방향을 모두 돌린다.
  const units = [['정수', 1], ['확대 110%', 1 / 1.1], ['확대 110%·DPR 2.2', 1 / 2.2]] as const;
  const rounds = [['반올림', Math.round], ['올림', Math.ceil], ['내림', Math.floor]] as const;
  const cases = units.flatMap(([u, unit]) => rounds.flatMap(([r, round]) => [39.3, 38.7].map((h) => [u, r, h, unit, round] as const)));
  it.each(cases)('브라우저가 scrollTop 을 다듬어도(%s %s, 행 %spx) 어긋남이 쌓이지 않는다', async (_u, _r, h, unit, round) => {
    const tall = Object.fromEntries(ids(300, 1).map((id) => [id, h]));
    await render(<List rows={ids(100, 1)} tall={tall} />);
    const snap = (v: number): number => round(Number((v / unit).toFixed(6))) * unit;
    let top = snap(390);
    Object.defineProperty(el('.box'), 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = snap(v); } });
    const before = at('r88');
    for (let n = 101; n <= 300; n += 1) {
      await render(<List rows={ids(n, 1)} tall={tall} />);
      expect(Math.abs(at('r88') - before)).toBeLessThan(1);
      if (n % 2) top += 0.2; // 옮긴 뒤에 브라우저가 한 번 더 다듬은 것
    }
    el('.box').scrollTop = top + 100; // 사용자가 스크롤하면 그 자리가 새 기준이다
    const moved = at('r88');
    await render(<List rows={ids(300, 1)} tall={{ ...tall, r300: 80 }} />);
    expect(Math.abs(at('r88') - moved)).toBeLessThan(1);
  });

  it('맨 위를 보고 있으면 새 행이 위에 나타난다', async () => {
    await render(<List rows={ids(100, 1)} />);
    await render(<List rows={ids(101, 1)} />);
    expect([el('.box').scrollTop, at('r101')]).toEqual([0, 0]);
  });

  it('위의 행이 펼쳐지거나 줄어도 보던 행이 그대로고, 그동안 스크롤한 만큼은 되돌리지 않는다', async () => {
    await render(<List rows={ids(100, 1)} />);
    el('.box').scrollTop = 390;
    await render(<List rows={ids(100, 1)} tall={{ r99: 90 }} />);
    expect(el('.box').scrollTop).toBe(390 + 52);
    el('.box').scrollTop = 800;
    await render(<List rows={ids(101, 1)} tall={{ r99: 90 }} />);
    expect(el('.box').scrollTop).toBe(838);
  });

  it('차례가 바뀌는 목록은 맨 위로 뛴 행을 따라가지 않는다', async () => {
    const rows = ids(100, 1);
    await render(<List rows={rows} />);
    el('.box').scrollTop = 380; // r90 이 맨 앞
    await render(<List rows={['r90', ...rows.filter((r) => r !== 'r90')]} />);
    expect(el('.box').scrollTop).toBe(380); // r89 부터는 그대로
    await render(<List rows={['r40', 'r90', ...rows.filter((r) => r !== 'r90' && r !== 'r40')]} />);
    expect(el('.box').scrollTop).toBe(418); // 아래에 있던 행이 위로 뛰면 한 줄 밀린 만큼
  });

  it('반 행쯤 내려간 것은 맨 위로 본다', async () => {
    await render(<List rows={ids(100, 1)} />);
    el('.box').scrollTop = 19;
    await render(<List rows={ids(101, 1)} />);
    expect(el('.box').scrollTop).toBe(19);
  });

  it('보던 행이 모두 사라지거나 필터를 바꾸면 스크롤을 건드리지 않는다', async () => {
    await render(<List rows={ids(100, 1)} resetKey="all" />);
    el('.box').scrollTop = 390;
    await render(<List rows={ids(300, 200)} resetKey="all" />);
    expect(el('.box').scrollTop).toBe(390);
    await render(<List rows={ids(310, 200)} resetKey="tool" />);
    expect(el('.box').scrollTop).toBe(390);
  });

  it('화면을 숨겨 둔 동안 더해진 행도 다시 열 때 밀지 않는다', async () => {
    let rows = ids(100, 1);
    const A = (): ReactElement => <List rows={rows} />;
    const visit = await twoScreens(() => <A />);
    el('.box').scrollTop = 390;
    const before = at('r88');
    await visit('/b');
    expect(at('r88')).toBe(0); // 숨어서 잴 수 없다
    rows = ids(105, 1);
    await visit('/a');
    expect([at('r88'), el('.box').scrollTop]).toEqual([before, 390 + 5 * 38]);
  });

  it('화면이 숨는 그리기에서 틀의 폭이 바뀌어 행 높이가 달라져도 스크롤을 건드리지 않는다', async () => {
    const A = (): ReactElement => <List rows={ids(100, 1)} />;
    const visit = await twoScreens(() => <A />, (path) => {
      for (const row of container.querySelectorAll<HTMLElement>('tr')) row.dataset.h = path === '/b' ? '20' : '38';
    });
    el('.box').scrollTop = 390;
    await visit('/b');
    expect(el('.box').scrollTop).toBe(390);
  });
});

describe('useUnseenRows', () => {
  function Counted({ rows, filter = 'all' }: { rows: string[]; filter?: string }): ReactElement {
    const box = useRef<HTMLDivElement>(null);
    const { reading, count } = useUnseenRows(box, rows.map((id) => ({ id })), filter);
    return <div className="box" ref={box} data-seen={`${reading} ${count}`} />;
  }
  const seen = (): string => el('.box').dataset.seen!;

  it('내려 읽는 동안 위에 더해진 행을 세고, 맨 위로 오거나 필터를 바꾸면 다시 센다', async () => {
    await render(<Counted rows={ids(10, 1)} />);
    await render(<Counted rows={ids(11, 1)} />);
    expect(seen()).toBe('false 0'); // 맨 위에서는 이미 보인다
    scroll('.box', 100);
    await render(<Counted rows={ids(14, 1)} />);
    expect(seen()).toBe('true 3');
    scroll('.box', 200);
    expect(seen()).toBe('true 3'); // 더 내려가도 처음 읽기 시작한 때부터 센다
    await render(<Counted rows={ids(40, 20)} />);
    expect(seen()).toBe('true 21'); // 그 행이 뒤에서 잘려 나갔으면 지금 있는 행이 모두 새것이다
    await render(<Counted rows={ids(40, 20)} filter="tool" />);
    expect(seen()).toBe('true 0');
    scroll('.box', 0);
    expect(seen()).toBe('false 0');
  });
});

describe('세션 상세', () => {
  const turn = (i: number): object => ({
    turn_id: `T${i}`, turn_index: i, started_at: i, prompt: { id: `p${i}`, type: 'prompt', timestamp: i * 100, preview: 'x' },
    items: Array.from({ length: 30 }, (_, k) => ({ kind: 'tool', request: { id: `t${i}-${k}`, type: 'tool_call', tool_name: 'Read', timestamp: i * 100 + k + 1 } })),
  });
  const put = (n: number): Promise<void> => act(async () => { putView(turnsView('live'), { turns: Array.from({ length: n }, (_, i) => turn(i + 1)) as never, prologue: [] }); });
  const tab = (name: string): void => act(() => useAppStore.getState().setDetailTab(name));

  it('다른 탭에 있는 동안 요청이 더해져도 돌아오면 읽던 행이 그 자리다', async () => {
    await put(20);
    act(() => useAppStore.setState({ detailTab: 'requests' }));
    await render(<SessionDetailContainer sessionId="live" />);
    scroll('.session-requests-body', 150 * 38);
    await act(async () => { await new Promise((r) => requestAnimationFrame(r)); });
    const first = [...container.querySelectorAll<HTMLElement>('.session-requests-table tbody tr')][150]!.dataset.requestId!;
    expect(at(first)).toBe(0);
    tab('log');
    await put(23); // 93행이 위에 더해진다
    tab('requests');
    expect(at(first)).toBe(0);
    expect(container.querySelectorAll('.session-requests-table tbody tr').length).toBeGreaterThan(FIRST_ROWS);
    await put(24); // 열어 둔 채로 더해져도 같다
    expect(at(first)).toBe(0);
  });

  it('행을 펼친 뒤 스크롤하지 않고 다른 화면에 다녀와도, 숨은 뒤 늦게 온 스크롤이 있어도 그 자리다', async () => {
    await put(20);
    act(() => useAppStore.setState({ detailTab: 'requests' }));
    const visit = await twoScreens(() => <SessionDetailContainer sessionId="live" />);
    scroll('.session-requests-body', 20 * 38);
    const rows = container.querySelectorAll<HTMLElement>('.session-requests-table tbody tr');
    const read = rows[22]!.dataset.requestId!;
    rows[20]!.dataset.h = '238'; // 맨 앞에 보이는 행을 펼쳤다
    const before = at(read);
    await visit('/b');
    const top = el('.session-requests-body').scrollTop;
    scroll('.session-requests-body', 0);
    el('.session-requests-body').scrollTop = top;
    await visit('/a');
    expect([el('.session-requests-body').scrollTop, at(read)]).toEqual([20 * 38, before]);
  });

  it('흐름 탭을 내려 읽는 동안 새 턴이 와도 보던 턴에 머물고, 맨 위로 오면 최신 턴이다', async () => {
    const selected = (): string | undefined => el('.turn-list .is-selected').dataset.turn;
    await put(3);
    act(() => useAppStore.setState({ detailTab: 'log' }));
    await render(<SessionDetailContainer sessionId="live" />);
    await put(4);
    expect(selected()).toBe('T4'); // 맨 위에서는 따라간다
    scroll('.log-table-wrap', 200);
    await put(5);
    expect(el('#turnLogBody [data-request-id="t4-9"]')).not.toBeNull();
    expect(el('.log-table-wrap').scrollTop).toBe(200);
    scroll('.log-table-wrap', 0);
    expect(el('#turnLogBody [data-request-id="t5-9"]')).not.toBeNull();
  });

  const notice = (): HTMLButtonElement | null => container.querySelector('.scroll-lock-banner button');

  it('요청 탭을 내려 읽는 동안 온 요청 수를 알리고(다른 탭에 있던 동안도), 누르면 맨 위로 간다', async () => {
    await put(20);
    act(() => useAppStore.setState({ detailTab: 'requests' }));
    await render(<SessionDetailContainer sessionId="live" />);
    scroll('.session-requests-body', 20 * 38);
    expect(notice()).toBeNull();
    await put(21);
    expect(notice()!.textContent).toContain('"count":31');
    tab('log');
    await put(22);
    tab('requests');
    expect(notice()!.textContent).toContain('"count":62');
    act(() => notice()!.click());
    scroll('.session-requests-body', el('.session-requests-body').scrollTop); // 브라우저가 보내는 스크롤
    expect([el('.session-requests-body').scrollTop, notice()]).toEqual([0, null]);
  });

  it('흐름 탭을 내려 읽는 동안 온 턴 수를 알리고, 누르면 고른 턴이 있어도 최신 턴으로 간다', async () => {
    await put(3);
    act(() => useAppStore.setState({ detailTab: 'log' }));
    await render(<SessionDetailContainer sessionId="live" />);
    scroll('.log-table-wrap', 200);
    expect(notice()).toBeNull();
    await put(5);
    expect(notice()!.textContent).toContain('"count":2');
    act(() => notice()!.click());
    expect(notice()).toBeNull();
    expect(el('.log-table-wrap').scrollTop).toBe(0);
    expect(el('#turnLogBody [data-request-id="t5-9"]')).not.toBeNull();
  });

  it('다른 세션을 보고 돌아오면 읽던 턴이 아니라 최신 턴이다', async () => {
    await put(3);
    act(() => useAppStore.setState({ detailTab: 'log' }));
    await render(<SessionDetailContainer sessionId="live" />);
    scroll('.turn-list', 60);
    await render(<SessionDetailContainer sessionId="other" />);
    await put(4);
    await render(<SessionDetailContainer sessionId="live" />);
    expect(el('#turnLogBody [data-request-id="t4-9"]')).not.toBeNull();
  });
});
