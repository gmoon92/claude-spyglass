/**
 * home-final-qa.test.tsx — 5.2 최종 검증 실패 홈 F1·F4·F2 재현 (검증팀장 final-result.md)
 *
 *  - F1: 직접 지정 12-10~12-14 를 고르면 트리거·카드 머리(rangeLabel)가 「2026-12-09 ~ 2026-12-14」 로 하루 앞섰다.
 *        formatCustomRange 가 toISOString()(UTC)이라 KST 로컬 00:00 이 전날로 보였다 → 로컬 날짜.
 *  - F4: 「지금 볼 것」 활동 중 줄이 div 라 눌러도 아무 일이 없었다 → 다른 줄처럼 누르면 세션 화면(/sessions).
 *  - F2: 「자세히」 머리 원 토큰(/api/usage/today tokens)과 펼친 「토큰 오늘」 합계(/api/dashboard 오늘 totalTokens)가
 *        같은 패널에서 달랐다 → 머리도 합계와 같은 값·같은 반올림.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HomeLayout } from '../HomeLayout';
import { rangeLabel } from '../../components/DateRangeDropdown';
import { HomePulseView } from '../../features/dashboard/HomePulse';
import { useAppStore } from '../../stores/app-store';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();

describe('F1 직접 지정 기간 표시는 로컬 날짜', () => {
  // 테스트는 TZ=UTC 고정(vitest.config.ts) — KST(+9)는 로컬 날짜 getter 를 +9시간으로 바꿔 끼워 재현한다.
  //   예전 toISOString() 은 getter 와 무관하게 UTC 날짜를 내서 KST 12-10 00:00(= UTC 12-09 15:00)을 12-09 로 보였다.
  const KST = 9 * 3_600_000;
  afterEach(() => { vi.restoreAllMocks(); });

  it('KST 12-10 00:00 ~ 12-14 23:59 는 「2026-12-10 ~ 2026-12-14」', () => {
    vi.spyOn(Date.prototype, 'getFullYear').mockImplementation(function (this: Date) { return new Date(this.getTime() + KST).getUTCFullYear(); });
    vi.spyOn(Date.prototype, 'getMonth').mockImplementation(function (this: Date) { return new Date(this.getTime() + KST).getUTCMonth(); });
    vi.spyOn(Date.prototype, 'getDate').mockImplementation(function (this: Date) { return new Date(this.getTime() + KST).getUTCDate(); });
    const from = Date.UTC(2026, 11, 9, 15, 0, 0, 0);
    const to = Date.UTC(2026, 11, 14, 14, 59, 59, 999);
    expect(rangeLabel({ type: 'custom', from, to }, (k) => k)).toBe('2026-12-10 ~ 2026-12-14');
  });
});

describe('F4 활동 중 줄은 세션 화면으로 간다', () => {
  it('라우터 안이면 활동 중 줄이 /sessions 링크다(다른 줄처럼 누를 수 있다)', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <HomePulseView active={3} blocked={0} docsToFix={0} docsLink sessionsLink />
      </MemoryRouter>,
    );
    expect(html).toMatch(/<a class="pulse-row" data-pulse="active" href="\/sessions">/);
  });

  it('누르면 세션 화면으로 옮긴다', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<HomePulseView active={3} blocked={0} docsToFix={0} docsLink sessionsLink />} />
            <Route path="/sessions" element={<p data-at="sessions" />} />
          </Routes>
        </MemoryRouter>,
      );
    });
    await act(async () => { host.querySelector<HTMLElement>('[data-pulse="active"]')!.click(); });
    expect(host.querySelector('[data-at="sessions"]')).not.toBeNull();
    act(() => root.unmount());
    host.remove();
  });
});

describe('F2 자세히 머리 원 토큰 = 펼친 토큰 합계', () => {
  const NOW = Date.now();
  const realFetch = globalThis.fetch;
  let container: HTMLDivElement;
  let root: Root;

  function respond(url: string): unknown {
    if (url.startsWith('/api/friction')) return { totals: {}, repeated_failures: [], top_failing_tools: [], by_session: [] };
    // 따로 읽는 /api/usage/today 원 토큰은 합계와 어긋난다(495.9M ↔ 495.6M 재현) — 머리는 이 값을 쓰면 안 된다.
    if (url.startsWith('/api/usage/today')) {
      return { weight: 1200, tokens: 495_900_000, typical_weight: null, ratio: null, days_of_history: 1, as_of: NOW, day_start: NOW,
        days: [{ day_start: NOW - 3_600_000, weight: 1200 }], top_sessions: [] };
    }
    if (url.startsWith('/api/dashboard')) {
      return { summary: { totalSessions: 1, totalRequests: 42, totalTokens: 495_600_000, activeSessions: 1, avgDurationMs: 100,
        p95DurationMs: 3610, errorRate: 0.0161, tokensEstimated: false,
        tokenBreakdown: { input: 600_000, output: 200_000, cacheCreation: 7_400_000, cacheRead: 487_400_000 } },
        requests: null, projects: [], types: [], tools: [], active: [], sessions: {} };
    }
    if (url.startsWith('/api/stats/cache')) return { hitRate: 0.9, cacheReadTokens: 1, cacheCreationTokens: 1 };
    return [];
  }

  beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
  beforeEach(() => {
    globalThis.__setTestT?.((key: string, vars?: Record<string, unknown>) => (vars ? `${key}(${JSON.stringify(vars)})` : key));
    globalThis.fetch = vi.fn(async (u: RequestInfo | URL) =>
      new Response(JSON.stringify({ success: true, data: respond(String(u)) }), { status: 200 })) as unknown as typeof fetch;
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

  it('머리 「원 토큰」 과 「토큰 오늘」 합계가 같은 글자(495.6M)', async () => {
    await act(async () => { root.render(<MemoryRouter><HomeLayout /></MemoryRouter>); });
    for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const toggle = container.querySelector<HTMLElement>('[data-home-detail-toggle]')!;
    const tok = container.querySelector<HTMLElement>('[data-home-detail-col="tokens"]')!;
    expect(tok.textContent).toContain('495.6M');
    expect(toggle.textContent).toContain('ui:home-detail.raw({"tokens":"495.6M"})');
    expect(toggle.textContent).not.toContain('495.9M');
  });
});
