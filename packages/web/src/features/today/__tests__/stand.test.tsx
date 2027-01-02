/** 「오늘」을 처음 열 때 오른쪽 패널과 아래의 줄이 한꺼번에 서는가. 값은 모두 지어냈고 문구는 열쇠로 온다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { DayHours, NowFinished, NowResponse } from '@spyglass/types';
import { TODAY_PANELS } from '../../../app/today-route';
import { FRAME_START, useFrameStore } from '../../../components/frame/frame-store';
import { Panels } from '../../../components/panels/Panels';
import { togglePanel, usePanelsStore } from '../../../components/panels/panels-store';
import { LONGEST_MS, STAND_START, useStandStore, WAITED } from '../../../components/panels/stand-store';
import { useNowStore } from '../../now/now-store';
import { TodayScreen } from '../TodayScreen';

const NOW = Date.UTC(2026, 9, 5, 10);
const HOUR = 3_600_000;
const day: DayHours = {
  range: 'day', used: { from: NOW, asks: 5, tokens: { input: 1, cache_write: 2, cache_read: 3, output: 4 } }, from: NOW - 24 * HOUR, to: NOW,
  hours: [{ hour_ts: NOW - HOUR, a: 30, rest: 0 }], talks: ['a'], names: { a: '검색 화면 정리' }, projects: { a: '쇼핑몰' }, alias_no: { a: 3 }, project_alias_no: { a: 1 }, scale: null, typical: null, marks: [],
};
const done: NowFinished = { key: 'finished:x', sessionId: 'x', name: '끝난 것', project: '쇼핑몰', projectAliasNo: 1, at: NOW - 9 * 60_000, turnId: 't9', answer: null, files: 0 };
const now: NowResponse = { asOf: NOW, waiting: [], finished: { rows: [done], more: 0, workers: 0 }, running: [], settling: [] };

const COMPUTER = '/api/this-computer';
const LIMITS = '/api/usage/limits';
const WEEK = '/api/usage/limits/week';
const AGAIN = '/api/again';
const MINI = '/api/picture/talk-mini';
const ANSWERS: Record<string, unknown> = {
  '/api/usage/today': { weight: 400, tokens: 9, typical_weight: 250, ratio: 1.6, days_of_history: 10, days: [], top_sessions: [] },
  // 45초가 지난 값이라 다음 시험이 열 때 지워진다. 남으면 그 시험에서는 답이 처음부터 온 것이 된다.
  [COMPUTER]: { asOf: NOW - HOUR, memory: 16e9, all: 41, claude: 0, hour: [], talks: [] },
  [LIMITS]: { state: 'ok', observed_at: NOW, stale: false, seven_day: { used_percentage: 40, resets_at: NOW + 72 * HOUR }, five_hour: null, refilled_at: null },
  [WEEK]: { since: NOW - 96 * HOUR, resets_at: NOW + 72 * HOUR, points: [], last: null },
  [AGAIN]: { rows: [{ id: 'w/1', kind: 'said', name: '표는 합계부터', tool: null, explain: null, times: 6, talks: 5, days: 4, hits: Array(30).fill(0), door: null, goal: null, ahead: 0, top: 1, stopped: false, door_at: null }], away: [] },
  [MINI]: { talks: {} },
};

let root: Root;
let host: HTMLElement;
/** 아직 답하지 않은 것. */
let held: Map<string, Array<(ok: boolean) => void>>;

/** 프레임 하나. 짧게 두어 답을 여럿 받아도 기다리는 시간에 거의 들지 않는다. */
const FRAME = 1;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** 받은 답을 그리고, 그 뒤에 걸린 프레임까지 흘린다. act 는 끝날 때 그리므로 하나로 묶으면 프레임이 걸리기 전에 때가 지난다. */
const settle = async (): Promise<void> => { await pass(0); await pass(4 * FRAME); };
async function come(path: string, ok = true): Promise<void> {
  if (path === 'now') act(() => useNowStore.setState({ data: now }));
  else for (const send of held.get(path)?.splice(0) ?? []) send(ok);
  await settle();
}
/** 아래의 줄과 패널이 기다리는 중인가. */
const waiting = (): boolean[] => ['.today-dock', '.panels'].flatMap((at) => [...host.querySelectorAll(at)].map((el) => el.hasAttribute('data-waiting')));
async function show(): Promise<void> {
  await act(async () => { root.render(<MemoryRouter><TodayScreen /><Panels scene="today" place={{}} /></MemoryRouter>); });
  await settle();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ now: NOW });
  // vitest 2 의 가짜 시계는 프레임을 그대로 두어, 여기서 함께 흐르게 한다.
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => setTimeout(() => run(Date.now()), FRAME));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  localStorage.clear();
  held = new Map();
  vi.stubGlobal('fetch', vi.fn((url: string) => new Promise<Response>((answer) => {
    const path = url.split('?')[0];
    const send = (ok: boolean): void => answer(new Response(JSON.stringify({ success: ok, data: ok ? ANSWERS[path] : undefined }), { status: ok ? 200 : 500 }));
    if (path === '/api/usage/today') send(true); else held.set(path, [...held.get(path) ?? [], send]);
  })));
  useStandStore.setState(STAND_START);
  usePanelsStore.setState({ on: {}, delegated: false, unfolded: false, tight: false });
  useFrameStore.setState({ ...FRAME_START, day: { value: day, project: null, waiting: false, failed: false, again: () => undefined } });
  useNowStore.setState({ data: null, blank: null, stopped: null, away: {}, refresh: () => undefined });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  [[AGAIN, 'now', MINI, COMPUTER, WEEK, LIMITS]],
  [[LIMITS, WEEK, COMPUTER, AGAIN, 'now', MINI]],
  [['now', MINI, LIMITS, COMPUTER, AGAIN, WEEK]],
  [[WEEK, LIMITS, 'now', AGAIN, MINI, COMPUTER]],
  [[COMPUTER, WEEK, 'now', MINI, LIMITS, AGAIN]],
])('답이 %j 차례로 와도 마지막 답에서 한 번에 선다', async (order) => {
  await show();
  expect(waiting()).toEqual([true, true]);
  // 머리의 글은 기다리지 않는다.
  expect(host.querySelector('.today-lead h1')).not.toBeNull();
  for (const path of order.slice(0, -1)) {
    await come(path);
    expect([path, ...waiting()]).toEqual([path, true, true]);
  }
  await come(order.at(-1)!);
  expect(waiting()).toEqual([false, false]);
  expect(host.querySelectorAll('.today-strip, .today-cards')).toHaveLength(2);
});

it('마지막 답이 온 프레임에는 아직 숨어 있고, 크기가 정해진 다음 프레임에 선다', async () => {
  await show();
  for (const path of [AGAIN, 'now', MINI, WEEK, LIMITS]) await come(path);
  for (const send of held.get(COMPUTER)!.splice(0)) send(true);
  await pass(0);
  expect(useStandStore.getState().sized[WAITED.computer]).toBe(true);
  expect(waiting()).toEqual([true, true]);
  await pass(FRAME);
  expect(waiting()).toEqual([true, true]);
  await pass(FRAME);
  expect(waiting()).toEqual([false, false]);
});

describe('창이 숨어 프레임이 오지 않을 때', () => {
  let frames: FrameRequestCallback[];
  /** 창이 다시 보여 프레임이 하나 온다. */
  const frame = () => act(async () => { for (const run of frames.splice(0)) run(Date.now()); });
  beforeEach(async () => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    await show();
    for (const path of [AGAIN, 'now', MINI, WEEK, LIMITS, COMPUTER]) await come(path);
    expect(waiting()).toEqual([true, true]);
  });

  it('끝내 오지 않아도 5초가 지나면 선다', async () => {
    await pass(LONGEST_MS);
    expect(waiting()).toEqual([false, false]);
  });

  it('다시 보이면 5초를 기다리지 않고 바로 선다', async () => {
    await frame();
    await frame();
    expect(waiting()).toEqual([false, false]);
  });
});

it('읽지 못한 답도 온 것이다. 나머지가 오면 있는 것만 선다', async () => {
  await show();
  for (const path of [COMPUTER, AGAIN, WEEK, LIMITS]) await come(path, false);
  expect(waiting()).toEqual([true, true]);
  await come('now');
  await come(MINI, false);
  expect(waiting()).toEqual([false, false]);
  expect(host.querySelector('.today-strip')).toBeNull();
  expect(host.querySelector('.today-cards')).not.toBeNull();
});

it('답 하나가 오지 않으면 5초 뒤에 있는 것만 세운다. 그때까지는 읽는 중이라고 적는다', async () => {
  await show();
  for (const path of [AGAIN, 'now', MINI, WEEK, LIMITS]) await come(path);
  await pass(LONGEST_MS - 100);
  expect(waiting()).toEqual([true, true]);
  expect([...host.querySelectorAll('.today-wait, .panels-wait')].map((el) => el.textContent)).toEqual(['ui:panels.reading', 'ui:panels.reading']);
  await pass(200);
  expect(waiting()).toEqual([false, false]);
  expect(host.querySelector('.today-wait, .panels-wait')).toBeNull();
});

it('한 번 선 뒤에는 카드가 늘어도, 다른 장면에 갔다 와도 다시 기다리지 않는다', async () => {
  await show();
  for (const path of [COMPUTER, AGAIN, WEEK, LIMITS, 'now', MINI]) await come(path);
  act(() => useNowStore.setState({ data: { ...now, finished: { ...now.finished, rows: [done, { ...done, key: 'finished:y', sessionId: 'y' }] } } }));
  await settle();
  expect(waiting()).toEqual([false, false]);
  await act(async () => { root.render(<MemoryRouter><Panels scene="talk" place={{}} /></MemoryRouter>); });
  await show();
  expect(waiting()).toEqual([false, false]);
});

it('끈 패널의 답은 기다리지 않는다', async () => {
  expect(Object.values(WAITED)).toEqual([TODAY_PANELS.running, TODAY_PANELS.limit]);
  for (const id of Object.values(WAITED)) togglePanel('today', id);
  await show();
  await come(AGAIN);
  await come('now');
  await come(MINI);
  expect(waiting()).toEqual([false]);
});

it('좁은 창에서는 패널을 기다리지 않고, 사용량 상위의 줄은 자리만 비워 둔다. 쓴 것이 없으면 빈 줄도 없다', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('1099'), addEventListener: () => undefined, removeEventListener: () => undefined }));
  const put = (value: DayHours | null) => act(() => useFrameStore.setState((s) => ({ day: { ...s.day, value, waiting: value === null } })));
  put(null);
  await show();
  for (const path of [AGAIN, 'now', MINI]) await come(path);
  expect(waiting()).toEqual([false]);
  expect(host.querySelector('.today-dock')!.firstElementChild!.className).toBe('today-names');
  put(day);
  expect(host.querySelector('.today-dock')!.firstElementChild!.className).toBe('top-talks');
  put({ ...day, hours: [], talks: [] });
  expect(host.querySelector('.today-names, .top-talks')).toBeNull();
});
