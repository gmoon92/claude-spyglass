/** frame.test.tsx — 뼈대가 화면에 주는 값. 번역과 값은 지어냈다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { DayHours, DayPicture } from '@spyglass/types';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';
import { panels } from '../../panels/list';
import { usePanelsStore } from '../../panels/panels-store';
import { chooseProject, chooseRange, FRAME_START, pickOne, showRange, toggleNav, useFrameStore } from '../frame-store';
import { REWIND_START, useRewindStore } from '../rewind';
import { fewOf, sharesOf } from '../shares';
import { TopTalks } from '../TopTalks';
import { useDay, useTopToday } from '../use-day';
import { WINDOW } from '../../picture/stretch';
import { PLACE, useFrame, type Frame } from '../use-frame';

let width = 1400;
let calls: Array<{ path: string; signal: AbortSignal; answer: (data: unknown, more?: object) => Promise<void> }>;
let root: Root;
let host: HTMLElement;
let frame: Frame;
const kept = panels.slice();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  width = 1400;
  calls = [];
  panels.splice(0, panels.length, { id: 'run', titleKey: '', whatKey: '', scenes: ['today'], first: true, render: () => null });
  vi.stubGlobal('matchMedia', (query: string) => ({ get matches() { return width <= Number(/(\d+)px/.exec(query)![1]); }, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal('fetch', vi.fn((path: string, { signal }: { signal: AbortSignal }) => new Promise((done, fail) => {
    signal.addEventListener('abort', () => fail(new DOMException('끊김', 'AbortError')));
    calls.push({ path, signal, answer: (data, more) => act(async () => { done({ ok: true, status: 200, json: async () => ({ success: true, data, ...more }) }); }) });
  })));
  useFrameStore.setState(FRAME_START);
  useRewindStore.setState(REWIND_START);
  usePanelsStore.setState({ on: {}, delegated: false, unfolded: false, tight: false });
  useSSEStore.setState(initialSSEState);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  panels.splice(0, panels.length, ...kept);
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const render = (node: ReactElement) => act(async () => { root.render(node); });

function Today({ on = true, opened = false, place }: { on?: boolean; opened?: boolean; place?: string }): null {
  useDay(on, place);
  frame = useFrame('today', !opened);
  return null;
}

it('덮인 너비는 메뉴, 창 머리, 켠 패널을 따른다', async () => {
  await render(<Today />);
  expect(frame.inset).toEqual({ top: 52, left: 216, right: 304, bottom: 12 });
  await act(async () => usePanelsStore.setState({ on: { today: [] } }));
  expect(frame.inset.right).toBe(12);
  width = 900; // 메뉴는 좁아지고 패널은 본문 위에 뜬다
  await render(<Today key="좁음" />);
  expect(frame.inset).toEqual({ top: 52, left: 100, right: 12, bottom: 12 });
});

it('상세가 열리면 그림을 깔지 않는다', async () => {
  await render(<Today opened />);
  expect(frame.inset).toEqual({ top: 0, left: 0, right: 0, bottom: 0 });
});

it('덮인 너비는 처음 그릴 때부터 맞다', async () => {
  const seen: unknown[] = [];
  const Look = (): null => { seen.push(useFrame('today', true).inset); return null; };
  await render(<Look />);
  expect(seen[0]).toEqual({ top: 52, left: 216, right: 304, bottom: 12 });
});

it('자리의 값은 base.css 와 같다', () => {
  const css = readFileSync(`${process.cwd()}/src/themes/base.css`, 'utf8');
  const px = (name: string): number => Number(new RegExp(`--${name}: (\\d+)px`).exec(css)![1]);
  expect(PLACE).toEqual({ bar: px('bar-h'), nav: px('nav-w'), navSlim: px('nav-slim'), panel: px('panel-w'), gap: px('space-3'), edge: px('space-4') });
  const num = (name: string): number => Number(new RegExp(`--${name}: ([\\d.]+)`).exec(css)![1]);
  expect(WINDOW).toEqual({ settle: num('settle') * 1_000, stretch: num('stretch') });
});

it('하루의 값은 고른 기간과 프로젝트로 읽고, 기다리는 동안 앞의 값을 둔다', async () => {
  await render(<Today />);
  expect(calls.map((c) => c.path)).toEqual(['/api/picture/day?range=day']);
  expect(frame.day).toMatchObject({ value: null, waiting: true });
  await calls[0].answer({ range: 'day' });
  expect(frame.day).toMatchObject({ value: { range: 'day' }, waiting: false });
  await act(async () => { pickOne({ kind: 'talk', id: 'a' }); });
  await act(async () => { chooseRange('week'); });
  expect(calls[1].path).toBe('/api/picture/day?range=week');
  expect(frame).toMatchObject({ range: 'week', pick: null, day: { value: { range: 'day' }, waiting: true } });
  await act(async () => { chooseProject('가 & 나'); });
  expect(calls[1].signal.aborted).toBe(true);
  expect(new URL(calls[2].path, 'http://x').searchParams.get('project')).toBe('가 & 나');
});

it('「오늘」 안의 색은 뼈대가 읽는 하루의 값을 함께 쓴다. 다른 기간을 고르면 하루의 것을 따로 읽는다', async () => {
  let top: readonly string[] | undefined;
  const Colors = (): null => { top = useTopToday(true); return null; };
  await render(<><Colors /><Today /></>);
  expect(calls.map((c) => c.path)).toEqual(['/api/picture/day?range=day']);
  await calls[0].answer({ range: 'day', talks: ['a', 'b'] });
  expect([top, calls.length]).toEqual([['a', 'b'], 1]);
  await act(async () => chooseRange('week'));
  await calls.find((c) => c.path.endsWith('range=week'))!.answer({ range: 'week', talks: ['c'] });
  expect(top).toEqual(['a', 'b']);
  expect(calls.slice(1).map((c) => c.path).sort()).toEqual(['/api/picture/day?range=day', '/api/picture/day?range=week']);
  // 하루로 돌아오는 사이에도 색이 빠지지 않는다.
  await act(async () => chooseRange('day'));
  expect(top).toEqual(['a', 'b']);
});

it('그림을 눌러 자리를 열면 하루의 값을 바로 다시 읽고, 그동안 앞의 값을 둔다', async () => {
  await render(<Today place="/" />);
  await calls[0].answer({ range: 'day' });
  await render(<Today place="/" />);
  expect(calls).toHaveLength(1);
  await render(<Today place="/today/1-2" />);
  expect(calls.map((c) => c.path)).toEqual(['/api/picture/day?range=day', '/api/picture/day?range=day']);
  expect(useFrameStore.getState().day).toMatchObject({ value: { range: 'day' }, waiting: false });
});

/** 창을 닫았다 연 것처럼 처음부터 다시 읽는다. */
const reopened = async () => { vi.resetModules(); return (await import('../frame-store')).useFrameStore.getState(); };

it('고른 기간과 프로젝트, 접은 메뉴는 창을 다시 열어도 그대로다. 앱이 스스로 고른 기간은 남지 않는다', async () => {
  expect(await reopened()).toMatchObject({ range: 'day', project: null, navHidden: false });
  chooseRange('week');
  chooseProject('가나다');
  toggleNav();
  showRange('month');
  expect(useFrameStore.getState().range).toBe('month');
  expect(await reopened()).toMatchObject({ range: 'week', project: '가나다', navHidden: true, pick: null });
  chooseProject(null);
  toggleNav();
  expect(await reopened()).toMatchObject({ range: 'week', project: null, navHidden: false });
});

it('남긴 것이 깨졌으면 처음 모습으로 연다', async () => {
  for (const broken of ['{', 'null', '{"range":"year","project":3,"navHidden":"x"}']) {
    localStorage.setItem('spyglass:frame', broken);
    expect(await reopened()).toMatchObject({ range: 'day', project: null, navHidden: false });
  }
});

it('「오늘」이 아니면 읽지 않고, 처음 세는 중이면 기다렸다 다시 읽는다', async () => {
  await render(<Today on={false} />);
  expect(calls).toHaveLength(0);
  vi.useFakeTimers();
  await render(<Today />);
  await calls[0].answer(undefined, { status: 'computing', retry_after_ms: 100 });
  expect(frame.day).toMatchObject({ waiting: true, failed: false });
  await act(async () => { await vi.advanceTimersByTimeAsync(150); });
  expect(calls).toHaveLength(2);
});

it('아직 세는 중인 답이면 바로 그리고, 새 기록이 없어도 스스로 다시 읽는다', async () => {
  vi.useFakeTimers();
  await render(<Today />);
  await calls[0].answer({ range: 'day', to: 1 }, { status: 'stale', retry_after_ms: 100 });
  expect(frame.day).toMatchObject({ value: { to: 1 }, waiting: false });
  await act(async () => { await vi.advanceTimersByTimeAsync(150); });
  expect(calls).toHaveLength(2);
  await calls[1].answer({ range: 'day', to: 2 });
  expect(frame.day).toMatchObject({ value: { to: 2 }, waiting: false });
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(calls).toHaveLength(2);
});

/** 시각 하나에 모두 담은 하루. */
const dayOf = (used: Record<string, number>, rest: number, range = 'day'): DayPicture => {
  const talks = Object.keys(used);
  const cell = { ...used, rest };
  return {
    range, talks, names: Object.fromEntries(talks.map((id) => [id, `${id} 이야기`])), projects: {}, alias_no: {}, project_alias_no: {}, marks: [], scale: null, typical: null,
    ...(range === 'day' ? { hours: [{ hour_ts: 1, ...cell }] } : { days: [{ day_start: 1, weight: 0, ...cell }] }),
  } as unknown as DayPicture;
};
const list = (day: DayPicture) => sharesOf(day).map((s) => `${s.id ?? '그 밖'} ${s.percent}`);

it.each([
  ['하루', dayOf({ b: 9, a: 11 }, 80), ['a 11', 'b 9', '그 밖 80']],
  ['한 주', dayOf({ a: 1, b: 1 }, 1, 'week'), ['a 34', 'b 33', '그 밖 33']],
  ['반올림하면 100 을 넘는다', dayOf({ a: 205, b: 205, c: 205, d: 195, e: 190 }, 0), ['a 21', 'b 21', 'c 20', 'd 19', 'e 19']],
  ['그 밖이 아주 적다', dayOf({ a: 205, b: 205, c: 205, d: 195, e: 189 }, 1), ['a 21', 'b 21', 'c 20', 'd 19', 'e 19', '그 밖 0']],
  ['깎인 것이 「그 밖」에 몰리지 않는다', dayOf({ a: 2645, b: 2543, c: 1541, d: 1439, e: 1037 }, 795), ['a 27', 'b 26', 'c 15', 'd 14', 'e 10', '그 밖 8']],
  ['그 밖이 없는데 남는다', dayOf({ a: 1, b: 1, c: 1 }, 0), ['a 34', 'b 33', 'c 33']],
  ['쓴 것이 없다', dayOf({ a: 0 }, 0), []],
])('몫을 더하면 늘 100 이다: %s', (_, day, wanted) => {
  expect(list(day)).toEqual(wanted);
  if (wanted.length) expect(sharesOf(day).reduce((a, s) => a + s.percent, 0)).toBe(100);
});

it('한 줄로 설 때는 셋과 나머지를 더한 것만이다. 하나만 접히면 그대로 둔다', () => {
  const few = (day: DayPicture) => fewOf(sharesOf(day)).map((s) => `${s.id ?? '그 밖'} ${s.percent}`);
  expect(few(dayOf({ a: 30, b: 25, c: 15, d: 10, e: 5 }, 15))).toEqual(['a 30', 'b 25', 'c 15', '그 밖 30']);
  expect(few(dayOf({ a: 40, b: 30, c: 20 }, 10))).toEqual(['a 40', 'b 30', 'c 20', '그 밖 10']);
});

it('한 줄에서 이름이 여섯 글자도 못 보이면 하나씩 줄이고 나머지는 그 밖에 든다. 대화를 고른 동안에는 줄이지 않는다', async () => {
  const style = document.head.appendChild(Object.assign(document.createElement('style'), { textContent: 'span { font-size: 10px }' }));
  let room = 240;
  const wide = vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(200);
  const seen = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => room / host.querySelectorAll('.top-talk').length);
  const shown = (): string[] => [...host.querySelectorAll('.top-talk')].map((b) => b.textContent!);
  const put = (day: DayPicture) => act(async () => useFrameStore.setState({ day: { ...FRAME_START.day, value: day, waiting: false } }));
  await put(dayOf({ a: 40, b: 30, c: 20 }, 10));
  await render(<MemoryRouter><TopTalks few /></MemoryRouter>);
  expect(shown()).toEqual([expect.stringContaining('40%'), expect.stringContaining('30%'), 'ui:frame.rest30%']);
  act(() => host.querySelectorAll('button')[0].click());
  room = 90;
  await put(dayOf({ a: 40, b: 30, d: 20 }, 10));
  expect(shown()).toHaveLength(3);
  act(() => pickOne(null));
  expect(shown()).toEqual([expect.stringContaining('40%'), 'ui:frame.rest60%']);
  room = 400;
  await put(dayOf({ a: 40, b: 30, c: 20 }, 10));
  expect(shown()).toHaveLength(4);
  for (const x of [wide, seen]) x.mockRestore();
  style.remove();
});

it('메뉴의 대화에 올리면 그것을 밝히고 떠나면 돌아온다. 누르면 남고 다시 누르면 풀린다', async () => {
  let here = '';
  const Menu = (): null => { frame = useFrame('today', true); const l = useLocation(); here = l.pathname + l.search; return null; };
  useFrameStore.setState({ day: { ...FRAME_START.day, value: dayOf({ a: 30, b: 20 }, 50), waiting: false } });
  await render(<MemoryRouter><Menu /><TopTalks /></MemoryRouter>);
  const [a, b, rest] = host.querySelectorAll('button');
  const point = (el: Element, type: string): void => act(() => { el.dispatchEvent(new MouseEvent(type, { bubbles: true })); });
  expect(a.textContent).toBe('a 이야기30%');
  point(a, 'pointerover');
  expect(frame.pick).toEqual({ kind: 'talk', id: 'a' });
  point(a, 'pointerout');
  expect(frame.pick).toBeNull();
  act(() => b.click());
  expect([a, b].map((x) => x.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  expect([...host.querySelectorAll('.top-open')].map((x) => x.previousElementSibling)).toEqual([b]);
  point(rest, 'pointerover');
  expect(frame.pick).toEqual({ kind: 'talk', id: 'rest' });
  point(rest, 'pointerout');
  expect(frame.pick).toEqual({ kind: 'talk', id: 'b' });
  act(() => b.click());
  expect(frame.pick).toBeNull();
  expect(host.querySelector('.top-open')).toBeNull();
  act(() => rest.click());
  expect(here).toBe('/today?rest=1');
  act(() => b.click());
  act(() => host.querySelector<HTMLButtonElement>('.top-open')!.click());
  await calls.at(-1)!.answer({ by: 'ask', rows: [] });
  expect(here).toBe('/sessions/b');
});

it('「대화 열기」는 그 기간에 가장 많이 쓴 요청을 연다', async () => {
  let here = '';
  const Here = (): null => { here = useLocation().pathname; return null; };
  useFrameStore.setState({ day: { ...FRAME_START.day, value: dayOf({ a: 30, b: 20 }, 50), waiting: false } });
  await render(<MemoryRouter><Here /><TopTalks /></MemoryRouter>);
  act(() => host.querySelectorAll('button')[1].click());
  act(() => host.querySelector<HTMLButtonElement>('.top-open')!.click());
  expect(calls.map((c) => new URL(c.path, 'http://x').searchParams.get('talk'))).toEqual(['b']);
  expect(here).toBe('/');
  await calls[0].answer({ by: 'ask', rows: [{ turnId: 't-big' }, { turnId: 't-small' }] });
  expect(here).toBe('/sessions/b/all/t-big');
});

it('대화를 고른 채 이전 시각으로 끄는 동안에는 아무것도 읽지 않는다. 기다리는 사이에 다른 대화를 고르면 열지 않는다', async () => {
  let here = '';
  const Here = (): null => { here = useLocation().pathname; return null; };
  const value = dayOf({ a: 30, b: 20 }, 50);
  useFrameStore.setState({ day: { ...FRAME_START.day, value, waiting: false } });
  await render(<MemoryRouter><Here /><TopTalks /></MemoryRouter>);
  const [a, b] = host.querySelectorAll('button');
  act(() => b.click());
  for (let step = 1; step <= 5; step++) await act(async () => useRewindStore.setState({ until: step * 600_000, shown: value as DayHours }));
  expect(calls).toEqual([]);
  act(() => host.querySelector<HTMLButtonElement>('.top-open')!.click());
  expect(calls.map((c) => new URL(c.path, 'http://x').searchParams.get('to'))).toEqual(['3000000']);
  act(() => a.click());
  expect(calls[0].signal.aborted).toBe(true);
  await act(async () => undefined);
  expect(here).toBe('/');
});

it.each([['day', 2], ['week', 0]] as const)('색 점은 그림이 대화로 색을 가르는 하루에만 있다: %s', async (range, dots) => {
  useFrameStore.setState({ day: { ...FRAME_START.day, value: dayOf({ a: 30 }, 50, range), waiting: false } });
  await render(<MemoryRouter><TopTalks /></MemoryRouter>);
  expect([host.querySelectorAll('.top-talk').length, host.querySelectorAll('.top-talk i').length]).toEqual([2, dots]);
});

it('앞 글이 같은 대화에만 시작한 때가 붙고, 한 줄로 설 때도 같다. 옛 서버의 답이면 프로젝트로 가른다', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2027, 0, 1, 12) });
  (globalThis as unknown as { __setTestT: (t: (key: string, vars?: Record<string, unknown>) => string) => void }).__setTestT((key, vars) => (vars?.when ? `Started ${String(vars.when)}` : key));
  const same = '회의록을 읽고 할 일을 표로 정리해 주세요. 끝나면 알려 주세요';
  const value = {
    ...dayOf({ a: 30, b: 25, c: 20 }, 25), names: { a: same, b: same, c: '가을 소식지' }, projects: { a: '가나', b: '다라', c: '가나' }, project_alias_no: {},
    started: { a: Date.UTC(2027, 0, 1, 9, 20), b: Date.UTC(2027, 0, 1, 10, 5), c: Date.UTC(2027, 0, 1, 9, 20) },
  } as DayPicture;
  const show = async (few: boolean): Promise<(string | undefined)[]> => {
    await render(<MemoryRouter><TopTalks few={few} /></MemoryRouter>);
    return [...host.querySelectorAll('.top-talk')].map((b) => b.querySelector('small')?.textContent?.replace(/\s/g, ' '));
  };
  useFrameStore.setState({ day: { ...FRAME_START.day, value, waiting: false } });
  const wide = await show(false);
  expect(wide).toEqual(['Started 9:20 AM', 'Started 10:05 AM', undefined, undefined]);
  expect(await show(true)).toEqual(wide);
  expect(host.querySelector('.top-talk')!.getAttribute('data-tip')).toBe(`${same} · ${host.querySelector('small')!.textContent}`);
  act(() => useFrameStore.setState({ day: { ...FRAME_START.day, value: { ...value, started: undefined }, waiting: false } }));
  expect([...host.querySelectorAll('small')].map((x) => x.textContent)).toEqual(['가나', '다라']);
});

it('올려 둔 채로 메뉴가 사라져도 그림이 밝은 채로 남지 않는다', async () => {
  useFrameStore.setState({ day: { ...FRAME_START.day, value: dayOf({ a: 30 }, 50), waiting: false } });
  await render(<MemoryRouter><TopTalks /></MemoryRouter>);
  act(() => { host.querySelector('button')!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })); });
  expect(useFrameStore.getState().over).not.toBeNull();
  await render(<i />);
  expect(useFrameStore.getState().over).toBeNull();
});
