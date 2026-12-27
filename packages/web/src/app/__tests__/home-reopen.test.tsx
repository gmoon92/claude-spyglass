/**
 * home-reopen.test.tsx — 홈을 다시 열면 서버가 답하기 전에도 지난 값이 바로 보인다 (5.3.2)
 *
 * 예전에는 다른 화면에 다녀올 때마다 카드가 모두 빈 자리로 돌아가 서버가 답할 때까지(많이 쓴 날 수 초) 기다렸다.
 * 단정: 다시 연 홈은 답이 하나도 오지 않아도 카드마다 지난 값을 그린다. 고른 기간이 다르면 앞 기간의 값을 보이지 않는다.
 *   다시 읽기가 실패해도 보던 값이 남고, 새 값이 오면 바뀐다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HomeLayout } from '../HomeLayout';
import { useAppStore } from '../../stores/app-store';
import { initialSSEState, useSSEStore } from '../../stores/sse-store';

const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;
/** 서버: 답함(값 n) · 답이 없음 · 실패 */
let server: 'ok' | 'silent' | 'down';
let n: number;
/** 응답 바깥 칸 — 서버가 지난 값을 줄 때. */
let outer: Record<string, unknown>;
let urls: string[];

function dataOf(url: string): unknown {
  if (url.includes('/api/metrics/model-usage')) return [{ model: `model-${n}`, total_tokens: 10 }];
  if (url.includes('/api/usage/today')) return { weight: 5, tokens: 5, typical_weight: 5, ratio: n, days_of_history: 10, days: [{ day_start: 1, weight: 1, tokens: 1, sessions: 1 }], top_sessions: [] };
  if (url.includes('/api/usage/top-sessions')) return [{ session_id: `sess-${n}`, weight: 3, tokens: 3 }];
  if (url.includes('/api/requests/top')) return [{ id: 'r', session_id: 's', tokens_total: 1, tool_name: `Tool${n}`, type: 'tool_call' }];
  if (url.includes('/api/home/summary')) {
    return { recent: { totalRequests: 700 + n, p95DurationMs: 1, errorRate: 0 }, today: { totalTokens: 9, tokenBreakdown: { input: 100 + n, output: 1, cacheCreation: 1, cacheRead: 1 } } };
  }
  if (url.includes('/api/stats/cache')) return { hitRate: 0.5, cacheReadTokens: 5, cacheCreationTokens: 5, inputTokens: 5 };
  if (url.includes('/api/sessions/active')) return Array.from({ length: 40 + n }, (_, i) => ({ id: `a${i}` }));
  if (url.includes('/api/sessions/context')) return {};
  if (url.includes('/api/friction')) return { repeated_failures: [] };
  return [];
}

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  server = 'ok';
  n = 1;
  outer = {};
  urls = [];
  globalThis.fetch = vi.fn((u: RequestInfo | URL) => {
    const url = String(u);
    urls.push(url);
    if (server === 'silent') return new Promise<Response>(() => {});
    if (server === 'down') return Promise.resolve(new Response('', { status: 500 }));
    return Promise.resolve(new Response(JSON.stringify({ success: true, ...outer, data: dataOf(url) }), { status: 200 }));
  }) as unknown as typeof fetch;
  useSSEStore.setState({ ...initialSSEState });
  useAppStore.setState({ activeRange: { type: 'preset', value: '7d' } as never });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const open = async (): Promise<void> => {
  await act(async () => { root.render(<MemoryRouter><HomeLayout /></MemoryRouter>); });
  await settle();
};
const leave = (): void => { act(() => root.unmount()); root = createRoot(container); };

/** 카드마다 그 값이 보이는지. */
const shown = (): Record<string, string | null> => ({
  usage: container.querySelector('.usage-insights--loading') ? null : 'shown',
  model: container.querySelector('[data-model-row]')?.getAttribute('data-model-row') ?? null,
  expensive: container.querySelector('[data-home-expensive]')?.getAttribute('aria-busy') === 'true' ? null : 'shown',
  requests: /70\d/.exec(container.querySelector('[data-home-detail-col="requests"]')?.textContent ?? '')?.[0] ?? null,
  tokens: /10\d/.exec(container.querySelector('[data-home-detail-body]')?.textContent ?? '')?.[0] ?? null,
  topRequest: /Tool\d/.exec(container.querySelector('[data-home-detail-body]')?.textContent ?? '')?.[0] ?? null,
  active: container.querySelector('[data-pulse="active"] b')?.textContent ?? null,
});
const VALUES = (i: number): Record<string, string> => ({
  usage: 'shown', model: `model-${i}`, expensive: 'shown', requests: `70${i}`, tokens: `10${i}`, topRequest: `Tool${i}`, active: String(40 + i),
});

describe('홈을 다시 열기', () => {
  it('서버가 답하지 않아도 지난 값이 바로 보인다', async () => {
    await open();
    expect(shown()).toEqual(VALUES(1));
    leave();
    server = 'silent';
    urls = [];
    await open();
    expect(shown()).toEqual(VALUES(1));
    // 지난 값을 보이면서도 새 값은 전과 같이 묻는다.
    for (const path of ['/api/usage/today', '/api/usage/top-sessions', '/api/metrics/model-usage', '/api/requests/top', '/api/home/summary', '/api/stats/cache', '/api/sessions/active']) {
      expect(urls.some((u) => u.includes(path)), path).toBe(true);
    }
    // 「활동 중·막힌 곳」은 지난 값이면 잘못 누르게 되므로 무거운 집계보다 먼저 묻는다.
    const nth = (path: string): number => urls.findIndex((u) => u.startsWith(path));
    const firstAggregate = Math.min(...['/api/home/summary', '/api/metrics/', '/api/usage/', '/api/stats/', '/api/requests/top'].map(nth).filter((i) => i >= 0));
    expect(nth('/api/sessions/active')).toBeLessThan(firstAggregate);
    expect(nth('/api/friction')).toBeLessThan(firstAggregate);
  });

  it('새 값이 오면 바뀌고, 다시 읽기가 실패하면 보던 값이 남는다', async () => {
    await open();
    leave();
    n = 2;
    await open();
    expect(shown()).toEqual(VALUES(2));
    leave();
    server = 'down';
    await open();
    expect(shown()).toEqual(VALUES(2));
  });

  it('서버가 지난 값을 주면 카드마다 그 값을 센 시각을 적고, 방금 센 값에는 적지 않는다', async () => {
    const times = (): Array<string | undefined> => [...container.querySelectorAll('.as-of')].map((e) => e.textContent ?? undefined);
    await open();
    expect(times()).toEqual([]);
    leave();
    outer = { computed_at: Date.now() - 3_600_000, compute_ms: 5 };
    await open();
    // 오늘 사용량 · 모델별 · 비싼 세션 · 최근 30분 · 오늘 토큰 · 토큰 많이 쓴 요청 (「지금 볼 것」은 늘 새로 센다)
    expect(times()).toEqual(Array(6).fill('ui:as-of'));
  });

  it('다녀온 사이 기간을 바꿨으면 기간을 따르는 카드는 앞 기간의 값을 보이지 않는다', async () => {
    await open();
    leave();
    server = 'silent';
    useAppStore.setState({ activeRange: { type: 'preset', value: '30d' } as never });
    await open();
    expect(shown()).toEqual({ ...VALUES(1), model: null, expensive: null, topRequest: null });
  });
});
