/**
 * home-reopen.test.tsx — 홈을 다시 열면 서버가 답하기 전에도 지난 값이 바로 보인다 (5.3.2)
 *
 * 예전에는 다른 화면에 다녀올 때마다 카드가 모두 빈 자리로 돌아가 서버가 답할 때까지(많이 쓴 날 수 초) 기다렸다.
 * 단정: 다시 연 홈은 답이 하나도 오지 않아도 카드마다 지난 값을 그린다. 고른 기간이 다르면 앞 기간의 값을 보이지 않는다.
 *   다시 읽기가 실패해도 보던 값이 남고, 새 값이 오면 바뀐다.
 *   기간을 바꾸고 오래 기다리면 누른 단추에 점이 보인다 (5.3.5).
 *   처음 여는 홈과 기간을 바꾼 홈도 틀(칸·줄 이름·줄 수)은 값이 온 뒤와 같다 (5.3.4).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HomeLayout } from '../HomeLayout';
import { LATE_AFTER_MS } from '../../lib/use-late';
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

describe('기간을 바꾸고 기다릴 때', () => {
  const pick = (value: string) => act(async () => { useAppStore.setState({ activeRange: { type: 'preset', value } as never }); });
  const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  const signs = () => ({
    dot: container.querySelector('.home-period')!.hasAttribute('data-late'),
    busy: container.querySelector('[data-home-ledger]')!.getAttribute('aria-busy') === 'true',
  });
  const ON = { dot: true, busy: true };
  const OFF = { dot: false, busy: false };

  it('0.3초가 지나도 답이 없으면 표시하고, 답이 오면 지운다', async () => {
    await open();
    server = 'silent';
    await pick('30d');
    await wait(LATE_AFTER_MS - 150);
    expect(signs()).toEqual(OFF);
    await wait(250);
    expect(signs()).toEqual(ON);
    expect(shown().model).toBe('model-1');
    server = 'ok';
    n = 2;
    await act(async () => { useSSEStore.getState().markResync(); }); // 같은 기간을 다시 읽어 이번에는 답이 온다
    await settle();
    expect(signs()).toEqual(OFF);
    expect(shown().model).toBe('model-2');
    await wait(LATE_AFTER_MS + 100);
    expect(signs()).toEqual(OFF);
  });

  it('읽지 못했거나 그 기간의 지난 값이 있으면 기다린다고 하지 않는다', async () => {
    await open();
    server = 'down';
    await pick('30d');
    await wait(LATE_AFTER_MS + 100);
    expect(signs()).toEqual(OFF);
    server = 'silent';
    await pick('7d');
    await wait(LATE_AFTER_MS + 100);
    expect(signs()).toEqual(OFF);
  });
});

describe('틀은 그대로, 값만 채운다', () => {
  /** 값과 무관해야 하는 것 — 1차 카드의 칸, 「지금 볼 것」 줄, 「자세히」 줄 이름, 2차 카드의 목록 칸. */
  const frame = (): Record<string, unknown> => ({
    usage: ['.usage-head', '.usage-number .usage-compare', '.usage-chart-body', '.usage-chart-dates', '.usage-method > summary']
      .filter((s) => container.querySelector(`[data-home-primary] ${s}`) !== null),
    pulse: [...container.querySelectorAll('[data-pulse]')].map((e) => e.getAttribute('data-pulse')),
    detail: [...container.querySelectorAll('.home-kv > dt')].map((e) => e.textContent),
    bodies: ['.home-models-body', '.home-expensive-body', '.home-top-req-body'].filter((s) => container.querySelector(s) !== null),
  });
  const periods = (): Array<string | null> => ['[data-home-models]', '[data-home-expensive]', '[data-home-detail-col="top-requests"]']
    .map((s) => container.querySelector(`${s} .home-card-period`)!.textContent);
  const pick = async (v: string): Promise<void> => {
    await act(async () => { container.querySelector<HTMLButtonElement>(`[data-period="${v}"]`)!.click(); });
    await settle();
  };

  it('처음 열어 답을 기다리는 홈과 값이 온 홈의 틀이 같고, 기다리는 동안 「기록 없음」 을 보이지 않는다', async () => {
    server = 'silent';
    await open();
    const waiting = frame();
    expect(waiting.usage).toHaveLength(5);
    expect(waiting.detail).toHaveLength(9);
    expect(container.textContent).not.toContain('ui:empty-state.no-records');
    leave();
    server = 'ok';
    await open();
    expect(shown()).toEqual(VALUES(1));
    expect(frame()).toEqual(waiting);
  });

  it('기간을 바꾸면 답이 올 때까지 앞 기간의 값과 이름이 함께 남고, 답이 오면 함께 바뀐다', async () => {
    await open();
    const before = periods();
    server = 'silent';
    await pick('30d');
    expect(shown()).toEqual(VALUES(1));
    expect(periods()).toEqual(before);
    server = 'ok';
    n = 2;
    await pick('all');
    expect(shown()).toMatchObject({ model: 'model-2', expensive: 'shown', topRequest: 'Tool2' });
    for (const [i, label] of periods().entries()) expect(label).not.toBe(before[i]);
  });

  it('기간을 바꾼 뒤 답이 실패하면 앞 기간의 값을 새 기간의 값처럼 남기지 않는다', async () => {
    await open();
    const before = periods();
    server = 'down';
    await pick('30d');
    expect(container.querySelector('[data-expensive-failed]')).not.toBeNull();
    expect(shown()).toMatchObject({ model: null, topRequest: null });
    for (const [i, label] of periods().entries()) expect(label).not.toBe(before[i]);
  });
});
