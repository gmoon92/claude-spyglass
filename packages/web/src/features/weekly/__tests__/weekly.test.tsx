/**
 * 주간 요약 — 화면(WeeklyView)·띠(WeeklyBand)·복사하는 글(summaryText)
 *
 *  - 문서의 불림·놓침은 문서 건강 응답의 값 그대로이고, 저장소마다 있는 같은 문서는 한 번만 보인다.
 *  - 그 전주 기록이 없으면 비교하지 않는다.
 *  - 가리기를 켜면 화면과 복사한 글 모두에 프로젝트 이름과 오류 원문이 없다.
 *  - 띠는 그 주에 한 번만 뜨고, 지난주 기록이 없거나 다른 띠가 떠 있으면 뜨지 않는다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { ensureDom } from '../../../test-support/ensure-dom';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { useViewStore } from '../../../stores/view-store';
import { lastWeekOf } from '../../../../../types/src/week';
import { WEEKLY_BAND_DELAY_MS, WeeklyBand } from '../WeeklyBand';
import { WeeklyView } from '../WeeklyView';
import { parseWeekUsage } from '../weekly-data';
import { compareText } from '../weekly-text';

ensureDom();

const NOW = new Date(2026, 11, 30, 9).getTime();
const WEEK = lastWeekOf(NOW);
const ERROR_LINE = 'cat: /Users/someone/demo-app/none.md: No such file or directory';
const rate = (called: number, miss: number) => ({ called, rule_miss: miss, judged_miss: 0, recall_miss: 0, denominator: called + miss });
const doc = (id: number, name: string, turns: number, r: unknown) => ({ id, kind: 'skill', name, projects: [], locations: [], turns, calls: turns, rate: r });

let usage: Record<string, unknown>;
let urls: string[];
let copied: string;
let host: HTMLDivElement;
let root: Root;
const realFetch = globalThis.fetch;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  useViewStore.setState({ views: new Map() });
  urls = [];
  copied = '';
  usage = {
    from: WEEK.from, to: WEEK.to, prev_from: WEEK.prevFrom, weight: 2_000_000, tokens: 1, cache_read_tokens: 3_000_000, prev_weight: 1_000_000,
    days: Array.from({ length: 7 }, (_, i) => ({ day_start: WEEK.from + i * 86_400_000, weight: i * 1000, tokens: 1, sessions: 1 })),
    projects: [{ project_name: 'demo-app', project_alias_no: 4, weight: 1_500_000 }, { project_name: 'tiny', project_alias_no: 5, weight: 10 }],
  };
  const health = {
    range: { from: WEEK.from, to: WEEK.to }, rules: [], rule_hits: [], rule_summary: { human_turns: 9, unknown_turns: 0 }, ghost: [], cleanup: [],
    summary: { docs: 4, called: 3, unused: 1, unused_90d: 0, ghost_calls: 0, needs_fix: 1 },
    docs: [doc(1, 'write-notes', 5, rate(4, 0)), doc(2, 'ship-it', 30, rate(24, 6)), doc(3, 'ship-it', 30, rate(24, 6)), doc(4, 'never-used', 0, rate(0, 0))],
  };
  const blocked = { from: WEEK.from, to: WEEK.to, runs: [
    { session_id: 'sess-0001', project_name: 'demo-app', tool_name: 'Bash', streak: 6, first_turn_id: 't1', first_turn_index: 3, last_turn_index: 5, alias_no: 8, cause: { kind: 'missing-path', count: 6, line: ERROR_LINE } },
  ] };
  globalThis.fetch = vi.fn(async (u: RequestInfo | URL) => {
    const url = String(u);
    urls.push(url);
    const data = url.startsWith('/api/usage/week') ? usage : url.startsWith('/api/friction/week') ? blocked : url.startsWith('/api/docs-health') ? health : null;
    return new Response(JSON.stringify({ success: data !== null, data }), { status: 200 });
  }) as unknown as typeof fetch;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setPrivacyMask(false);
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

const show = async (el: ReactElement, path = '/'): Promise<void> => {
  await act(async () => { root.render(<MemoryRouter initialEntries={[path]}>{el}</MemoryRouter>); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
};
const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const band = (): Element | null => host.querySelector('[data-band="weekly"]');
const rows = (card: number): string[] => [...host.querySelectorAll('.weekly-docs')[card]!.querySelectorAll('a.weekly-doc')].map((a) => `${a.querySelector('.weekly-doc-name')!.textContent} ${a.querySelector('b')!.textContent}`);

describe('주간 요약 화면', () => {
  it('문서 건강을 지난주로 읽어 많이 불린 순과 놓친 순으로 한 번씩만 보인다', async () => {
    await show(<WeeklyView />);
    expect(urls).toContain(`/api/docs-health?from=${WEEK.from}&to=${WEEK.to}&shape=packed`);
    expect(rows(0)).toEqual(['ship-it 30', 'write-notes 5']);
    expect(rows(1)).toEqual(['ship-it 6']);
  });

  it('막힌 곳에 까닭과 할 일이 붙는다', async () => {
    await show(<WeeklyView />);
    expect(host.querySelector('.blocked-row [data-cause="missing-path"]')).not.toBeNull();
    expect(host.textContent).toContain('friction.remedy.error');
  });

  it.each([false, true])('[요약 복사] — 가리기 %s', async (masked) => {
    setPrivacyMask(masked);
    await show(<WeeklyView />);
    await act(async () => { host.querySelector<HTMLButtonElement>('button.home-tool-btn')!.click(); });
    expect(copied).toContain('ship-it');
    expect(copied).toContain('friction.remedy.missing-path.label');
    expect(copied).not.toContain('No such file');
    for (const text of [copied, host.innerHTML]) expect(text.includes('demo-app')).toBe(!masked);
    expect(host.textContent!.includes('friction.remedy.error')).toBe(!masked);
  });

  it('요약을 열면 본 것으로 적어 띠가 뜨지 않는다', async () => {
    await show(<WeeklyView />, '/weekly');
    await show(<WeeklyBand wait={false} />);
    await pass(WEEKLY_BAND_DELAY_MS);
    expect(band()).toBeNull();
  });
});

describe('그 전주 대비', () => {
  const t = ((key: string, vars?: { pct?: number }) => `${key.replace('ui:weekly.compare-', '')}${vars?.pct ?? ''}`) as never;
  it.each([
    [1_000_000, 'more100'], [4_000_000, 'less50'], [2_000_100, 'same'], [0, 'none'], [null, 'later'],
  ])('그 전주 %s', (prev, expected) => {
    expect(compareText(parseWeekUsage({ ...usage, prev_weight: prev })!, t)).toBe(expected);
  });
});

describe('주간 요약 띠', () => {
  it('첫 화면이 읽을 시간을 둔 뒤 한 번 뜨고, 다시 열면 뜨지 않는다', async () => {
    await show(<WeeklyBand wait={false} />);
    expect(urls).toEqual([]);
    await pass(WEEKLY_BAND_DELAY_MS);
    expect(band()).not.toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    await show(<WeeklyBand wait={false} />);
    await pass(WEEKLY_BAND_DELAY_MS);
    expect(band()).toBeNull();
  });

  it('지난주 기록이 없으면 뜨지 않는다', async () => {
    usage.weight = 0;
    await show(<WeeklyBand wait={false} />);
    await pass(WEEKLY_BAND_DELAY_MS);
    expect(band()).toBeNull();
  });

  it('다른 띠가 떠 있으면 기다렸다가 뜬다', async () => {
    await show(<WeeklyBand wait />);
    await pass(WEEKLY_BAND_DELAY_MS);
    expect(band()).toBeNull();
    await show(<WeeklyBand wait={false} />);
    await pass(WEEKLY_BAND_DELAY_MS);
    expect(band()).not.toBeNull();
  });

  it('창을 켜 둔 채 월요일이 지나면 돌아올 때 새 주의 띠가 뜬다', async () => {
    await show(<WeeklyBand wait={false} />);
    await pass(WEEKLY_BAND_DELAY_MS);
    await act(async () => { host.querySelector<HTMLButtonElement>('.notice-close')!.click(); });
    expect(band()).toBeNull();
    vi.setSystemTime(NOW + 7 * 86_400_000);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await pass(WEEKLY_BAND_DELAY_MS);
    expect(band()).not.toBeNull();
  });
});
