/**
 * home-primary.test.tsx — 홈 1차 자리 정리(5.0.0 필수, 홈 v4 D1·H-1·H-5).
 *  - 사용량 카드(평소 대비·14일 막대·비싼 세션)와 "지금 볼 것" 이 맨 위 — 옛 요약(요청 추이·모델 원형·캐시)보다 앞.
 *  - 원 토큰·캐시 적중률·요청 추이·모델 원형은 '자세히' 접힘 아래. 기본은 접힘, 펼친 상태는 기억한다.
 *  - 세션 상세(세션 선택)의 차트 접기는 그대로(spyglass.chart-collapsed).
 *  - 5.2 4a-1: 홈은 HomeLayout('/') 하나 — 최근 요청 표 대신 「모든 세션의 최근 요청」 링크(/sessions).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HomeLayout } from '../HomeLayout';
import { useAppStore } from '../../stores/app-store';
import { useSSEStore } from '../../stores/sse-store';

const NOW = Date.now();
const realFetch = globalThis.fetch;
function stubFetch(): void {
  globalThis.fetch = vi.fn(async (u: unknown) => {
    const url = String(u);
    let data: unknown = [];
    if (url.includes('/api/dashboard')) data = {
      summary: { totalSessions: 1, totalRequests: 0, totalTokens: 27_100_000, activeSessions: 0, avgDurationMs: null, p95DurationMs: null, errorRate: null,
        tokenBreakdown: { input: 600_000, output: 200_000, cacheCreation: 1_900_000, cacheRead: 24_400_000 } },
      requests: null, projects: [], types: [], tools: [], active: [], sessions: {},
    };
    else if (url.includes('/api/usage/today')) data = {
      weight: 1200, tokens: 27_100_000, typical_weight: null, ratio: null, days_of_history: 3, as_of: NOW, day_start: NOW - 3_600_000,
      days: [{ day_start: NOW - 3_600_000, weight: 1200 }], top_sessions: [],
    };
    else if (url.includes('/api/stats/cache')) data = { hitRate: 0.93, cacheReadTokens: 930, cacheCreationTokens: 70, savingsTokens: 930, savingsRate: 0.93 };
    else if (url.includes('/api/friction')) data = { totals: {}, repeated_failures: [], top_failing_tools: [], by_session: [] };
    return new Response(JSON.stringify({ success: true, data }), { status: 200 });
  }) as unknown as typeof fetch;
}
async function flush(): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

let container: HTMLDivElement;
let root: Root;
beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  try { localStorage.removeItem('spyglass.home-detail-open'); } catch { /* 없음 */ }
  stubFetch();
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default', activeRange: 'all' as never });
  useSSEStore.setState({ feed: [] } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  globalThis.fetch = realFetch;
});

const $ = (s: string) => container.querySelector<HTMLElement>(s);
const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('홈 1차 자리', () => {
  it('사용량 카드와 지금 볼 것이 옛 요약(차트 카드)보다 위', async () => {
    act(() => root.render(<MemoryRouter><HomeLayout /></MemoryRouter>));
    await flush();
    const primary = $('[data-home-primary]')!;
    expect(primary).not.toBeNull();
    expect(primary.querySelector('.usage-insights')).not.toBeNull();
    expect(primary.querySelector('[data-pulse="active"]')).not.toBeNull();
    expect(before(primary, $('#chartSection')!)).toBe(true);
    // 차트 카드 안에는 더 이상 사용량 카드가 없다.
    expect($('#chartSection .usage-insights')).toBeNull();
  });

  it('최근 요청 표는 없고 「자세히」 아래 「모든 세션의 최근 요청」 링크(/sessions) 한 줄', async () => {
    act(() => root.render(<MemoryRouter><HomeLayout /></MemoryRouter>));
    await flush();
    expect($('#requestsBody')).toBeNull();
    const link = $('[data-home-all-requests]')!;
    expect(link.getAttribute('href')).toBe('/sessions');
    expect(link.textContent).toContain('ui:home-detail.all-requests');
    expect(before($('#chartSection')!, link)).toBe(true);
  });

  it('자세히는 기본 접힘 — 펼치면 기억하고, 다시 열어도 펼친 채', async () => {
    act(() => root.render(<MemoryRouter><HomeLayout /></MemoryRouter>));
    await flush();
    const toggle = $('[data-home-detail-toggle]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect($('#chartSection')!.classList.contains('chart-collapsed')).toBe(true);
    // 접혀 있어도 요약에 원 토큰·캐시 적중률.
    expect(toggle.textContent).toContain('ui:home-detail.raw');
    expect(toggle.textContent).toContain('ui:home-detail.cache');
    act(() => { toggle.click(); });
    expect($('#chartSection')!.classList.contains('chart-collapsed')).toBe(false);
    expect(localStorage.getItem('spyglass.home-detail-open')).toBe('1');
    act(() => root.unmount());
    root = createRoot(container);
    act(() => root.render(<MemoryRouter><HomeLayout /></MemoryRouter>));
    await flush();
    expect($('[data-home-detail-toggle]')!.getAttribute('aria-expanded')).toBe('true');
  });

  it('자세히를 연달아 누르면 누른 수대로 바뀐다(H3) — 화살표는 왼쪽 하나, 펼치면 위로', async () => {
    act(() => root.render(<MemoryRouter><HomeLayout /></MemoryRouter>));
    await flush();
    const toggle = $('[data-home-detail-toggle]')!;
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      act(() => { toggle.click(); });
      seen.push(toggle.getAttribute('aria-expanded')!);
    }
    expect(seen).toEqual(['true', 'false', 'true', 'false', 'true']);
    expect($('#chartSection')!.classList.contains('chart-collapsed')).toBe(false);
    expect(toggle.querySelector('.home-detail-chevron')!.getAttribute('class')).toContain('is-open');
  });
});
