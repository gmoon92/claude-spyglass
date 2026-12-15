/**
 * usage-insights.test.tsx — 홈 일별 카드의 사용량(비용 무게)·평소 대비·비싼 세션 (4.17 F05·AS-13, 시안 v4)
 *
 * 재현한 문제:
 *  - 큰 숫자 "토큰" 은 98% 가 캐시 읽기라 체감과 맞지 않았다. 평균은 하루 전체 평균이라 아침에 열면 늘 평소보다 적었다.
 *  - "토큰을 가장 많이 쓴 요청" 은 요청 한 건이라 어느 일이 비쌌는지 알기 어려웠다 → 비싼 "세션" 3개(최종본 4절).
 *
 * 검증 핵심:
 *  - parseUsageToday: /api/usage/today 모양만 받는다. 틀리면 null(카드를 숨긴다).
 *  - 큰 숫자 = 오늘 사용량, 옆에 평소의 n배와 평소 값. 쓴 날 7일 미만이면 "평소 비교 전" + 쌓인 날 수.
 *  - 14일 막대는 사용량 기준, 오늘 칸 표시, 빈 날은 "기록 없음" 툴팁.
 *  - 비싼 세션(UsageTopList — 5.2 4b-2 부터 기간을 따르는 제 카드): 제목·프로젝트는 가리기 대상 클래스, 누르면 onOpenSession(세션 id).
 *    오늘 카드에는 더 없다(한 숫자는 한 곳, D3).
 *  - 문구: 한 줄 한 정보 — 줄표·가운데점 없음, 4개 언어, 짧은 칸은 영어도 짧게(6-8).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { parseUsageToday, type UsageToday } from '../../../lib/usage-insights-api';
import { UsageInsights, UsageInsightsView, UsageTopList } from '../UsageInsights';
import { LANGS, loadLocale, under } from '../../../test-support/locales';

ensureDom();

beforeEach(() => {
  globalThis.__setTestT?.((key, vars) => (vars ? `${key}(${JSON.stringify(vars)})` : key));
});

const unq = (html: string): string => html.replace(/&quot;/g, '"');
const K = 'ui:usage-insights';
const DAY = 86_400_000;
const T0 = new Date(2026, 11, 1).getTime();

function today(over: Partial<UsageToday> = {}): UsageToday {
  return {
    weight: 3_100_000, tokens: 25_600_000, typicalWeight: 2_400_000, ratio: 1.3, daysOfHistory: 9,
    days: Array.from({ length: 14 }, (_, i) => ({ dayStart: T0 + i * DAY, weight: i === 5 ? 0 : (i + 1) * 100_000, tokens: 1, sessions: 1 })),
    topSessions: [
      { sessionId: 's-a', weight: 4_800_000, tokens: 1 },
      { sessionId: 's-b', weight: 1_200_000, tokens: 1 },
    ],
    ...over,
  };
}
const sessions = [
  { id: 's-a', project_name: 'release-check', first_prompt_payload: JSON.stringify({ prompt: '배포 전 집계 확인' }) },
];

describe('parseUsageToday', () => {
  it('서버 모양을 화면 모양으로', () => {
    const r = parseUsageToday({
      weight: 10, tokens: 20, typical_weight: 5, ratio: 2, days_of_history: 7, as_of: 1, day_start: 0,
      days: [{ day_start: 0, weight: 10, tokens: 20, sessions: 1 }], top_sessions: [{ session_id: 's', weight: 10, tokens: 20 }],
    });
    expect(r).toEqual({
      weight: 10, tokens: 20, typicalWeight: 5, ratio: 2, daysOfHistory: 7,
      days: [{ dayStart: 0, weight: 10, tokens: 20, sessions: 1 }], topSessions: [{ sessionId: 's', weight: 10, tokens: 20 }],
    });
  });

  it('비교값이 없으면 null 그대로(0 으로 바꾸지 않는다), 모양이 틀리면 null', () => {
    expect(parseUsageToday({ weight: 1, tokens: 1, typical_weight: null, ratio: null, days_of_history: 3, days: [], top_sessions: [] })
      ?.ratio).toBeNull();
    expect(parseUsageToday({ weight: 'x' })).toBeNull();
    expect(parseUsageToday(null)).toBeNull();
  });
});

describe('UsageInsightsView', () => {
  const view = (data: UsageToday | null) =>
    unq(renderToStaticMarkup(<UsageInsightsView data={data} />));

  it('큰 숫자는 오늘 사용량, 옆에 평소의 n배와 평소 값', () => {
    const html = view(today());
    expect(html).toContain('3.1M');
    expect(html).toContain(`${K}.ratio({"ratio":1.3})`);
    expect(html).toContain(`${K}.typical({"weight":"2.4M"})`);
  });

  it('쓴 날 7일 미만이면 평소 비교 전 + 쌓인 날 수', () => {
    const html = view(today({ ratio: null, typicalWeight: null, daysOfHistory: 3 }));
    expect(html).toContain(`${K}.no-compare`);
    expect(html).toContain(`${K}.history({"days":3})`);
    expect(html).not.toContain(`${K}.ratio(`);
  });

  it('기록은 7일 넘게 있는데 이 시각까지는 평소 거의 안 썼으면(중앙값 0) 비교 전이 아니라 그 사실을 보인다(검증 R-U7)', () => {
    const html = view(today({ ratio: null, typicalWeight: 0, daysOfHistory: 9 }));
    expect(html).toContain(`${K}.typical-zero`);
    expect(html).not.toContain(`${K}.no-compare`);
    expect(html).not.toContain(`${K}.history(`);
  });

  it('평소도 0 이고 오늘도 0 이면 아직 오늘 사용이 없다고 보인다(기획 결정)', () => {
    const html = view(today({ weight: 0, ratio: null, typicalWeight: 0, daysOfHistory: 9 }));
    expect(html).toContain(`${K}.today-none`);
    expect(html).not.toContain(`${K}.typical-zero`);
  });

  it('DF-1 시안 순서 — 머리 「오늘 사용량 | 최근 14일 추이」 → 큰 숫자 → 14일 막대 → 바닥 「계산 방식」', () => {
    const html = view(today());
    const head = html.indexOf('<header class="home-card-head usage-head">');
    const title = html.indexOf(`<h2 class="home-card-title"`);
    const trend = html.indexOf(`>${K}.trend<`);
    const number = html.indexOf('class="usage-weight"');
    const chart = html.indexOf('class="usage-chart"');
    const method = html.indexOf('class="usage-method"');
    expect(head).toBeGreaterThan(-1);
    expect(html).toContain(`>${K}.title</h2>`);
    expect([head, title, trend, number, chart, method].every((v, i, a) => v > -1 && (i === 0 || a[i - 1] < v))).toBe(true);
    // 「오늘 사용량」 과 「계산 방식」 은 카드 하나 — 계산 방식이 카드 맨 끝.
    expect(html.indexOf('</details></section>')).toBeGreaterThan(method);
  });

  it('DF-1 큰 숫자는 단위를 작게 떼어 보인다(시안 「3.1M」 — 숫자 3.1 이 크게)', () => {
    const html = view(today());
    expect(html).toMatch(/class="usage-weight"[^>]*>3\.1<span class="usage-weight-unit">M<\/span><\/strong>/);
  });

  it('DF-1 14일 막대에 세로 눈금(최대·절반·0)과 아래 날짜(처음·가운데·오늘)가 있다', () => {
    const html = view(today());
    const scale = html.match(/<div class="usage-chart-scale"[^>]*>(.*?)<\/div>/)?.[1] ?? '';
    expect(scale).toBe('<span>1.4M</span><span>700.0k</span><span>0</span>');
    const dates = html.match(/<figcaption class="usage-chart-dates"[^>]*>(.*?)<\/figcaption>/)?.[1] ?? '';
    const spans = dates.match(/<span>(.*?)<\/span>/g) ?? [];
    expect(spans).toHaveLength(3);
    expect(spans[0]).not.toBe('<span></span>');
    expect(spans[1]).not.toBe('<span></span>');
    expect(spans[2]).toBe(`<span>${K}.period-today</span>`);
  });

  it('DF-1·DF-2·DF-3 CSS — 큰 숫자 72px 상한, 카드 제목 14px 굵게, 좁은 폭에서 지금 볼 것을 가로로 눕히지 않는다', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../../assets/css/cache-panel.css'), 'utf8');
    expect(css).toMatch(/\.usage-weight \{[^}]*font-size: clamp\(40px, 6\.5cqi, 72px\)/);
    expect(css).toMatch(/\.home-card-title \{[^}]*font-size: 14px; font-weight: 600; color: var\(--text-1\)/);
    // 예전: 1100px 아래에서 .home-pulse { flex-direction: row } — 이름표가 말줄임으로 사라지고 숫자만 남았다.
    expect(css).not.toMatch(/\.home-pulse \{[^}]*flex-direction: row/);
    expect(css).toMatch(/@media \(max-width: 600px\) \{\s*\.home-pulse \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  });

  it('계산 방식 접힘은 다른 접힘과 같은 chevron 을 쓴다(디자이너 대조 7)', () => {
    expect(view(today())).toMatch(/<summary[^>]*>.*ds-chevron/);
  });

  it('14일 막대는 사용량 기준, 오늘 칸 표시, 빈 날은 기록 없음', () => {
    const html = view(today());
    expect(html.match(/class="usage-day-bar"/g)?.length).toBe(14);
    expect(html).toContain('height:100%');
    expect(html.match(/usage-day is-today/g)?.length).toBe(1);
    expect(html).toContain(`${K}.day-empty(`);
  });

  it('오늘 카드에는 비싼 세션이 없다 — 기간을 따르는 제 카드로 갔다(K3·D3)', () => {
    expect(view(today())).not.toContain('usage-top-row');
  });

  it('비싼 세션(UsageTopList): 제목·프로젝트는 가리기 클래스, 목록에 없는 세션은 id 앞 8자', () => {
    const html = unq(renderToStaticMarkup(<UsageTopList top={today().topSessions} sessions={sessions} onOpenSession={() => {}} />));
    expect(html.match(/class="usage-top-row"/g)?.length).toBe(2);
    expect(html).toContain('<span class="usage-top-text">배포 전 집계 확인</span>');
    expect(html).toContain('<span class="usage-top-project">release-check</span>');
    expect(html).toContain('s-b');
    expect(html).toContain('4.8M');
  });

  it('계산 방식 펼침에 계수와 오늘 원 토큰', () => {
    const html = view(today());
    expect(html).toContain(`${K}.method`);
    expect(html).toContain(`${K}.raw-today({"tokens":"25.6M"})`);
  });

  it('14일 모두 0 이면 그리지 않는다, 데이터가 없어도', () => {
    const empty = today({ weight: 0, days: today().days.map((d) => ({ ...d, weight: 0 })), topSessions: [] });
    expect(view(empty)).toBe('');
    expect(view(null)).toBe('');
  });
});

describe('UsageInsights — 읽기와 이동', () => {
  let container: HTMLDivElement;
  let root: Root;
  const realFetch = globalThis.fetch;
  let urls: string[] = [];
  const body = {
    weight: 100, tokens: 20, typical_weight: 100, ratio: 1, days_of_history: 7, as_of: 1, day_start: 0,
    days: [{ day_start: 0, weight: 100, tokens: 20, sessions: 1 }], top_sessions: [{ session_id: 's-a', weight: 100, tokens: 20 }],
  };
  const flush = async (): Promise<void> => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

  beforeEach(() => {
    urls = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ success: true, data: body }), { status: 200 });
    }) as unknown as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    globalThis.fetch = realFetch;
  });

  it('/api/usage/today 를 읽는다', async () => {
    await act(async () => { root.render(<UsageInsights />); });
    await flush();
    expect(urls).toEqual(['/api/usage/today']);
    expect(container.querySelector('.usage-insights')).not.toBeNull();
  });

  it('비싼 세션을 누르면 그 세션 id 로 연다', () => {
    const onOpen = vi.fn();
    act(() => { root.render(<UsageTopList top={[{ sessionId: 's-a', weight: 100, tokens: 20 }]} sessions={sessions} onOpenSession={onOpen} />); });
    act(() => (container.querySelector('.usage-top-row') as HTMLButtonElement).click());
    expect(onOpen).toHaveBeenCalledWith('s-a');
  });

  it('프로젝트 필터를 붙이고, 바뀌면 다시 읽는다', async () => {
    await act(async () => { root.render(<UsageInsights project="hub" />); });
    await flush();
    await act(async () => { root.render(<UsageInsights project="toy" />); });
    await flush();
    expect(urls).toEqual(['/api/usage/today?project=hub', '/api/usage/today?project=toy']);
  });

  it('실패하면 조용히 숨는다', async () => {
    globalThis.fetch = vi.fn(async () => new Response('x', { status: 500 })) as unknown as typeof fetch;
    await act(async () => { root.render(<UsageInsights />); });
    await flush();
    expect(container.innerHTML).toBe('');
  });
});

describe('문구 — 4개 언어', () => {
  const KEYS = [
    'aria', 'title', 'trend', 'period', 'today-aria', 'ratio', 'typical', 'no-compare', 'history',
    'no-compare-tip', 'day-tip', 'day-empty', 'method', 'method-input', 'method-output', 'method-cache-write',
    'method-cache-read', 'raw-today', 'not-billing', 'top-label', 'top-tip', 'top-row-tip', 'typical-zero', 'today-none', 'period-today',
  ];
  /** 칸 이름처럼 짧아야 하는 문구 — 영어도 짧게(최종본 6-8, 1024 폭). */
  const SHORT = ['title', 'trend', 'period', 'no-compare', 'method', 'top-label'];

  it.each(LANGS)('%s — 키가 다 있고, 줄표·가운데점이 없다', (lang) => {
    const u = under(loadLocale(lang, 'ui'), 'usage-insights');
    for (const k of KEYS) expect(u?.[k], k).toBeTruthy();
    for (const k of KEYS) expect(u[k], k).not.toMatch(/[·—–]/);
    expect(u.ratio).toContain('{{ratio}}');
    expect(u.history).toContain('{{days}}');
  });

  it.each(LANGS)('%s — 짧은 칸은 18자 이내', (lang) => {
    const u = under(loadLocale(lang, 'ui'), 'usage-insights');
    for (const k of SHORT) expect(u[k].length, `${k}: ${u[k]}`).toBeLessThanOrEqual(18);
  });
});
