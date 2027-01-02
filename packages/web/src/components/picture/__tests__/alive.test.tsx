/**
 * alive.test.tsx — 그림을 움직이는 값과 빠르기. 값은 모두 지어냈다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DayHours } from '@spyglass/types';
import { useNowStore } from '../../../features/now/now-store';
import type { QuotaInput } from '../../../features/topbar/quota-view';
import { useThemeStore } from '../../../themes/theme-store';
import type { PictureOptions, ThemePictures, ThemeValues } from '../../../themes/types';
import { aliveText, doneOf, madeOf, paceText } from '../alive';
import { paceOf, type Mood } from '../pace';
import { Picture } from '../Picture';
import { choiceOf, itemAt, itemsOf } from '../items';
import { themeValues, type Say } from '../values';
import { momentName } from '../words';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOON = Date.UTC(2027, 0, 1, 12); // 시험은 UTC 로 돈다
const NOW = NOON + 30 * MIN;
const t = ((key: string, vars?: Record<string, unknown>) => [key, ...Object.values(vars ?? {})].filter((x) => x !== undefined).join(' ')) as Say['t'];
const fails = (start: number, count: number): number[] => Array.from({ length: count }, (_, i) => start + i * MIN);
const day: DayHours = {
  range: 'day', from: NOW - 24 * HOUR, to: NOW, used: { from: NOW - 24 * HOUR, asks: 4, tokens: { input: 0, cache_write: 0, cache_read: 0, output: 60 } }, hours: [{ hour_ts: NOON - HOUR, a: 30, rest: 10 }, { hour_ts: NOON, a: 20, rest: 0 }],
  talks: ['a'], names: { a: '쇼핑몰 만들기' }, projects: { a: 'shop' }, alias_no: { a: 3 }, project_alias_no: { a: 1 },
  scale: { max: 80, ticks: [25, 50] }, typical: null, marks: [{ kind: 'running', at: NOON, talkId: 'a', text: '파일을 고치는 중' }],
  alive: {
    live: [{ talkId: 'a', rate: .5, times: 1.5 }],
    done: [NOON - 50 * MIN, NOON - 10 * MIN, NOON + MIN].map((at) => ({ talkId: 'a', at, turnId: null, files: 0 })),
    stuck: [{ talkId: 'a', tool: 'Glob', fails: fails(NOON - 30 * MIN, 3), solved_at: NOON - 20 * MIN }, { talkId: 'a', tool: 'Bash', fails: fails(NOON + 10 * MIN, 5), solved_at: null }],
  },
};
const quota = (five: number, week: number, observedAt = NOW - MIN) => ({ five: { pct: five }, week: { pct: week }, observedAt }) as Partial<QuotaInput> as QuotaInput;
const say: Say = { now: NOON, alias: { input: (x: string) => x, session: (_: unknown, x: string) => x } as Say['alias'], noName: '', word: { hour: '', day: '', turn: '', turns: '' }, quota: null, cut: false, rewind: null, t };
type Today = ThemeValues['day'] & { view: 'day' };
const values = (more: Partial<Say> = {}): Today => themeValues('day', day, { ...say, ...more }) as Today;

describe('테마에 주는 값', () => {
  it('막힌 때의 날씨와 글을 준다', () => {
    const [cleared, open] = values().sky!;
    expect(cleared).toMatchObject({ from: NOON - 30 * MIN, to: NOON - 20 * MIN, kind: 'fog', level: .25, open: false, solved: true, tool: 'ui:again.tool.glob' });
    expect(cleared.text).toBe('ui:living.stuck 11:30\u00a0AM 3 · ui:living.cleared 11:40\u00a0AM');
    expect(open).toMatchObject({ kind: 'rain', level: .7, open: true, text: 'ui:living.stuck 12:10\u00a0PM 5' });
  });
  it('끝난 부탁은 끝난 시각의 칸에 센다', () => {
    const { hours } = values();
    expect(hours.map((h) => doneOf(h, 'a'))).toEqual([2, 1]);
    expect(doneOf(hours[0], 'b')).toBe(0);
  });
  it('파일을 남긴 부탁은 끝난 부탁 가운데서 센다', () => {
    const done = day.alive!.done.map((d, i) => ({ ...d, files: i === 1 ? 3 : 0 }));
    const { hours } = themeValues('day', { ...day, alive: { ...day.alive!, done } }, say) as Today;
    expect(hours.map((h) => [doneOf(h, 'a'), madeOf(h, 'a')])).toEqual([[2, 1], [1, 0]]);
  });
  it('파일을 남긴 표시를 누르면 그 시각에 마지막으로 남긴 요청이고, 그 밖의 자리는 시각만이다', () => {
    const done = [{ at: NOON - 50 * MIN, turnId: 't1', files: 1 }, { at: NOON - 20 * MIN, turnId: 't2', files: 2 }, { at: NOON - 10 * MIN, turnId: 't3', files: 0 }, { at: NOON + MIN, turnId: null, files: 1 }];
    const shown = themeValues('day', { ...day, alive: { ...day.alive!, done: done.map((d) => ({ talkId: 'a', ...d })) } }, say) as Today;
    const items = itemsOf('day', shown, { now: NOW, allName: (x) => x, clearName: '', shareOf: () => 0, nameOf: () => undefined });
    const press = (at: number, made?: number) => itemAt(items, shown, choiceOf({ kind: 'talk', id: 'a', x: 0, y: 0, at, made }))?.turnId;
    expect([press(NOON - HOUR, 2), press(NOON - HOUR), press(NOON, 1)]).toEqual(['t2', undefined, undefined]);
  });
  it('이어 막힌 표시와 날씨는 처음 막힌 요청을 함께 준다', () => {
    const stuck = day.alive!.stuck.map((run, i) => ({ ...run, turnId: `t${i}` }));
    const marks = [{ kind: 'stuck', at: NOON, talkId: 'a', text: null, turnId: 't9' }] satisfies DayHours['marks'];
    const shown = themeValues('day', { ...day, marks, alive: { ...day.alive!, stuck } }, say) as Today;
    const items = itemsOf('day', shown, { now: NOW, allName: (x) => x, clearName: '', shareOf: () => 0, nameOf: () => undefined });
    expect(items.filter((x) => x.kind === 'sky' || x.kind === 'mark').map((x) => [x.kind, x.turnId])).toEqual([['sky', 't0'], ['mark', 't9'], ['sky', 't1']]);
  });
  it('표시의 이름은 많이 쓴 다섯에 들지 않는 대화도 그 대화의 이름이다. 안 왔을 때만 시각이다', () => {
    const marks = (['a', 'z', 'old'] as const).map((talkId, i) => ({ kind: 'stuck' as const, at: NOON + i, talkId, text: null }));
    const shown = themeValues('day', { ...day, marks, alive: undefined }, say) as Today;
    const names: Record<string, string> = { a: '쇼핑몰 만들기', z: '가입 안내' };
    const items = itemsOf('day', shown, { now: NOW, allName: (x) => x, clearName: '', shareOf: () => 0, nameOf: (id) => names[id] });
    expect(items.filter((x) => x.kind === 'mark').map((x) => x.name)).toEqual(['쇼핑몰 만들기', '가입 안내', momentName(NOON + 2)]);
  });
  it('방금 일어난 것만 따로 준다. 되감으면 없다', () => {
    const clear = { kind: 'clear', tool: null, explain: null, problem: 'stuck', name: 'no such file' } as const;
    const data: DayHours = {
      ...day, to: NOON + 90_000, marks: [{ ...clear, id: 'k1', at: NOON }, { ...clear, id: 'k2', at: NOON - 24 * HOUR }],
      alive: { ...day.alive!, done: [{ talkId: 'a', at: NOON + MIN, turnId: null, files: 2 }, { talkId: 'b', at: NOON + MIN, turnId: null, files: 0 }, { talkId: 'c', at: NOON - 10 * MIN, turnId: null, files: 1 }] },
    };
    const just = (more: Partial<Say>) => (themeValues('day', data, { ...say, ...more }) as Today).just;
    expect(just({})).toEqual([{ id: 'a', at: NOON }, { id: 'k1', at: NOON }]);
    expect(just({ now: NOON + 5 * MIN })).toEqual([]);
    expect(just({ rewind: { until: NOON + 90_000, used: 0 } })).toEqual([]);
  });
  it('「재발 없음」이 된 날은 문제의 이름으로 주고, 내가 한 말이면 가린다', () => {
    const clear = { kind: 'clear', at: NOON, tool: null, explain: null } as const;
    const marks = [{ ...clear, id: 'k1', problem: 'said', name: '날짜는 숫자로' }, { ...clear, id: 'k2', problem: 'stuck', name: 'no such file', tool: 'Glob' }] as const;
    const alias = { ...say.alias, input: () => '가림' } as Say['alias'];
    expect(themeValues('day', { ...day, marks: [...marks] }, { ...say, alias })!.marks).toEqual([{ kind: 'clear', id: 'k1', at: NOON, name: '가림' }, { kind: 'clear', id: 'k2', at: NOON, name: 'ui:again.tool.glob' }]);
  });
  it('한도는 더 찬 쪽으로 보고, 낡았으면 모르는 것이다', () => {
    expect(values({ quota: quota(20, 92.5) }).low).toBeCloseTo(.5);
    expect(values({ quota: quota(20, 92.5, NOW - 16 * MIN) }).low).toBeNull();
    expect(values().low).toBeNull();
  });
  it('기록이 끊겼거나 옛 서버면 움직이는 값이 없다', () => {
    expect(values({ cut: true })).not.toHaveProperty('sky');
    expect(values({ cut: true }).hours[0]).not.toHaveProperty('done');
    expect(themeValues('day', { ...day, alive: undefined }, say)).not.toHaveProperty('live');
  });
  it('목록의 작은 그림은 색이 있는 대화면 그 색의 이름을 함께 준다', () => {
    const mini = { scale: null, cells: [{ at: NOON, calls: 1, weight: 11 }], tools: { Edit: 1 }, edits: 1, failed: 0 };
    const hour = (until?: number) => (themeValues('talkMini', { id: 'a', mini, most: 11, until }, say) as ThemeValues['talkMini']).hour;
    expect(hour(new Date(2027, 0, 2, 1, 30).getTime())).toBe(1.5);
    const tint = (at?: number) => (themeValues('talkMini', { id: 'a', mini, most: 11, at }, say) as ThemeValues['talkMini']).tint;
    expect([tint(0), tint(4)]).toEqual(['t1', 't5']);
    expect([tint(5), tint(-1), tint()]).toEqual([undefined, undefined, undefined]);
  });
});

describe('글', () => {
  it.each([[null, null], [.5, 'ui:living.pace-less'], [1, 'ui:living.pace-same'], [2.04, 'ui:living.pace-more 2.0']])('평소의 %s배면 %s', (times, want) => expect(paceText(t, times)).toBe(want));
  it('읽어 주는 글에는 안 풀린 막힘과 가까운 한도만 든다', () => {
    expect(aliveText(t, values().sky!, quota(20, 85), NOW)).toBe('ui:living.stuck 12:10\u00a0PM 5, ui:again.tool.bash. ui:living.limit-week 85');
    expect(aliveText(t, [], quota(20, 84), NOW)).toBe('');
  });
});

describe('빠르기', () => {
  const front: Mood = { seen: true, front: true, calm: false, battery: false, lowPower: false };
  it.each([
    [{}, 'full'], [{ front: false }, 'slow'], [{ battery: true }, 'slow'], [{ seen: false }, 'still'], [{ calm: true }, 'still'], [{ lowPower: true }, 'still'], [{ front: false, seen: false }, 'still'],
  ] as const)('%o 면 %s', (mood, pace) => expect(paceOf({ ...front, ...mood })).toBe(pace));

  let root: Root;
  let host: HTMLElement;
  const got = { set: [] as Partial<PictureOptions>[], first: null as PictureOptions | null, updates: 0 };
  let hidden = false;
  let focused = true;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.assign(got, { set: [], first: null, updates: 0 });
    [hidden, focused] = [false, true];
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(440);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
    const pictures = { day: (_el: HTMLElement, _v: unknown, options: PictureOptions) => {
      got.first = options;
      return { update: () => { got.updates += 1; }, set: (o: Partial<PictureOptions>) => { got.set.push(o); }, hit: () => null, destroy: () => undefined };
    } } as Partial<ThemePictures> as ThemePictures;
    useThemeStore.setState({ chosen: 'spy', shown: { name: 'spy', pictures } });
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    useThemeStore.setState({ chosen: null, shown: null });
    useNowStore.setState({ blank: undefined });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const show = () => act(async () => { root.render(<Picture kind="day" data={day} label="한 문장" />); });

  it('창의 형편이 바뀔 때만 그림에 알린다', async () => {
    await show();
    expect(got.first).toMatchObject({ pace: 'full', motion: true });
    act(() => { focused = false; window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('blur')); });
    act(() => { hidden = true; document.dispatchEvent(new Event('visibilitychange')); });
    act(() => { [hidden, focused] = [false, true]; document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
    expect(got.set).toEqual([{ pace: 'slow', motion: true }, { pace: 'still', motion: false }, { pace: 'full', motion: true }]);
  });
  it('막힌 것을 이어 읽어 주고, 기록이 끊기면 그치고 그림에도 알린다', async () => {
    await show();
    const spoken = () => host.querySelector('.picture')!.getAttribute('aria-label');
    expect(spoken()).toContain('한 문장. ui:living.stuck');
    await act(async () => useNowStore.setState({ blank: 'cut' }));
    expect(spoken()).toBe('한 문장');
    expect(got.updates).toBe(1);
  });
});
