/**
 * today-panels.test.tsx — 「오늘」의 두 패널: 한도, 지난주에 한 일. 값은 모두 지어냈고 번역을 읽지 않아 문구는 열쇠로 온다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';
import { useViewStore } from '../../../stores/view-store';
import { LastWeekPanel } from '../LastWeekPanel';
import { LimitPanel } from '../LimitPanel';
import type { StatusPayload } from '../../../lib/status-api';
import { limitsOf } from '../../../menubar/menubar-data';
import { limitFoot } from '../limit-words';
import { clockName, dayName } from '../../picture/words';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SINCE = Date.UTC(2026, 9, 5, 10);
const NOW = SINCE + 4 * DAY + 2 * HOUR;

/** 주소의 앞머리마다 답. 없으면 오지 않은 답, null 이면 실패다. */
let answers: Record<string, unknown>;
let urls: string[];
let waiting: Array<() => void>;
let copied: string | null;
let canCopy: boolean;
let root: Root;
let host: HTMLElement;

const reply = (url: string): Response | null => {
  const key = Object.keys(answers).filter((k) => url.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  if (key === undefined) return null;
  return new Response(JSON.stringify({ success: answers[key] !== null, data: answers[key] }), { status: answers[key] === null ? 500 : 200 });
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ now: NOW });
  answers = {};
  urls = [];
  waiting = [];
  copied = null;
  canCopy = true;
  vi.stubGlobal('fetch', vi.fn((u: string) => {
    urls.push(String(u));
    return new Promise<Response>((done) => {
      const send = (): void => { const res = reply(String(u)); if (res) done(res); else waiting.push(send); };
      send();
    });
  }));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { if (!canCopy) throw new Error('막힘'); copied = text; } } });
  useSSEStore.setState(initialSSEState);
  useViewStore.setState({ views: new Map() });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setPrivacyMask(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const Where = () => <output>{useLocation().pathname}</output>;
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const show = async (node: ReactElement) => {
  await act(async () => { root.render(<MemoryRouter>{node}<Where /></MemoryRouter>); });
  await settle();
};
/** 기다리던 요청에 지금의 answers 로 답한다. */
const arrive = async (more: Record<string, unknown>) => {
  Object.assign(answers, more);
  await act(async () => { waiting.splice(0).forEach((send) => send()); });
  await settle();
};
const where = () => host.querySelector('output')!.textContent;
const text = () => host.textContent!;

describe('한도', () => {
  const limits = (more: Record<string, unknown> = {}) => ({
    state: 'ok', observed_at: NOW - HOUR, stale: false, refilled_at: null,
    seven_day: { used_percentage: 46.6, resets_at: SINCE + 7 * DAY }, five_hour: { used_percentage: 21, resets_at: NOW + HOUR }, ...more,
  });
  const WEEK = { since: SINCE, resets_at: SINCE + 7 * DAY, points: [{ at: SINCE + HOUR, used: 12 }] };
  const given = (more?: Record<string, unknown>) => { answers = { '/api/usage/limits': limits(more), '/api/usage/limits/week': WEEK }; };
  const days = () => [...host.querySelectorAll<HTMLButtonElement>('.limit-days button')];
  const lines = () => [...host.querySelectorAll('.limit-line')].map((l) => `${l.querySelector('b')!.textContent} ${l.lastElementChild!.textContent}`);

  it('이번 창의 길과 두 한도의 지금 값을 보이고, 날을 누르면 그날로 간다', async () => {
    given();
    await show(<LimitPanel />);
    expect(days().map((d) => /\d+%/.exec(d.getAttribute('aria-label')!)?.[0] ?? '')).toEqual(['12%', '12%', '12%', '12%', '47%', '', '', '']);
    expect(host.querySelector('.limit-roads .now')).not.toBeNull();
    expect(lines()).toEqual(['47% ui:panels.limit-reset', '21% ui:panels.limit-reset']);
    expect(days().map((d) => d.disabled)).toEqual([false, false, false, false, false, true, true, true]);
    await act(async () => days()[1].click());
    expect(where()).toBe('/today/2026-10-06');
  });
  it('두 한도에 지난 시간의 눈금이 있다. 5시간 한도의 눈금은 메뉴 막대의 것과 같은 자리다', async () => {
    given();
    await show(<LimitPanel />);
    const marks = [...host.querySelectorAll<HTMLElement>('.limit-line .meter i')].map((i) => i.style.insetInlineStart);
    const status = { items: [{ id: 'limits', detail: { ...limits(), observed_at: NOW } }] } as unknown as StatusPayload;
    expect(marks).toHaveLength(2);
    expect(marks[1]).toBe('80%');
    expect(marks[1]).toBe(`${limitsOf(status, NOW).find((l) => l.name === 'five')!.elapsed}%`);
  });
  it('앞 한도의 길이 있으면 겹치고 이맘때를 견준다. 길을 누르면 지난번의 그날로 간다', async () => {
    given();
    answers['/api/usage/limits/week'] = { ...WEEK, last: { since: SINCE - 7 * DAY, points: [{ at: SINCE - 6 * DAY, used: 52 }] } };
    await show(<LimitPanel />);
    expect(text()).toContain('ui:pace.compare');
    const hit = host.querySelector<SVGPathElement>('.limit-roads .hit')!;
    hit.ownerSVGElement!.getBoundingClientRect = () => ({ left: 0, width: 800 }) as DOMRect;
    await act(async () => { hit.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 150 })); });
    expect(where()).toBe('/today/2026-09-29');
  });
  it('앞 한도의 기록이 없으면 견주는 말도 없다', async () => {
    given();
    await show(<LimitPanel />);
    expect(text()).not.toContain('ui:pace.');
    expect(host.querySelector('.limit-roads :is(.was, .hit)')).toBeNull();
  });
  it('지나온 길을 못 읽어도 지금 값은 보인다', async () => {
    given();
    answers['/api/usage/limits/week'] = null;
    await show(<LimitPanel />);
    expect(host.querySelector('.limit-roads .now')).toBeNull();
    expect(host.querySelector('.limit-roads .here')).not.toBeNull();
    expect(lines()).toHaveLength(2);
  });
  it('오래된 값이면 언제 본 값인지를 먼저 말하고, 다시 0 이 되는 때도 적는다', async () => {
    given({ stale: true });
    await show(<LimitPanel />);
    expect(lines()).toEqual(['47% ui:panels.limit-old · ui:panels.limit-reset', '21% ui:panels.limit-old · ui:panels.limit-reset']);
  });
  it('오늘 본 값이 아니면 날도 적는다', () => {
    const t = (key: string, vars?: Record<string, unknown>) => `${key} ${vars!.when}`;
    const at = (day: number, hour: number) => new Date(2026, 9, day, hour, 55).getTime();
    const foot = (seen: number) => limitFoot(t, { used: 4, reset: '그때', seen }, at(9, 2));
    expect(foot(at(9, 1))).toBe(`ui:panels.limit-old ${clockName(at(9, 1))} · ui:panels.limit-reset 그때`);
    expect(foot(at(8, 19))).toBe(`ui:panels.limit-old ${dayName(at(8, 19))} ${clockName(at(8, 19))} · ui:panels.limit-reset 그때`);
  });
  it('다시 0 이 된 뒤 아직 안 썼으면 0% 라고 하지 않고 그때를 말한다', async () => {
    given({ seven_day: null, five_hour: null, refilled_at: { seven_day: NOW - HOUR } });
    await show(<LimitPanel />);
    expect(text()).toContain('ui:panels.limit-again');
    expect(lines()).toEqual([]);
  });
  it.each([
    ['한도가 없는 계정', { state: 'none', seven_day: null, five_hour: null }, 'ui:panels.limit-no-plan'],
    ['아직 본 적이 없음', { state: 'unknown', seven_day: null, five_hour: null }, 'ui:panels.limit-none'],
    ['지난 5시간 창뿐', { seven_day: null, five_hour: { used_percentage: 80, resets_at: NOW - 1 } }, 'ui:panels.limit-none'],
  ])('%s 이면 그렇게 말한다', async (_, more, said) => {
    given(more);
    await show(<LimitPanel />);
    expect(host.querySelector('.panel-say')!.textContent).toBe(said);
    expect(days()).toEqual([]);
  });
});

describe('지난주에 한 일', () => {
  const rate = (called: number, miss: number) => ({ called, rule_miss: miss, judged_miss: 0, recall_miss: 0, denominator: called + miss });
  const doc = (id: number, name: string, turns: number, r: unknown) => ({ id, kind: 'skill', name, projects: [], locations: [], turns, calls: turns, rate: r });
  const USAGE = {
    weight: 2_000_000, tokens: 1, cache_read_tokens: 3_000_000, prev_weight: 1_000_000, days: [],
    projects: [['가게', 1_500_000], ['편지', 300_000], ['지도', 150_000], ['달력', 50_000]].map(([project_name, weight], i) => ({ project_name, project_alias_no: i + 1, weight })),
  };
  const HEALTH = {
    range: { from: 1, to: 2 }, rules: [], rule_hits: [], rule_summary: { human_turns: 9, unknown_turns: 0 }, ghost: [], cleanup: [],
    summary: { docs: 2, called: 2, unused: 0, unused_90d: 0, ghost_calls: 0, needs_fix: 1 },
    docs: [doc(1, '쪽지-쓰기', 5, rate(4, 0)), doc(2, '내보내기', 30, rate(24, 6))],
  };
  const BLOCKED = { runs: [{ session_id: 's-1', project_name: '가게', tool_name: 'Bash', streak: 6, first_turn_id: 't1', first_turn_index: 3, last_turn_index: 5, alias_no: 8 }] };
  const ALL = { '/api/usage/week': USAGE, '/api/docs-health': HEALTH, '/api/friction/week': BLOCKED };
  const group = (title: string) => [...host.querySelectorAll('.panel-group')].find((g) => g.querySelector('h3')!.textContent === title)!;
  const rows = (title: string) => [...group(title).querySelectorAll('li')].map((l) => l.firstElementChild!.textContent);
  const said = () => [...host.querySelectorAll('[role="status"]')].at(-1)!.textContent;
  const copy = () => host.querySelector<HTMLButtonElement>('.panel-do')!;

  it('먼저 온 묶음부터 채우고, 다 올 때까지 복사를 막는다', async () => {
    await show(<LastWeekPanel />);
    expect(copy().disabled).toBe(true);
    await arrive({ '/api/friction/week': BLOCKED });
    expect(rows('ui:tool-stats.blocked-title')).toEqual(['Bash']);
    expect(group('ui:weekly.projects').getAttribute('aria-busy')).toBe('true');
    await arrive(ALL);
    expect(rows('ui:weekly.projects')).toEqual(['가게', '편지', '지도']);
    expect(rows('ui:weekly.called')).toEqual(['내보내기', '쪽지-쓰기']);
    expect(rows('ui:weekly.missed')).toEqual(['내보내기']);
    expect(copy().disabled).toBe(false);
  });
  it('하나를 못 읽으면 그 묶음에만 다시 읽기가 서고, 나머지는 복사된다', async () => {
    answers = { ...ALL, '/api/friction/week': null };
    await show(<LastWeekPanel />);
    expect(group('ui:tool-stats.blocked-title').querySelector('button')).not.toBeNull();
    expect(group('ui:weekly.projects').querySelector('button')).toBeNull();
    await act(async () => copy().click());
    expect(copied).toContain('내보내기');
    expect(said()).toBe('ui:weekly.copied');
  });
  it('모두 못 읽으면 묶음마다가 아니라 한 번만 말하고, 누르면 셋을 다시 읽는다', async () => {
    answers = { '/api/usage/week': null, '/api/docs-health': null, '/api/friction/week': null };
    await show(<LastWeekPanel />);
    expect(host.querySelectorAll('.load-failed')).toHaveLength(1);
    expect(host.querySelector('.panel-group')).toBeNull();
    answers = ALL;
    await act(async () => host.querySelector<HTMLButtonElement>('.load-failed-retry')!.click());
    await settle();
    expect(rows('ui:weekly.projects')).toEqual(['가게', '편지', '지도']);
    expect(rows('ui:weekly.called')).toEqual(['내보내기', '쪽지-쓰기']);
    expect(rows('ui:tool-stats.blocked-title')).toEqual(['Bash']);
  });
  it('복사하지 못하면 그렇게 말한다', async () => {
    answers = ALL;
    canCopy = false;
    await show(<LastWeekPanel />);
    await act(async () => copy().click());
    expect(said()).toBe('ui:weekly.copy-failed');
  });
  it('이름을 가리면 보이는 것과 복사한 글에 프로젝트 이름이 없다', async () => {
    answers = ALL;
    setPrivacyMask(true);
    await show(<LastWeekPanel />);
    await act(async () => copy().click());
    for (const seen of [text(), copied!]) expect(seen).not.toContain('가게');
  });
  it('줄을 누르면 그 문서와 그 대화가 열린다', async () => {
    answers = ALL;
    await show(<LastWeekPanel />);
    const go = (title: string) => act(async () => group(title).querySelector('a')!.click());
    await go('ui:weekly.called');
    expect(where()).toMatch(/^\/docs\//);
    await go('ui:tool-stats.blocked-title');
    expect(where()).toBe('/sessions/s-1');
  });
  it('지난주에 쓴 것이 없으면 묶음을 세우지 않는다', async () => {
    answers = { ...ALL, '/api/usage/week': { ...USAGE, weight: 0, projects: [] } };
    await show(<LastWeekPanel />);
    expect(text()).toContain('ui:panels.week-none');
    expect(host.querySelector('.panel-group')).toBeNull();
  });
});
