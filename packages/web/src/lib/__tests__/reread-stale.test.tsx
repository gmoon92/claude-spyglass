/** 서버가 지난 값을 먼저 줬거나 바쁘다고 한 집계 조회 — 값을 바로 보이고 새 값이 올 때까지 다시 읽는다(5.3.2, lib/reread-stale). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useHomeData, type HomeData } from '../../app/browse/use-home-data';
import { useTopUsageSessions } from '../../app/browse/use-top-usage-sessions';
import { fetchSubagentModels } from '../../features/meta-docs/subagent-models';
import { useUsageToday, type UsageToday } from '../usage-insights-api';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATA: Record<string, (n: number) => unknown> = {
  '/api/metrics/model-usage': (n) => [{ model: `m${n}` }],
  '/api/usage/top-sessions': (n) => [{ session_id: `s${n}`, weight: n, tokens: n }],
  '/api/requests/top': (n) => [{ id: `r${n}`, session_id: 's', tokens_total: n }],
  '/api/home/summary': (n) => ({ recent: { totalRequests: n, p95DurationMs: null, errorRate: null }, today: { totalTokens: n, tokenBreakdown: {} } }),
  '/api/stats/cache': (n) => ({ hitRate: n, cacheReadTokens: n, cacheCreationTokens: 0, savingsTokens: 0 }),
  '/api/usage/today': (n) => ({ weight: n, tokens: n, days_of_history: 1 }),
};
const AGGREGATES = Object.keys(DATA);
/** n 번째(1부터) 응답의 바깥 칸. 503 이면 값 없이 바쁨, 500 이면 실패. */
type Answer = { status?: string; retry_after_ms?: number; computed_at?: number; compute_ms?: number } | 503 | 500;
const realFetch = globalThis.fetch;
let calls: string[] = [];
let answer: (n: number) => Answer = () => ({});
let hidden = false;
let root: Root;
let home: HomeData;
let top: unknown;
let today: UsageToday | null | undefined;

function Probe(): null {
  home = useHomeData({ activeRange: null, resyncs: 0, liveKey: '', detailOpen: false });
  top = useTopUsageSessions(null).data;
  today = useUsageToday(null);
  return null;
}
const count = (path: string): number => calls.filter((u) => u.split('?')[0] === path).length;
const counts = (): number[] => AGGREGATES.map(count);
const each = (n: number): number[] => AGGREGATES.map(() => n);
const mount = (): Promise<void> => act(async () => { root.render(<Probe />); await vi.advanceTimersByTimeAsync(0); });
const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** 화면이 보이는 것이 몇 번째 응답인지. */
const shown = (): unknown[] => [
  (home.modelUsage[0] as { model?: string } | undefined)?.model, (top as Array<{ weight: number }> | null | undefined)?.[0]?.weight,
  home.topRequests?.[0]?.tokens, home.recent?.totalRequests, home.todayTokens?.total, home.todayCache?.hitRate, today?.weight,
];
const nth = (n: number): unknown[] => [`m${n}`, n, n, n, n, n, n];
const stale = (computed_at: number, retry_after_ms = 3_000): Answer => ({ status: 'stale', retry_after_ms, computed_at, compute_ms: 5 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  hidden = false;
  calls = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input).split('?')[0]!;
    calls.push(String(input));
    const n = count(path);
    const a = answer(n);
    if (a === 500) return new Response('x', { status: 500 });
    if (a === 503) return new Response(JSON.stringify({ success: false, error: 'busy', retry_after_ms: 1_000 }), { status: 503 });
    return new Response(JSON.stringify({ success: true, ...a, data: DATA[path]?.(n) ?? [] }));
  }) as unknown as typeof fetch;
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('지난 값(stale)', () => {
  it('바로 보이고, 새 값이 올 때까지 retry_after_ms 마다 다시 읽고 멈춘다', async () => {
    answer = (n) => (n < 4 ? stale(n) : {}); // 세 번은 지난 값이지만 매번 더 새것이다
    await mount();
    expect(shown()).toEqual(nth(1));
    await pass(2_900);
    expect(counts()).toEqual(each(1));
    await pass(200);
    expect(shown()).toEqual(nth(2));
    await pass(6_000);
    expect(shown()).toEqual(nth(4));
    await pass(120_000);
    expect(counts()).toEqual(each(4));
  });

  it('값이 나아가지 않으면 간격을 두 배씩, 최대 30초까지 늘린다', async () => {
    const at: number[] = [];
    answer = () => { at.push(Date.now()); return stale(1); };
    const start = Date.now();
    await act(async () => { root.render(<TopOnly />); await vi.advanceTimersByTimeAsync(0); });
    await pass(200_000);
    const gaps = at.slice(1).map((t, i) => Math.round((t - at[i]!) / 1000));
    expect(at[0]! - start).toBeLessThan(1_000);
    expect(gaps.slice(0, 7)).toEqual([3, 6, 12, 24, 30, 30, 30]);
  });

  it('다시 읽기가 실패하면 보던 값을 두고 멈춘다', async () => {
    answer = (n) => (n === 1 ? stale(1) : 500);
    await mount();
    await pass(60_000);
    expect(shown()).toEqual(nth(1));
    expect(counts()).toEqual(each(2));
  });

  it('가려진 창에서는 쉬고, 다시 보이면 읽는다', async () => {
    answer = (n) => (n === 1 ? stale(1) : {});
    await mount();
    hidden = true;
    await pass(60_000);
    expect(counts()).toEqual(each(1));
    hidden = false;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
    expect(shown()).toEqual(nth(2));
  });

  it('화면을 떠나면 다시 읽지 않는다', async () => {
    answer = (n) => stale(n);
    await mount();
    act(() => root.render(null));
    await pass(60_000);
    expect(counts()).toEqual(each(1));
  });
});

describe('그 밖의 답', () => {
  it.each([['방금 센 답', {}], ['기록이 늘지 않은 마지막 답', { computed_at: 1, compute_ms: 5 }]])('%s — 다시 읽지 않는다', async (_name, a) => {
    answer = () => a;
    await mount();
    await pass(60_000);
    expect(shown()).toEqual(nth(1));
    expect(counts()).toEqual(each(1));
  });

  it('바쁨(503) — 실패로 보이지 않고 자리를 지키다가 값이 오면 보인다', async () => {
    answer = (n) => (n < 3 ? 503 : {});
    await mount();
    expect(shown().every((v) => v === undefined)).toBe(true);
    expect([home.modelUsageReady, top, home.topRequests, home.recent, today]).toEqual([false, undefined, undefined, undefined, undefined]);
    await pass(10_000);
    expect(shown()).toEqual(nth(3));
  });

  it('처음부터 실패하면 실패로 보인다', async () => {
    answer = () => 500;
    await mount();
    expect([home.modelUsageReady, top, home.topRequests, home.recent, today]).toEqual([true, null, null, null, null]);
    expect(counts()).toEqual(each(1));
  });

  it('에이전트 실제 모델 조회도 지난 값·바쁨을 알린다', async () => {
    const onNote = vi.fn();
    answer = () => ({ status: 'stale', retry_after_ms: 3_000, computed_at: 7 });
    await fetchSubagentModels({ project: null, onNote });
    expect(onNote).toHaveBeenLastCalledWith({ retryAfterMs: 3_000, computedAt: 7, computeMs: undefined });
    answer = () => 503;
    await fetchSubagentModels({ project: null, onNote });
    expect(onNote).toHaveBeenLastCalledWith({ retryAfterMs: 1_000 });
  });
});

function TopOnly(): null { useTopUsageSessions(null); return null; }
