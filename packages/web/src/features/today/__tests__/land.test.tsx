/** 그림이 먼저 선 뒤에 아래의 줄과 카드, 왼쪽 위의 글이 와도 산은 제자리인가. 값은 모두 지어냈고 문구는 열쇠로 온다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { DayHours, NowFinished, NowResponse, NowWaiting } from '@spyglass/types';
import { FRAME_START, useFrameStore } from '../../../components/frame/frame-store';
import { STAND_START, useStandStore } from '../../../components/panels/stand-store';
import { useThemeStore } from '../../../themes/theme-store';
import type { PictureOptions, ThemePictures } from '../../../themes/types';
import { useNowStore } from '../../now/now-store';
import { TodayScreen, WORDS_MS } from '../TodayScreen';

const NOW = Date.UTC(2026, 9, 5, 10);
const HOUR = 3_600_000;
const day: DayHours = {
  range: 'day', used: { from: NOW, asks: 5, tokens: { input: 1, cache_write: 2, cache_read: 3, output: 4 } }, from: NOW - 24 * HOUR, to: NOW,
  hours: [{ hour_ts: NOW - HOUR, a: 30, rest: 0 }], talks: ['a'], names: { a: '검색 화면 정리' }, projects: { a: '쇼핑몰' }, alias_no: { a: 3 }, project_alias_no: { a: 1 }, scale: null, typical: null, marks: [],
};
const done: NowFinished = { key: 'finished:x', sessionId: 'x', name: '끝난 것', project: '쇼핑몰', projectAliasNo: 1, at: NOW - 9 * 60_000, turnId: 't9', answer: null, files: 0 };
const nowWith = (rows: NowFinished[]): NowResponse => ({ asOf: NOW, waiting: [], finished: { rows, more: 0, workers: 0 }, running: [], settling: [] });
const asking: NowWaiting = {
  key: 'permission:y', sessionId: 'y', name: '배포 준비', project: '쇼핑몰', projectAliasNo: 1, at: NOW - 60_000, kind: 'permission', turnId: 't1', folder: null, ask: '배포해 줘', tool: 'Bash', text: 'npm run deploy',
  cause: null, tries: [], questions: [], count: 1,
};
const problem = { id: 'w/1', kind: 'said', name: '표는 합계부터', tool: null, explain: null, times: 6, talks: 5, days: 4, hits: Array(30).fill(0), door: null, goal: null, ahead: 0, top: 1, stopped: false, door_at: null };

const AGAIN = '/api/again';
const MINI = '/api/picture/talk-mini';
/** 줄, 카드, 사이의 높이. today.css 와 같다. */
const [STRIP, CARDS, GAP] = [56, 64, 8];

let root: Root;
let host: HTMLElement;
let held: Map<string, (data: unknown) => void>;
/** 그림이 선 뒤로 아래에 비운 높이. 처음 선 것부터 바뀔 때마다. */
let lands: number[];
/** 그림이 선 뒤로 위에 비운 높이. */
let tops: number[];

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(10); });
const come = async (path: string, data: unknown): Promise<void> => { held.get(path)?.(data); await settle(); };
const nowCome = async (rows: NowFinished[]): Promise<void> => { act(() => useNowStore.setState({ data: nowWith(rows), blank: null })); await settle(); };
const dayCome = async (): Promise<void> => { act(() => useFrameStore.setState((s) => ({ day: { ...s.day, value: day, waiting: false } }))); await settle(); };
/** 그림의 값만 오고 나머지는 오래 걸려, 그림이 더 기다리지 않고 선다. */
const dayAlone = async (): Promise<void> => { await dayCome(); await act(async () => { await vi.advanceTimersByTimeAsync(WORDS_MS); }); };
const note = ({ inset }: Partial<PictureOptions>): void => {
  if (!inset) return;
  if (inset.bottom !== lands.at(-1)) lands.push(inset.bottom);
  if (inset.top !== tops.at(-1)) tops.push(inset.top);
};
/** 그림을 거둔 것. */
const gone = vi.fn();
const moves = (): number => lands.length - 1;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => setTimeout(() => run(Date.now()), 1));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(762);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('today-lead')) return this.classList.contains('today-reading') ? 148 : this.querySelector('.today-who') ? 200 : 134;
    if (!this.classList.contains('today-dock')) return 0;
    const rows = [...this.children].map((el) => (el.classList.contains('today-strip') ? STRIP : CARDS));
    return rows.reduce((sum, h) => sum + h + GAP, rows.length ? -GAP : 0);
  });
  localStorage.clear();
  gone.mockClear();
  [held, lands, tops] = [new Map(), [], []];
  vi.stubGlobal('fetch', vi.fn((url: string) => new Promise<Response>((answer) => {
    const path = url.split('?')[0];
    const send = (data: unknown): void => answer(new Response(JSON.stringify({ success: true, data }), { status: 200 }));
    if (path === '/api/usage/today') send({ weight: 400, tokens: 9, typical_weight: 250, ratio: 1.6, days_of_history: 10, days: [], top_sessions: [] });
    else if (path === MINI) send({ talks: {} });
    else held.set(path, send);
  })));
  const pictures = { day: (_: HTMLElement, __: unknown, o: PictureOptions) => { note(o); return { update: () => undefined, set: note, hit: () => null, destroy: gone }; } } as unknown as ThemePictures;
  useThemeStore.setState({ chosen: 'landscape', shown: { name: 'landscape', pictures } });
  useStandStore.setState(STAND_START);
  useFrameStore.setState({ ...FRAME_START, day: { value: null, project: null, waiting: true, failed: false, again: () => undefined } });
  useNowStore.setState({ data: null, blank: undefined, stopped: null, away: {}, refresh: () => undefined });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => { root.render(<MemoryRouter><TodayScreen /></MemoryRouter>); });
  await settle();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useThemeStore.setState({ chosen: null, shown: null });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('그림이 선 뒤에 반복되는 문제와 카드가 와도 땅이 오르지 않는다', async () => {
  await come(AGAIN, { rows: [problem], away: [] });
  await dayAlone();
  expect(lands).toHaveLength(1);
  await nowCome([done]);
  expect(host.querySelectorAll('.today-strip:not([data-hold]), .today-cards:not([data-hold])')).toHaveLength(2);
  expect(moves()).toBe(0);
});

it('무엇이 올지 하나도 모르고 그림이 서도 땅은 제자리다', async () => {
  await dayAlone();
  await nowCome([done]);
  await come(AGAIN, { rows: [problem], away: [] });
  expect(moves()).toBe(0);
});

it('카드도 반복되는 문제도 없는 날이면 비운 자리를 그대로 두고, 줄이 서도 내려가지 않는다', async () => {
  await dayAlone();
  await come(AGAIN, { rows: [], away: [] });
  await nowCome([]);
  expect(host.querySelector('.today-dock')!.childElementCount).toBe(0);
  expect(moves()).toBe(0);
});

it('없다는 답이 그림보다 먼저 오면 자리를 비우지 않는다', async () => {
  await come(AGAIN, { rows: [], away: [] });
  await nowCome([]);
  await dayCome();
  const bare = lands[0]!;
  await nowCome([done]);
  expect(lands).toEqual([bare, bare + CARDS + 12]);
});

it('다 선 뒤에 카드가 사라지면 비워 둔 자리도 거둔다', async () => {
  await dayAlone();
  await come(AGAIN, { rows: [], away: [] });
  await nowCome([done]);
  const stood = lands[0]!;
  await nowCome([]);
  expect(lands.at(-1)).toBeLessThan(stood);
});

it('빈 날로 선 뒤에 카드가 오면 비워 둔 자리를 거둔다', async () => {
  await dayAlone();
  await come(AGAIN, { rows: [], away: [] });
  await nowCome([]);
  await nowCome([done]);
  expect(lands.at(-1)! - lands[0]!).toBe(-(STRIP + GAP));
});

it('물음이 그림의 값보다 조금 늦게 와도 산은 처음부터 그 글의 밑에 선다', async () => {
  await come(AGAIN, { rows: [], away: [] });
  await dayCome();
  expect(tops).toHaveLength(0);
  act(() => useNowStore.setState({ data: { ...nowWith([done]), waiting: [asking] }, blank: null }));
  await settle();
  expect(host.querySelector('.today-who')).not.toBeNull();
  const stood = [...tops];
  expect(stood.at(-1)).toBeGreaterThan(200);
  await act(async () => { await vi.advanceTimersByTimeAsync(WORDS_MS * 2); });
  expect(tops).toEqual(stood);
  expect(moves()).toBe(0);
});

it('한 번 선 그림은 값을 다시 읽어도 사라지지 않는다', async () => {
  await dayAlone();
  expect(lands).toHaveLength(1);
  act(() => useFrameStore.setState((s) => ({ day: { ...s.day, value: { ...day } } })));
  await settle();
  expect(gone).not.toHaveBeenCalled();
});

it('비워 둔 자리는 누를 수도 읽히지도 않는다', async () => {
  const holds = [...host.querySelectorAll('.today-dock > [data-hold]')];
  expect(holds).toHaveLength(2);
  expect(holds.every((el) => el.getAttribute('aria-hidden') === 'true' && !el.querySelector('button:not(:disabled)'))).toBe(true);
});

it('값이 먼저 오고 「지금」이 늦으면 왼쪽 위의 글은 보이지 않게 자리부터 잡는다. 글이 보여도 산은 제자리다', async () => {
  await dayAlone();
  expect(host.querySelector('.today-lead[data-hold] h1')).not.toBeNull();
  expect(host.querySelector('.today-reading')).not.toBeNull();
  const stood = [...tops];
  await nowCome([done]);
  expect(host.querySelector('.today-lead:not([data-hold]) h1')).not.toBeNull();
  expect(host.querySelector('.today-reading')).toBeNull();
  expect(tops).toEqual(stood);
});
