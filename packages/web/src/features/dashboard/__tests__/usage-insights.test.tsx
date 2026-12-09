/**
 * usage-insights.test.tsx — 대시보드 사용량 한 줄(일별 추이·토큰 많이 쓴 요청) 회귀 테스트 (ux-clarity F3)
 *
 * 재현한 문제:
 *  - 서버는 /api/stats/sessions/daily(세션 × 일자 토큰)와 /api/requests/top(토큰 많은 요청)을 주지만
 *    화면 어디에도 없어 "요즘 얼마나 쓰나", "어디에 토큰이 많이 들었나" 를 알 수 없었다.
 *
 * 검증 핵심:
 *  - buildDays/parseDaily: 세션별 행을 날짜별로 더하고, 기록 없는 날도 0 으로 채워 14칸을 만든다.
 *  - parseTop: 사용자 입력은 미리보기, 도구 실행은 도구 이름+대상으로 한 줄을 만든다.
 *  - UsageInsightsView: 막대마다 날짜·토큰·세션 수 툴팁, Top 은 3개, 누르면 그 세션으로 이동.
 *    요청 한 줄은 원문이라 가리기 클래스(usage-top-text)를 단다.
 *  - UsageInsights: 마운트하면 두 API 를 한 번씩 읽는다(tz 포함). 실패하면 조용히 숨는다.
 *    top 은 대시보드 날짜 필터 기간(from/to)을 붙이고, 기간이 바뀌면 다시 읽는다(F3 후속).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { buildDays, parseDaily, parseTop, type DailyPoint, type TopRequest } from '../../../lib/usage-insights-api';
import { UsageInsights, UsageInsightsView } from '../UsageInsights';
import { LANGS, loadLocale, under } from '../../../test-support/locales';

ensureDom();

beforeEach(() => {
  globalThis.__setTestT?.((key, vars) => (vars ? `${key}(${JSON.stringify(vars)})` : key));
});

const unq = (html: string): string => html.replace(/&quot;/g, '"');
const K = 'ui:usage-insights';

describe('buildDays / parseDaily', () => {
  it('오늘을 끝으로 n 일의 날짜 키(로컬 기준)', () => {
    const now = new Date(2026, 11, 9, 15, 0, 0).getTime();
    const days = buildDays(now, 3);
    expect(days.keys).toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
    expect(days.from).toBe(new Date(2026, 11, 7).getTime());
  });

  it('세션별 행을 날짜별로 더하고 빈 날은 0', () => {
    const rows = [
      { date: '2026-12-09', session_id: 'a', tokens_total: 100 },
      { date: '2026-12-09', session_id: 'b', tokens_total: 50 },
      { date: '2026-12-07', session_id: 'a', tokens_total: 10 },
      { date: '2026-11-01', session_id: 'z', tokens_total: 999 },
    ];
    const pts = parseDaily(rows, ['2026-12-07', '2026-12-08', '2026-12-09']) as DailyPoint[];
    expect(pts).toEqual([
      { date: '2026-12-07', tokens: 10, sessions: 1 },
      { date: '2026-12-08', tokens: 0, sessions: 0 },
      { date: '2026-12-09', tokens: 150, sessions: 2 },
    ]);
  });

  it('모양이 틀리면 null', () => {
    expect(parseDaily(null, ['2026-12-09'])).toBeNull();
    expect(parseDaily({ a: 1 }, ['2026-12-09'])).toBeNull();
  });
});

describe('parseTop', () => {
  it('사용자 입력은 미리보기 첫 줄, 도구 실행은 도구 이름 + 대상', () => {
    const top = parseTop([
      { id: 'r1', session_id: 's1', type: 'prompt', tokens_total: 900, timestamp: 1, preview: '버그 고쳐줘\n둘째 줄', model: 'claude-opus' },
      { id: 'r2', session_id: 's2', type: 'tool_call', tokens_total: 500, timestamp: 2, tool_name: 'Read', tool_detail: '/Users/someone/a.ts' },
      { id: 'r3', session_id: 's3', type: 'system', tokens_total: 100, timestamp: 3, model: 'claude-haiku' },
      { nope: true },
    ]) as TopRequest[];
    expect(top.map((r) => r.text)).toEqual(['버그 고쳐줘', 'Read /Users/someone/a.ts', 'claude-haiku']);
    expect(top[0]).toMatchObject({ id: 'r1', sessionId: 's1', tokens: 900, kind: 'prompt' });
  });
  it('배열이 아니면 null', () => {
    expect(parseTop({})).toBeNull();
  });
});

describe('UsageInsightsView', () => {
  const daily: DailyPoint[] = [
    { date: '2026-12-08', tokens: 2_000_000, sessions: 3 },
    { date: '2026-12-09', tokens: 1_000_000, sessions: 1 },
  ];
  const top: TopRequest[] = ['a', 'b', 'c', 'd'].map((x, i) => ({
    id: x, sessionId: `s-${x}`, kind: 'prompt', tokens: 1000 - i, timestamp: i, text: `입력 ${x}`,
  }));

  it('막대마다 날짜·토큰·세션 수 툴팁, 가장 큰 날이 100%', () => {
    const html = unq(renderToStaticMarkup(<UsageInsightsView daily={daily} top={top} onSelectSession={() => {}} />));
    expect(html.match(/class="usage-day-bar"/g)?.length).toBe(2);
    expect(html).toContain('height:100%');
    expect(html).toContain('height:50%');
    expect(html).toContain(`${K}.day-tip({"date":"2026-12-08","tokens":"2.0M","sessions":3})`);
    expect(html).toContain(`${K}.today({"tokens":"1.0M"})`);
    expect(html).toContain(`${K}.average({"days":2,"tokens":"1.5M"})`);
  });

  it('평균은 쓴 날로만 나눈다 — 쉰 날(0)까지 나누면 24시간 카드와 규모가 어긋나 보인다(ux-clarity X4)', () => {
    const withIdle: DailyPoint[] = [
      { date: '2026-12-06', tokens: 0, sessions: 0 },
      { date: '2026-12-07', tokens: 0, sessions: 0 },
      { date: '2026-12-08', tokens: 2_000_000, sessions: 3 },
      { date: '2026-12-09', tokens: 1_000_000, sessions: 1 },
    ];
    const html = unq(renderToStaticMarkup(<UsageInsightsView daily={withIdle} top={[]} onSelectSession={() => {}} />));
    expect(html).toContain(`${K}.average({"days":2,"tokens":"1.5M"})`);
  });

  it('Top 은 3개, 원문 칸은 가리기 클래스', () => {
    const html = unq(renderToStaticMarkup(<UsageInsightsView daily={daily} top={top} onSelectSession={() => {}} />));
    expect(html.match(/class="usage-top-row"/g)?.length).toBe(3);
    expect(html).not.toContain('입력 d');
    expect(html.match(/class="usage-top-text"/g)?.length).toBe(3);
  });

  it('둘 다 없으면 아무것도 그리지 않는다', () => {
    expect(renderToStaticMarkup(<UsageInsightsView daily={null} top={null} onSelectSession={() => {}} />)).toBe('');
  });
});

describe('UsageInsights — 읽기와 이동', () => {
  const realFetch = globalThis.fetch;
  let container: HTMLDivElement;
  let root: Root;
  const urls: string[] = [];
  beforeEach(() => {
    urls.length = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    globalThis.fetch = realFetch;
  });
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
  };
  const mock = (ok: boolean): void => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (!ok) return new Response('boom', { status: 500 });
      if (url.includes('/api/requests/top')) {
        return new Response(JSON.stringify({ success: true, data: [
          { id: 'r1', session_id: 'sess-9', type: 'prompt', tokens_total: 900, timestamp: 1, preview: 'hello' },
        ] }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    }) as unknown as typeof fetch;
  };

  it('두 API 를 한 번씩 읽고, 요청을 누르면 그 세션으로 이동', async () => {
    mock(true);
    const onSelect = vi.fn();
    await act(async () => { root.render(<UsageInsights onSelectSession={onSelect} />); });
    await flush();
    expect(urls).toHaveLength(2);
    const daily = urls.find((u) => u.includes('/api/stats/sessions/daily?')) ?? '';
    expect(daily).toMatch(/from=\d+/);
    expect(daily).toMatch(/to=\d+/);
    expect(daily).toContain('tz=');
    expect(urls.find((u) => u.includes('/api/requests/top?'))).toContain('limit=5');
    const row = container.querySelector<HTMLButtonElement>('.usage-top-row');
    expect(row).not.toBeNull();
    await act(async () => { row!.click(); });
    expect(onSelect).toHaveBeenCalledWith('sess-9');
  });

  it('기간 없이 열면 top 에 from/to 를 붙이지 않는다', async () => {
    mock(true);
    await act(async () => { root.render(<UsageInsights onSelectSession={() => {}} />); });
    await flush();
    const top = urls.find((u) => u.includes('/api/requests/top?')) ?? '';
    expect(top).not.toContain('from=');
    expect(top).not.toContain('to=');
  });

  it('날짜 필터 기간을 top 에 붙이고, 기간이 바뀌면 다시 읽는다', async () => {
    mock(true);
    await act(async () => { root.render(<UsageInsights range={{ from: 1000, to: 2000 }} onSelectSession={() => {}} />); });
    await flush();
    expect(urls.filter((u) => u.includes('/api/requests/top?'))).toEqual([
      expect.stringMatching(/from=1000&to=2000/),
    ]);
    // 같은 기간 값(새 객체)으로 다시 그리면 다시 읽지 않는다
    await act(async () => { root.render(<UsageInsights range={{ from: 1000, to: 2000 }} onSelectSession={() => {}} />); });
    await flush();
    expect(urls.filter((u) => u.includes('/api/requests/top?'))).toHaveLength(1);
    await act(async () => { root.render(<UsageInsights range={{ from: 3000, to: 4000 }} onSelectSession={() => {}} />); });
    await flush();
    const tops = urls.filter((u) => u.includes('/api/requests/top?'));
    expect(tops).toHaveLength(2);
    expect(tops[1]).toMatch(/from=3000&to=4000/);
  });

  it('둘 다 실패하면 조용히 숨는다', async () => {
    mock(false);
    await act(async () => { root.render(<UsageInsights onSelectSession={() => {}} />); });
    await flush();
    expect(urls).toHaveLength(2);
    expect(container.innerHTML).toBe('');
  });
});

describe('문구 — 4개 언어', () => {
  it.each(LANGS)('%s', (lang) => {
    const u = under(loadLocale(lang, 'ui'), 'usage-insights');
    for (const k of ['aria', 'daily-label', 'daily-tip', 'day-tip', 'today', 'average', 'top-label', 'top-tip', 'top-row-tip']) {
      expect(u?.[k], k).toBeTruthy();
    }
    expect(u['day-tip']).toContain('{{tokens}}');
    expect(u['day-tip']).toContain('{{sessions}}');
    expect(u.average).toContain('{{days}}');
  });
});
