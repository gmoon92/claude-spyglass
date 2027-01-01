/**
 * home-layout-design.test.tsx — 홈이 컨펌 시안 순서·기간 규칙을 따른다 (5.2 4b-3, B1·B3·D2·D3·H12~H19·H23)
 *
 * 단정:
 *  - 머리: 화면 이름 「홈」(레일과 같은 키), 기간 단추 오늘·7일·30일·전체 + 직접 지정, 「주간 요약」 은 /weekly 로 가는 링크.
 *  - 순서: 머리 → 1차(오늘 사용량·지금 볼 것) → 2차(모델별 사용량·비싼 세션) → 「자세히」 → 모든 세션 링크.
 *  - 기간 단추를 누르면 기간을 따르는 조회(모델·비싼 세션·토큰 많이 쓴 요청)만 다시 읽고,
 *    「요청」 최근 30분·「토큰」 오늘 조회는 다시 읽지 않는다(B1·D2).
 *  - 「자세히」 세 칸: 요청(최근 30분 숫자), 토큰(오늘 4종·합계·캐시 적중률), 토큰 많이 쓴 요청(기간·누르면 세션 열기).
 *    캐시 적중률·원 토큰은 「자세히」 밖에 없다(D3). 접힘 요약 줄에 P95.
 *  - sparkCounts: 최근 30분 라이브 행을 1분 칸으로.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HomeLayout } from '../HomeLayout';
import { sparkCounts } from '../../features/dashboard/HomeDetail';
import { useAppStore } from '../../stores/app-store';
import { initialSSEState, useSSEStore } from '../../stores/sse-store';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();

const NOW = Date.now();
const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;
let urls: string[] = [];
let missed: unknown[] = [];

function respond(url: string): unknown {
  if (url.startsWith('/api/friction')) return { totals: {}, repeated_failures: [], top_failing_tools: [], by_session: [] };
  if (url.startsWith('/api/usage/today')) {
    return { weight: 1200, tokens: 26_000_000, typical_weight: null, ratio: null, days_of_history: 1, as_of: NOW, day_start: NOW,
      days: [{ day_start: NOW - 3_600_000, weight: 1200 }], top_sessions: [] };
  }
  if (url.startsWith('/api/home/summary')) {
    return { recent: { totalRequests: 42, p95DurationMs: 3610, errorRate: 0.0161 },
      today: { totalTokens: 27_100_000, tokensEstimated: false,
        tokenBreakdown: { input: 600_000, output: 200_000, cacheCreation: 1_900_000, cacheRead: 24_400_000 } } };
  }
  if (url.startsWith('/api/stats/cache')) return { hitRate: 0.9, cacheReadTokens: 24_400_000, cacheCreationTokens: 1_900_000 };
  if (url.startsWith('/api/requests?')) return missed.slice(0, Number(new URL(url, 'http://x').searchParams.get('limit')));
  if (url.startsWith('/api/requests/top')) {
    return [
      { id: 'r1', session_id: 'sess-aaaa1111', turn_id: 'sess-aaaa1111-T3', tokens_total: 20_600, tool_name: 'Write', type: 'tool_call' },
      { id: 'r2', session_id: 'sess-bbbb2222', turn_id: null, tokens_total: 10_300, tool_name: 'Read', type: 'tool_call' },
    ];
  }
  return [];
}

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  urls = [];
  globalThis.fetch = vi.fn(async (u: RequestInfo | URL) => {
    const url = String(u);
    urls.push(url);
    return new Response(JSON.stringify({ success: true, data: respond(url) }), { status: 200 });
  }) as unknown as typeof fetch;
  useAppStore.setState({ activeRange: { type: 'preset', value: 'today' }, selectedSession: null });
  try { localStorage.setItem('spyglass.home-detail-open', '1'); } catch { /* 없음 */ }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
  try { localStorage.removeItem('spyglass.home-detail-open'); } catch { /* 없음 */ }
});

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
async function mount(): Promise<void> {
  await act(async () => { root.render(<MemoryRouter><HomeLayout /></MemoryRouter>); });
  await settle();
}
const $ = (s: string) => container.querySelector<HTMLElement>(s);
const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const count = (prefix: string) => urls.filter((u) => u.startsWith(prefix)).length;

describe('sparkCounts', () => {
  it('최근 30분을 1분 칸으로, 오래된 순 — 범위 밖은 버린다', () => {
    const c = sparkCounts([NOW - 10_000, NOW - 20_000, NOW - 5 * 60_000 - 1, NOW - 31 * 60_000, NOW + 1_000], NOW);
    expect(c).toHaveLength(30);
    expect(c[29]).toBe(2);
    expect(c[24]).toBe(1);
    expect(c.reduce((a, b) => a + b, 0)).toBe(3);
  });
});

describe('홈 — 시안 배치(4b-3)', () => {
  it('머리 「홈」·기간 단추 다섯·「주간 요약」, 카드 순서는 시안대로', async () => {
    await mount();
    const head = $('[data-home-heading]')!;
    expect(head.querySelector('h1')!.textContent).toBe('ui:rail.home');
    expect([...head.querySelectorAll('[data-period]')].map((b) => b.getAttribute('data-period'))).toEqual(['today', '7d', '30d', 'all']);
    expect(head.querySelector('[data-period="today"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(head.querySelector('#dateFilter .ds-dropdown-trigger')!.textContent).toBe('ui:home-period.custom');
    expect(head.querySelector('[data-home-weekly]')!.getAttribute('href')).toBe('/weekly');
    const order = [head, $('[data-home-primary]')!, $('[data-home-ledger]')!, $('#chartSection')!, $('[data-home-all-requests]')!];
    for (let i = 1; i < order.length; i++) expect(follows(order[i - 1], order[i])).toBe(true);
    expect($('[data-home-ledger] [data-home-models]')).not.toBeNull();
    expect($('[data-home-ledger] [data-home-expensive]')).not.toBeNull();
    // 지금 볼 것 머리에 제 기간(H13).
    expect($('.home-pulse .home-card-period')!.textContent).toBe('ui:home-pulse.period');
  });

  it('기간 단추는 기간을 따르는 조회만 다시 읽는다 — 최근 30분·오늘 조회는 그대로(B1·D2)', async () => {
    await mount();
    const before = { dash: count('/api/home/summary'), cache: count('/api/stats/cache'), top: count('/api/requests/top'),
      model: count('/api/metrics/model-usage'), sess: count('/api/usage/top-sessions') };
    expect(before.dash).toBe(1); // 최근 30분 + 오늘을 한 번에
    expect(count('/api/dashboard')).toBe(0); // 숫자 몇 개를 얻으려고 대시보드 전체를 부르지 않는다(5.3.2)
    await act(async () => { $('[data-period="7d"]')!.click(); });
    await settle();
    expect(useAppStore.getState().activeRange).toEqual({ type: 'preset', value: '7d' });
    expect($('[data-period="7d"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(count('/api/home/summary')).toBe(before.dash);
    expect(count('/api/stats/cache')).toBe(before.cache);
    expect(count('/api/requests/top')).toBe(before.top + 1);
    expect(count('/api/metrics/model-usage')).toBe(before.model + 1);
    expect(count('/api/usage/top-sessions')).toBe(before.sess + 1);
    // 오늘의 시작은 이 컴퓨터의 자정이다.
    const dash = urls.filter((u) => u.startsWith('/api/home/summary')).map((u) => Number(new URL(u, 'http://x').searchParams.get('today')));
    const midnight = new Date(NOW); midnight.setHours(0, 0, 0, 0);
    expect(dash).toEqual([midnight.getTime()]);
  });

  it('「자세히」 세 칸 — 요청·토큰·토큰 많이 쓴 요청, 캐시 적중률·원 토큰은 「자세히」 밖에 없다(D3)', async () => {
    await mount();
    const body = $('[data-home-detail-body]')!;
    const req = body.querySelector('[data-home-detail-col="requests"]')!;
    expect(req.textContent).toContain('ui:home-detail.period-recent');
    expect(req.textContent).toContain('42');
    expect(req.textContent).toContain('3.6s');
    expect(req.textContent).toContain('1.6%');
    const tok = body.querySelector('[data-home-detail-col="tokens"]')!;
    expect(tok.textContent).toContain('24.4M');
    expect(tok.textContent).toContain('ui:home-detail.cache-hit');
    const top = body.querySelector('[data-home-detail-col="top-requests"]')!;
    expect(top.textContent).toContain('ui:main.date-filter.today.label');
    expect(top.textContent).toContain('Write');
    // 접힘 요약 줄 — 원 토큰·캐시 적중률·P95.
    const toggle = $('[data-home-detail-toggle]')!;
    expect(toggle.textContent).toContain('ui:home-detail.raw');
    expect(toggle.textContent).toContain('ui:home-detail.cache');
    expect(toggle.textContent).toContain('ui:home-detail.p95');
    // 「자세히」 밖에는 캐시 적중률·원 토큰이 없다.
    const outside = [...container.querySelectorAll('[data-home-primary], [data-home-ledger], [data-home-heading]')].map((e) => e.textContent).join(' ');
    expect(outside).not.toContain('cache-hit');
    expect(outside).not.toContain('home-detail.raw');
    // 누르면 그 세션을 연다.
    await act(async () => { (top.querySelector('[data-top-request="r1"]') as HTMLButtonElement).click(); });
    expect(useAppStore.getState().selectedSession).toBe('sess-aaaa1111');
  });

  it('토큰 많이 쓴 요청을 누르면 그 요청이 든 턴을 고르라고 넘긴다 — 턴을 모르면 세션만 연다', async () => {
    useAppStore.setState({ turnFocus: null });
    await mount();
    await act(async () => { $('[data-top-request="r1"]')!.click(); });
    expect(useAppStore.getState()).toMatchObject({ selectedSession: 'sess-aaaa1111', rightView: 'detail', turnFocus: { sessionId: 'sess-aaaa1111', turnId: 'sess-aaaa1111-T3' } });
    useAppStore.setState({ turnFocus: null });
    await act(async () => { $('[data-top-request="r2"]')!.click(); });
    expect(useAppStore.getState()).toMatchObject({ selectedSession: 'sess-bbbb2222', rightView: 'detail', turnFocus: null });
  });

  it('끊겼다 다시 이으면 30분 막대에 그동안의 요청도 센다 — 이미 받은 것은 두 번 세지 않는다', async () => {
    const bars = () => [...container.querySelectorAll<HTMLElement>('.home-spark-bar')].map((b) => b.style.height);
    const at = (min: number) => Date.now() - min * 60_000 - 1_000;
    useSSEStore.setState({ ...initialSSEState, feed: [{ id: 'seen', session_id: 's', timestamp: at(20) }] as never });
    missed = [{ id: 'gone', session_id: 's', type: 'prompt', timestamp: at(5) }, { id: 'seen', session_id: 's', type: 'prompt', timestamp: at(20) }];
    await mount();
    expect(count('/api/requests?')).toBe(0); // 이어져 있는 동안은 묻지 않는다
    expect([bars()[9], bars()[24]]).toEqual(['100%', '0%']);
    await act(async () => { useSSEStore.getState().markResync(); });
    await settle();
    expect(count('/api/requests?')).toBe(1);
    expect([bars()[9], bars()[24]]).toEqual(['100%', '100%']);
  });

  it('그동안의 요청이 200건을 넘어도 30분 막대의 가운데가 비지 않는다', async () => {
    const t = Date.now();
    useSSEStore.setState({ ...initialSSEState });
    missed = Array.from({ length: 600 }, (_, i) => ({ id: `m${i}`, session_id: 's', type: 'prompt', timestamp: t - i * 2_980 - 1_000 }));
    await mount();
    await act(async () => { useSSEStore.getState().markResync(); });
    await settle();
    expect([...container.querySelectorAll<HTMLElement>('.home-spark-bar')].filter((b) => b.style.height === '0%')).toHaveLength(0);
  });

  describe('30분 막대의 빈 구간은 「자세히」가 펼쳐져 있을 때만 읽는다', () => {
    const resync = () => act(async () => { useSSEStore.getState().markResync(); });
    const toggle = () => act(async () => { $('[data-home-detail-toggle]')!.click(); });
    const bars = () => [...container.querySelectorAll<HTMLElement>('.home-spark-bar')].map((b) => b.style.height);
    /** 이 조회의 답을 붙잡아 둔다 — 돌려준 함수를 부르면 답한다. */
    function hold(): () => void {
      const base = globalThis.fetch;
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      globalThis.fetch = (async (u: RequestInfo | URL, init?: RequestInit) => {
        const answer = await base(u, init);
        if (String(u).startsWith('/api/requests?')) await gate;
        return answer;
      }) as typeof fetch;
      return release;
    }
    beforeEach(() => {
      useSSEStore.setState({ ...initialSSEState });
      missed = [{ id: 'gone', session_id: 's', type: 'prompt', timestamp: Date.now() - 5 * 60_000 - 1_000 }];
    });

    it('접힌 채 다시 이으면 0번, 펼치면 1번, 접었다 펴도 그대로, 펼친 채 다시 이으면 1번 더', async () => {
      localStorage.setItem('spyglass.home-detail-open', '0');
      await mount();
      await resync();
      await resync();
      await settle();
      expect(count('/api/requests?')).toBe(0);
      await toggle();
      await settle();
      expect(count('/api/requests?')).toBe(1);
      expect(bars()[24]).toBe('100%');
      await toggle();
      await toggle();
      await settle();
      expect(count('/api/requests?')).toBe(1);
      await resync();
      await settle();
      expect(count('/api/requests?')).toBe(2);
    });

    it('펼친 뒤 값이 올 때까지 0 막대 대신 자리 표시를 둔다', async () => {
      localStorage.setItem('spyglass.home-detail-open', '0');
      await mount();
      await resync();
      const release = hold();
      await toggle();
      await settle();
      expect(bars()).toEqual([]);
      expect($('.home-spark')!.getAttribute('aria-busy')).toBe('true');
      await act(async () => release());
      await settle();
      expect(bars()[24]).toBe('100%');
    });

    it('조회가 실패하면 0 막대를 보이지 않고, 다시 펴면 다시 읽는다', async () => {
      localStorage.setItem('spyglass.home-detail-open', '0');
      await mount();
      await resync();
      const base = globalThis.fetch;
      globalThis.fetch = (async (u: RequestInfo | URL, init?: RequestInit) => {
        const answer = await base(u, init);
        return String(u).startsWith('/api/requests?') ? new Response('x', { status: 500 }) : answer;
      }) as typeof fetch;
      await toggle();
      await settle();
      expect(count('/api/requests?')).toBe(1);
      expect(bars()).toEqual([]);
      globalThis.fetch = base;
      await toggle();
      await toggle();
      await settle();
      expect(count('/api/requests?')).toBe(2);
      expect(bars()[24]).toBe('100%');
    });

    it('펼친 채 다시 이으면 값이 올 때까지 보던 막대를 그대로 둔다', async () => {
      useSSEStore.setState({ feed: [{ id: 'seen', session_id: 's', timestamp: Date.now() - 20 * 60_000 - 1_000 }] as never });
      await mount();
      const before = bars();
      expect(before[9]).toBe('100%');
      const release = hold();
      await resync();
      await settle();
      expect(bars()).toEqual(before);
      await act(async () => release());
      await settle();
      expect([bars()[9], bars()[24]]).toEqual(['100%', '100%']);
    });
  });
});
