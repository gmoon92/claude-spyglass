/**
 * home-expensive-sessions.test.tsx — 홈 「비싼 세션」 이 기간 단추를 따른다 (5.2 4b-2, 컨펌 K3·B2)
 *
 * 재현한 문제:
 *  - 비싼 세션이 /api/usage/today top_sessions(오늘 고정)라 7일·30일·전체·직접 지정을 골라도 오늘 것만 보였다.
 *
 * 단정:
 *  - 홈은 GET /api/usage/top-sessions 를 기간의 from/to 로 읽는다. 「전체」 는 from/to 없이(보관 기록 전체).
 *  - 기간을 바꾸면 다시 읽는다. 서버 순서(무게 큰 순) 그대로 그리고, 머리에 기간 이름.
 *  - 오늘 카드 안에는 비싼 세션이 없다(한 숫자는 한 곳, D3). 없으면 '기록 없음' 한 줄.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HomeLayout } from '../HomeLayout';
import { SessionsLayout } from '../SessionsLayout';
import { useAppStore } from '../../stores/app-store';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();

const NOW = Date.now();
const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;
let urls: string[] = [];
let top: unknown[] = [];
let failTop = false;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  urls = [];
  failTop = false;
  top = [
    { session_id: 'sess-big-0001', weight: 4_800_000, tokens: 1 },
    { session_id: 'sess-mid-0002', weight: 2_600_000, tokens: 1 },
  ];
  globalThis.fetch = vi.fn(async (u: RequestInfo | URL) => {
    const url = String(u);
    urls.push(url);
    if (failTop && url.startsWith('/api/usage/top-sessions')) return new Response('x', { status: 500 });
    let data: unknown = [];
    if (url.startsWith('/api/usage/top-sessions')) data = top;
    if (url.startsWith('/api/usage/today')) {
      data = { weight: 1200, tokens: 1, typical_weight: null, ratio: null, days_of_history: 1, as_of: NOW, day_start: NOW,
        days: [{ day_start: NOW - 3_600_000, weight: 1200 }], top_sessions: [{ session_id: 'today-only', weight: 9, tokens: 1 }] };
    }
    return new Response(JSON.stringify({ success: true, data }), { status: 200 });
  }) as unknown as typeof fetch;
  useAppStore.setState({ activeRange: { type: 'preset', value: 'today' } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
async function mount(): Promise<void> {
  await act(async () => { root.render(<MemoryRouter><HomeLayout /></MemoryRouter>); });
  await settle();
}
const topUrls = (): URL[] => urls.filter((u) => u.startsWith('/api/usage/top-sessions')).map((u) => new URL(u, 'http://x'));

describe('홈 비싼 세션 — 기간을 따른다(K3)', () => {
  it('오늘: from(오늘 자정)·to 로 읽고, 서버 순서대로 그리고, 머리에 기간 이름', async () => {
    await mount();
    const [u] = topUrls();
    const midnight = new Date(NOW); midnight.setHours(0, 0, 0, 0);
    expect(Number(u.searchParams.get('from'))).toBe(midnight.getTime());
    expect(u.searchParams.has('to')).toBe(true);
    expect(u.searchParams.get('limit')).toBe('3');
    const card = container.querySelector('[data-home-expensive]')!;
    expect(card.querySelector('.home-card-period')!.textContent).toContain('ui:main.date-filter.today.label');
    const rows = [...card.querySelectorAll('.usage-top-row')].map((r) => r.querySelector('.usage-top-tokens')!.textContent);
    expect(rows).toEqual(['4.8M', '2.6M']);
    // 오늘 카드 안에는 비싼 세션이 없다(D3) — 오늘 고정 top_sessions 는 그리지 않는다.
    expect(container.querySelector('[data-home-primary] .usage-top-row')).toBeNull();
    expect(container.textContent).not.toContain('today-on');
  });

  it('「전체」 로 바꾸면 from/to 없이 다시 읽는다', async () => {
    await mount();
    await act(async () => { useAppStore.setState({ activeRange: { type: 'preset', value: 'all' } }); });
    await settle();
    const all = topUrls();
    const last = all[all.length - 1];
    expect(last.searchParams.has('from')).toBe(false);
    expect(last.searchParams.has('to')).toBe(false);
  });

  it('「전체」: 지운 기간까지 세는 두 카드는 「전체」, 원본만 보는 토큰 많이 쓴 요청은 「보관 기간 전체」', async () => {
    useAppStore.setState({ activeRange: { type: 'preset', value: 'all' } });
    await mount();
    const period = (sel: string): string => container.querySelector(`${sel} .home-card-period`)!.textContent!;
    expect(period('[data-home-models]')).toBe('ui:home-period.all');
    expect(period('[data-home-expensive]')).toBe('ui:home-period.all');
    expect(period('[data-home-detail-col="top-requests"]')).toContain('ui:main.date-filter.all.label');
  });

  it('지워진 세션: 세션 목록에 없어도 ID 앞부분과 서버가 준 프로젝트 이름이 보인다', async () => {
    top = [{ session_id: 'gone0001-aaaa', weight: 9_000, tokens: 1, project_name: 'old-project', project_alias_no: 3 }];
    await mount();
    const row = container.querySelector('[data-home-expensive] .usage-top-row')!;
    expect(row.querySelector('.usage-top-text')!.textContent).toBe('gone0001');
    expect(row.querySelector('.usage-top-project')!.textContent).toBe('old-project');
  });

  it('지워진 세션을 열어도(상세 404·턴 0) 세션 화면이 그려진다', async () => {
    globalThis.fetch = vi.fn(async (u: RequestInfo | URL) => (/\/api\/sessions\/gone0001-aaaa(\/summary)?(\?|$)/.test(String(u))
      ? new Response(JSON.stringify({ success: false, error: 'Session not found' }), { status: 404 })
      : new Response(JSON.stringify({ success: true, data: [] }), { status: 200 }))) as unknown as typeof fetch;
    useAppStore.setState({ turnFocus: { sessionId: 'gone0001-aaaa', largest: true } });
    await act(async () => { root.render(<MemoryRouter initialEntries={['/sessions/gone0001-aaaa']}><SessionsLayout /></MemoryRouter>); });
    await settle();
    expect(container.querySelector('#chartSection')!.textContent).toContain('gone0001');
    expect(useAppStore.getState().turnFocus).toBeNull();
  });

  it('직접 지정은 그 from/to 그대로', async () => {
    useAppStore.setState({ activeRange: { type: 'custom', from: 1_000, to: 2_000 } });
    await mount();
    const [u] = topUrls();
    expect([u.searchParams.get('from'), u.searchParams.get('to')]).toEqual(['1000', '2000']);
  });

  it('없으면 기록 없음 한 줄 — 실패 문구는 없다', async () => {
    top = [];
    await mount();
    const card = container.querySelector('[data-home-expensive]')!;
    expect(card.querySelectorAll('.usage-top-row').length).toBe(0);
    expect(card.textContent).toContain('ui:empty-state.no-records');
    expect(card.textContent).not.toContain('ui:load-failed.message');
  });

  it('불러오기에 실패하면 「불러오지 못함」 + [다시 시도] — 기록 없음과 다르다(K3 보정 1), 누르면 다시 읽는다', async () => {
    failTop = true;
    await mount();
    const card = container.querySelector('[data-home-expensive]')!;
    expect(card.textContent).toContain('ui:load-failed.message');
    expect(card.textContent).not.toContain('ui:empty-state.no-records');
    const retry = card.querySelector<HTMLButtonElement>('.load-failed-retry')!;
    expect(retry.textContent).toBe('ui:load-failed.retry');
    const before = topUrls().length;
    failTop = false;
    await act(async () => { retry.click(); });
    await settle();
    expect(topUrls().length).toBe(before + 1);
    expect([...card.querySelectorAll('.usage-top-tokens')].map((e) => e.textContent)).toEqual(['4.8M', '2.6M']);
  });
});
