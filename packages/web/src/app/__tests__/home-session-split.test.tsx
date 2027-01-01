/**
 * home-session-split.test.tsx — 홈과 세션 화면을 가른 뒤 지켜야 할 것(5.2 4a-1, 개발 주의점 D1·D11, 컨펌 K2)
 *
 * 재현한 문제(나누기 전 BrowseLayout 하나가 '/'·'/sessions/:id' 를 함께 그렸다):
 *  - 세션 상세로 바로 들어가도 홈 조회(/api/home/summary·stats/cache·model-usage·usage/today·requests·지금 볼 것)가 돌았다.
 *  - 상세를 닫으면(← · Esc) 세션 목록이 아니라 홈(/)으로 갔다.
 *  - 홈 진입 때 지금 볼 것이 활동 중·막힌 곳을 두 번 읽었다(세션 시드가 도착하며 다시 읽기 신호가 바뀜).
 *  - 홈 숫자가 왼쪽 프로젝트 선택을 따라 좁혀졌다(K2: 홈은 늘 모든 프로젝트).
 *
 * 하네스: 라우트(AppRoutes)와 주소 맞추기(BrowseRouteSync)를 MemoryRouter 로 실제 마운트하고 fetch 대역으로 URL 을 모은다.
 *   Esc 는 AppShell 과 같은 방식(현재 칸이 세션일 때만 표 검색이 있다)으로 useKeyboardShortcuts 를 붙인다.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { AppRoutes } from '../App';
import { BrowseRouteSync } from '../BrowseRouteSync';
import { pathToRailPage } from '../AppRail';
import { useKeyboardShortcuts } from '../use-keyboard-shortcuts';
import { useAppStore } from '../../stores/app-store';
import { useSSEStore } from '../../stores/sse-store';
import { useViewStore } from '../../stores/view-store';
import { statusEnvelope } from '../../test-support/status-fixture';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();

const NOW = Date.now();
const SESSIONS = [
  { id: 'a1', project_name: 'alpha', started_at: NOW - 5000, last_activity_at: NOW - 1000, ended_at: null, total_tokens: 10 },
  { id: 'b1', project_name: 'beta', started_at: NOW - 5000, last_activity_at: NOW - 500, ended_at: NOW - 100, total_tokens: 20 },
];
const PROJECTS = [
  { project_name: 'alpha', total_tokens: 10, active_count: 1, session_count: 1 },
  { project_name: 'beta', total_tokens: 20, active_count: 0, session_count: 1 },
];
const req = (id: string, session: string) => ({ id, session_id: session, type: 'prompt', timestamp: NOW - 100, preview: id });

let urls: string[] = [];
/** 세션 상세가 받는 턴. */
let turns: unknown[] = [];
const realFetch = globalThis.fetch;
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

/** 기록이 있는 서버(시작하기 아님) — 상태 칸이 '받은 기록 있음' 이어야 홈 1차 자리가 그려진다. */
function statusWithRecords(): unknown {
  const env = statusEnvelope();
  for (const i of env.data.items as Array<{ id: string; detail: Record<string, unknown> }>) {
    if (i.id === 'hooks') i.detail.lastEventAt = 1;
    if (i.id === 'proxy') i.detail.lastRequestAt = 1;
  }
  return env;
}

function stubFetch(): void {
  globalThis.fetch = vi.fn(async (u: RequestInfo | URL) => {
    const url = typeof u === 'string' ? u : u.toString();
    urls.push(url);
    const { pathname, searchParams } = new URL(url, 'http://x');
    const project = searchParams.get('project');
    if (pathname === '/api/status') return json(statusWithRecords());
    let data: unknown = [];
    if (pathname === '/api/home/summary') data = { recent: { totalRequests: 0, p95DurationMs: null, errorRate: null }, today: { totalTokens: 0, tokensEstimated: false, tokenBreakdown: {} } };
    else if (pathname === '/api/projects') data = PROJECTS;
    else if (pathname === '/api/sessions') data = SESSIONS;
    else if (pathname === '/api/sessions/active') data = [SESSIONS[0]];
    else if (pathname === '/api/requests') data = project === 'beta' ? [req('rb', 'b1')] : [req('ra', 'a1'), req('rb', 'b1')];
    else if (pathname === '/api/stats/cache') data = { hitRate: 0.5, cacheReadTokens: 1, cacheCreationTokens: 1, savingsTokens: 1, savingsRate: 0.5 };
    else if (pathname === '/api/usage/top-sessions') data = [{ session_id: 'a1', weight: 10, tokens: 20, project_name: 'alpha' }];
    else if (pathname === '/api/requests/top') data = [{ id: 'r1', session_id: 'a1', turn_id: 'a1-T1', tokens_total: 20, tool_name: 'Write', type: 'tool_call' }];
    else if (pathname === '/api/friction') data = { totals: {}, repeated_failures: [], top_failing_tools: [], by_session: [] };
    else if (pathname === '/api/usage/today') data = {
      weight: 1200, tokens: 2000, typical_weight: null, ratio: null, days_of_history: 3, as_of: NOW, day_start: NOW - 3_600_000,
      days: [{ day_start: NOW - 3_600_000, weight: 1200 }], top_sessions: [],
    };
    else if (pathname.endsWith('/turns')) data = turns;
    return json({ success: true, data });
  }) as unknown as typeof fetch;
}

let where = '';
let go: NavigateFunction = () => {};
function Probe(): null {
  const loc = useLocation();
  where = `${loc.pathname}${loc.search}`;
  go = useNavigate();
  return null;
}
/** AppShell 과 같은 결선 — 표 검색은 세션 칸에서만 있다. */
function Keys(): null {
  const { pathname } = useLocation();
  useKeyboardShortcuts({ helpOpen: false, onToggleHelp: () => {}, onCloseHelp: () => {}, feedSearch: pathToRailPage(pathname) === 'sessions' });
  return null;
}

let container: HTMLDivElement;
let root: Root;

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
async function mount(path: string): Promise<void> {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <BrowseRouteSync />
        <Keys />
        <AppRoutes />
        <Probe />
      </MemoryRouter>,
    );
  });
  await flush();
}
function escape(): void {
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
}
const paths = (): string[] => urls.map((u) => new URL(u, 'http://x').pathname);
const count = (p: string): number => paths().filter((x) => x === p).length;
/** 홈 지금 볼 것의 마찰 읽기 — 세션 상세 마찰 배지(session_id=)와 구분한다. */
// 홈 「지금 볼 것」 막힌 곳(HomePulse) — /api/friction?from=… (세션 지정 없음).
const pulseFriction = (): number =>
  urls.filter((u) => { const x = new URL(u, 'http://x'); return x.pathname === '/api/friction' && x.searchParams.has('from') && !x.searchParams.has('session_id'); }).length;
// 세션 목록 막힘 배지(S7, lib/friction-api.ts useFrictionBySession) — 매개변수 없는 /api/friction(서버 기본 최근 하루).
//   세션 화면 왼쪽 목록 몫이라 /sessions/:id 에서도 읽는다. 홈 펄스 조회와는 다른 조회다.
const listFriction = (): number =>
  urls.filter((u) => { const x = new URL(u, 'http://x'); return x.pathname === '/api/friction' && x.search === ''; }).length;
const projectOf = (p: string): Array<string | null> =>
  urls.filter((u) => new URL(u, 'http://x').pathname === p).map((u) => new URL(u, 'http://x').searchParams.get('project'));

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  urls = [];
  turns = [];
  stubFetch();
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default', searchQuery: '', activeRange: 'all' as never, turnFocus: null });
  useSSEStore.setState({ sessions: [], feed: [] } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

describe('세션 상세 직접 진입 — 홈 조회가 돌지 않는다(숨은 홈 조회)', () => {
  it('/sessions/:id 로 바로 들어오면 홈 숫자·최근 요청 표·지금 볼 것을 읽지 않는다', async () => {
    await mount('/sessions/a1');
    expect(where).toBe('/sessions/a1');
    for (const p of ['/api/home/summary', '/api/stats/cache', '/api/metrics/model-usage', '/api/usage/today', '/api/requests', '/api/sessions/active']) {
      expect([p, count(p)]).toEqual([p, 0]);
    }
    expect(pulseFriction()).toBe(0);
    // 왼쪽 목록은 세션 화면 것이라 읽는다(세션 목록·프로젝트 목록·목록 막힘 배지).
    expect(listFriction()).toBe(1);
    expect(count('/api/sessions')).toBeGreaterThan(0);
    expect(count('/api/projects')).toBeGreaterThan(0);
  });
});

describe('상세 닫기 — 세션 목록(/sessions)으로 간다(D1)', () => {
  it('상세에서 Esc → /sessions, 목록과 「모든 세션」 표가 보인다', async () => {
    await mount('/sessions/a1');
    escape();
    await flush();
    expect(where).toBe('/sessions');
    expect(useAppStore.getState()).toMatchObject({ selectedSession: null, rightView: 'default' });
    expect(container.querySelector('[data-testid="browse-sidebar"]')).not.toBeNull();
    expect(container.querySelector('#defaultView.active #requestsBody')).not.toBeNull();
  });

  it('홈에서 Esc 는 아무 일도 하지 않는다(주소·세션 화면 검색어 그대로)', async () => {
    await mount('/');
    act(() => { useAppStore.setState({ searchQuery: 'abc' }); });
    escape();
    await flush();
    expect(where).toBe('/');
    expect(useAppStore.getState().searchQuery).toBe('abc');
  });
});

describe('홈 직접 진입 — 지금 볼 것은 한 번만 읽는다', () => {
  it('세션 시드가 도착해도 활동 중·막힌 곳을 다시 읽지 않는다', async () => {
    await mount('/');
    expect(container.querySelector('[data-pulse="active"]')).not.toBeNull();
    expect(count('/api/sessions/active')).toBe(1);
    expect(pulseFriction()).toBe(1);
  });

  it('시드 뒤 SSE 로 세션이 새로 열리면 바로 다시 읽는다(F4 유지)', async () => {
    await mount('/');
    const before = count('/api/sessions/active');
    await act(async () => {
      useSSEStore.setState({ sessions: [...useSSEStore.getState().sessions, { id: 'c1', project_name: 'alpha', started_at: NOW, ended_at: null }] } as never);
    });
    await flush();
    expect(count('/api/sessions/active')).toBe(before + 1);
  });
});

describe('홈은 늘 모든 프로젝트(K2·D11) — 프로젝트 선택은 세션 화면 목록·표만 좁힌다', () => {
  it('세션 화면에서 프로젝트를 고른 뒤 홈으로 가도 홈 요청에 project= 가 없고 프로젝트 칩도 없다', async () => {
    await mount('/sessions');
    act(() => {
      // 세션 목록 머리의 프로젝트 선택 상자(4c-1 — 프로젝트 표를 대신함).
      const sel = container.querySelector<HTMLSelectElement>('select.sessions-list-project')!;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, 'beta');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(useAppStore.getState().selectedProject).toBe('beta');
    // 세션 화면 표는 그 프로젝트로 좁힌다.
    expect(projectOf('/api/requests')).toContain('beta');
    urls = [];
    act(() => go('/'));
    await flush();
    expect(where).toBe('/');
    for (const p of ['/api/home/summary', '/api/stats/cache', '/api/usage/today']) {
      const seen = projectOf(p);
      expect([p, seen.length > 0]).toEqual([p, true]);
      expect([p, seen.every((x) => x === null)]).toEqual([p, true]);
    }
    expect(urls.filter((u) => new URL(u, 'http://x').pathname === '/api/metrics/model-usage').every((u) => !u.includes('project='))).toBe(true);
    expect(container.querySelector('.chart-scope')).toBeNull();
  });
});

describe('턴을 골라 연 상세는 그 턴이 보이는 흐름 탭이다 — 마지막에 본 탭이 요청·원본이어도', () => {
  beforeEach(() => localStorage.setItem('spyglass.home-detail-open', '1'));
  afterEach(() => {
    localStorage.removeItem('spyglass.home-detail-open');
    useAppStore.setState({ detailTab: 'log' });
  });
  const flowShown = () => [!!container.querySelector('#detailTurnView'), !!container.querySelector('#detailRequestsView, #detailLlmInputView')];

  it.each(['requests', 'llm'])('마지막 탭 %s — 홈의 토큰 많이 쓴 요청·비싼 세션', async (tab) => {
    for (const row of ['[data-top-request="r1"]', '[data-home-expensive] .usage-top-row']) {
      act(() => useAppStore.setState({ detailTab: tab }));
      await mount('/');
      const target = container.querySelector<HTMLElement>(row)!;
      await act(async () => { (target.matches('button') ? target : target.querySelector('button') ?? target).click(); });
      await flush();
      expect(where).toBe('/sessions/a1');
      expect([row, ...flowShown()]).toEqual([row, true, false]);
      act(() => root.unmount());
      root = createRoot(container);
      useAppStore.setState({ selectedSession: null, rightView: 'default', turnFocus: null });
    }
  });

  it.each(['/sessions/a1', '/sessions/b1'])('%s 를 본 뒤 홈에서 비싼 세션을 누르면 그 세션의 가장 큰 턴이 골라진다', async (seen) => {
    const turn = (n: number, tokens: number) => ({ turn_id: `T${n}`, turn_index: n, prompt: { id: `p${n}`, type: 'prompt', preview: `in ${n}`, timestamp: n }, summary: { total_tokens: tokens }, items: [], tool_calls: [], responses: [] });
    turns = [turn(3, 1), turn(2, 900), turn(1, 1)];
    const picked = () => container.querySelector<HTMLElement>('#turnList li.is-selected')?.dataset.turn;
    await mount(seen);
    expect(picked()).toBe('T3');
    act(() => go('/'));
    await flush();
    await act(async () => { container.querySelector<HTMLElement>('[data-home-expensive] .usage-top-row button, button.usage-top-row')!.click(); });
    await flush();
    expect(where).toBe('/sessions/a1');
    expect(picked()).toBe('T2');
  });

  describe('이미 본 세션에 턴이 새로 생긴 뒤', () => {
    const turn = (n: number, tokens = 1) => ({ turn_id: `T${n}`, turn_index: n, prompt: { id: `p${n}`, type: 'prompt', preview: `in ${n}`, timestamp: n }, summary: { total_tokens: tokens }, items: [], tool_calls: [], responses: [] });
    const picked = () => container.querySelector<HTMLElement>('#turnList li.is-selected')?.dataset.turn;
    const grow = () => { turns = [turn(5), turn(4, 5000), turn(3), turn(2, 900), turn(1)]; };
    const reconnect = async () => {
      await act(async () => { useSSEStore.setState({ resyncs: useSSEStore.getState().resyncs + 1 } as never); });
      await flush();
    };
    beforeEach(async () => {
      useViewStore.setState({ views: new Map() });
      turns = [turn(3), turn(2, 900), turn(1)];
      await mount('/sessions/a1');
      expect(picked()).toBe('T3');
    });

    it('홈에 있는 동안 생긴 턴의 주소를 열면 그 턴이 골라진다', async () => {
      act(() => go('/'));
      await flush();
      grow();
      act(() => go('/sessions/a1?turn=T4'));
      await flush();
      expect(picked()).toBe('T4');
      expect(useAppStore.getState().turnFocus).toBeNull();
    });

    it('홈에 있는 동안 더 큰 턴이 생겼으면 비싼 세션에서 그 턴으로 열린다', async () => {
      act(() => go('/'));
      await flush();
      grow();
      await act(async () => { container.querySelector<HTMLElement>('[data-home-expensive] .usage-top-row button, button.usage-top-row')!.click(); });
      await flush();
      expect(picked()).toBe('T4');
      expect(useAppStore.getState().turnFocus).toBeNull();
    });

    it('보는 중에 아직 받지 않은 턴의 주소를 열면, 다음에 읽은 답에서 그 턴을 고른다', async () => {
      grow();
      act(() => go('/sessions/a1?turn=T4'));
      await flush();
      await reconnect();
      expect(picked()).toBe('T4');
    });

    it('새로 읽어도 없는 턴이면 표지를 지우고, 뒤에 생겨도 옮기지 않는다', async () => {
      act(() => go('/'));
      await flush();
      act(() => go('/sessions/a1?turn=T4'));
      await flush();
      expect(useAppStore.getState().turnFocus).toBeNull();
      grow();
      await reconnect();
      expect(picked()).toBe('T5');
    });
  });

  it('근거 턴 주소(?turn=)로 열 때도 같다', async () => {
    useAppStore.setState({ detailTab: 'requests' });
    await mount('/sessions/a1?turn=a1-T1');
    expect(flowShown()).toEqual([true, false]);
  });

  it('턴을 고르지 않고 열면 마지막에 본 탭 그대로다', async () => {
    useAppStore.setState({ detailTab: 'requests' });
    await mount('/sessions/a1');
    expect(flowShown()).toEqual([false, true]);
  });
});
