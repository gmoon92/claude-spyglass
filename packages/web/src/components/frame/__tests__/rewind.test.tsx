/** 하루 되감기 — 그 시각까지로 자르고, 끄는 동안 묻지 않고, 지금으로 돌아온다. 값은 모두 지어냈다. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AgainRow, DayHours, DayRewindAnswer } from '@spyglass/types';
import { useThemeStore } from '../../../themes/theme-store';
import type { PictureHandle, ThemePictures, ThemeValues } from '../../../themes/types';
import { Picture } from '../../picture/Picture';
import { Dock } from '../../../features/today/Dock';
import { useNowStore } from '../../../features/now/now-store';
import { FRAME_START, useFrameStore } from '../frame-store';
import { askUntil, backToNow, cutDay, dropRewind, playDay, REWIND_START, stepRewind, sumUntil, useFresh, useRewind, useRewindStore, useShownDay } from '../rewind';
import { sharesOf, sharesThen, type Share } from '../shares';

const MIN = 60_000;
const HOUR = 60 * MIN;
const MIDNIGHT = Date.UTC(2027, 0, 1); // 시험은 UTC 로 돈다
const NOW = MIDNIGHT + 15 * HOUR + 32 * MIN;
const at = (h: number, m = 0) => MIDNIGHT + h * HOUR + m * MIN;
const day: DayHours = {
  range: 'day', from: at(-8), to: NOW, used: { from: MIDNIGHT, asks: 2, tokens: { input: 0, cache_write: 0, cache_read: 0, output: 0 } },
  hours: [{ hour_ts: at(-2), a: 50, rest: 0 }, { hour_ts: at(9), a: 30, rest: 10 }, { hour_ts: at(14), a: 60, b: 5, rest: 0 }] as DayHours['hours'],
  talks: ['a', 'b'], names: { a: '쇼핑몰 만들기', b: '가입 안내' }, projects: {}, alias_no: {}, project_alias_no: {}, scale: { max: 65, ticks: [20, 40] }, typical: null,
  marks: [{ kind: 'stuck', at: at(9, 20), talkId: 'a', text: null }, { kind: 'running', at: at(9), talkId: 'a', text: null }, { kind: 'waiting', at: at(15), talkId: 'b', text: null }],
  alive: {
    live: [{ talkId: 'a', rate: .5, times: 1.5 }], done: [at(9, 30), at(14, 50)].map((done) => ({ talkId: 'a', at: done, turnId: null, files: 0 })),
    stuck: [{ talkId: 'a', tool: 'Bash', fails: [at(9, 10), at(9, 12), at(9, 14), at(9, 40)], solved_at: at(9, 50) }],
  },
};
const everyStep = (usedBy: (hour: number) => number) => Array.from({ length: 289 }, (_, i) => usedBy(i / 12));
const answer: DayRewindAnswer = {
  day, step_ms: 5 * MIN, from: at(-24),
  steps: [{ at: at(-20), rest: 7 }, { at: at(-2), a: 50, rest: 0 }, { at: at(9), a: 20, rest: 10 }, { at: at(9, 30), a: 10, rest: 0 }, { at: at(14, 10), a: 60, rest: 0 }, { at: at(14, 20), b: 5, rest: 0 }] as DayRewindAnswer['steps'],
  usual: { today: everyStep((h) => Math.max(0, h - 8) * 10), yesterday: everyStep((h) => h * 2) },
  asks: [{ talkId: 'a', turnId: 't0', at: at(-2), text: '어제의 부탁' }, { talkId: 'a', turnId: 't1', at: at(9), text: '표를 나눠 줘' }, { talkId: 'b', turnId: 't2', at: at(14, 20), text: '안내 글을 줄여 줘' }],
};

describe('자르기', () => {
  it('걸친 시각은 그때까지의 칸만 더하고, 뒤의 것은 없다', () => {
    const cut = cutDay(answer, at(9, 20));
    expect(cut.hours).toEqual([day.hours[0], { hour_ts: at(9), a: 20, rest: 10 }]);
    expect(cut.marks.map((m) => m.kind)).toEqual(['stuck']);
    expect(cut.alive).toMatchObject({ live: [], done: [] });
    expect(cut.scale).toEqual(day.scale); // 산이 눈금과 함께 커지지 않는다
  });
  it('「사용량 상위」는 지금의 차례 그대로 몫만 바뀐다. 그때 안 쓴 대화는 0 으로 남는다', () => {
    const hours = [{ hour_ts: at(8), b: 30, rest: 10 }, { hour_ts: at(9), a: 60, rest: 0 }] as DayHours['hours'];
    const now = { ...day, hours };
    const ids = (shares: Share[]) => shares.map((s) => [s.id, s.percent]);
    expect(ids(sharesThen({ ...now, hours: hours.slice(0, 1) }, now))).toEqual([['a', 0], ['b', 75], [null, 25]]);
    expect(ids(sharesThen({ ...now, hours: [] }, now))).toEqual([['a', 0], ['b', 0], [null, 0]]);
    expect(sharesThen(now, now)).toEqual(sharesOf(now));
  });
  it('끝까지 가면 받은 하루와 같다', () => expect(cutDay(answer, at(15, 30)).hours).toEqual(day.hours));
  it('쓴 양은 그날 자정부터 그때까지의 칸을 더한 것이고, 평소는 보는 날의 것이다', () => {
    expect(sumUntil(answer, at(9, 30))).toEqual({ used: 30, usual: 15, ratio: 2, asks: 1, yesterday: false });
    expect(sumUntil(answer, at(-1))).toMatchObject({ used: 57, usual: 46, asks: 1, yesterday: true });
  });
  it('평소 거의 안 쓰는 시각과 평소를 모를 때는 몇 배를 말하지 않는다', () => {
    expect(sumUntil(answer, at(8, 30))).toMatchObject({ usual: 5, ratio: null });
    expect(sumUntil({ ...answer, usual: { ...answer.usual, today: null } }, at(14))).toMatchObject({ usual: null, ratio: null });
  });
  it('그 무렵의 부탁은 그날 그때까지의 마지막 것이다', () => {
    expect([at(-1), at(3), at(13), at(14, 20)].map((t) => askUntil(answer, t)?.turnId)).toEqual(['t0', undefined, 't1', 't2']);
  });
});

describe('손잡이', () => {
  let root: Root;
  let box: HTMLDivElement;
  let drawn: (ThemeValues['day'] & { view: 'day' })[];
  let asked: number;
  let seat: { x: number; y: number; label?: boolean } | null;
  const opened = vi.fn();
  function Scene({ on = true }: { on?: boolean }) {
    const shown = useShownDay();
    const rewind = useRewind(on);
    return <><Picture kind="day" data={shown as DayHours} rewind={rewind} label="" onOpen={opened} /><i>{String(useFresh())}</i></>;
  }
  const show = (on = true) => act(async () => { root.render(<Scene on={on} />); });
  const grip = () => box.querySelector<HTMLButtonElement>('.picture-grip');
  const until = () => useRewindStore.getState().until;
  const wait = (ms: number) => act(() => new Promise<void>((r) => { setTimeout(r, ms); }));
  const mouse = (target: EventTarget, kind: string, x: number, y = 180) => act(() => { target.dispatchEvent(new MouseEvent(kind, { clientX: x, clientY: y, bubbles: true, cancelable: true })); });
  const key = (name: string) => act(async () => { grip()!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });

  beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
  beforeEach(() => {
    [drawn, asked, seat] = [[], 0, { x: 400, y: 180 }];
    const [real, start] = [Date.now, Date.now()];
    vi.spyOn(Date, 'now').mockImplementation(() => NOW + real() - start); // 멈춰 두면 움직임도 멈춘다
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(440);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { const mine = url.startsWith('/api/picture/rewind'); if (mine) asked += 1; return new Response(JSON.stringify(mine ? { success: true, data: answer } : {}), { status: mine ? 200 : 500 }); }));
    // 가로 1px 이 1분이고 오른쪽 끝(400)이 지금이다.
    const pictures = { day: (_: HTMLElement, v: ThemeValues['day']): PictureHandle<ThemeValues['day']> => {
      drawn.push(v as never);
      return { update: (n) => { drawn.push(n as never); }, set: () => undefined, hit: () => ({ kind: 'talk', id: 'a', x: 1, y: 1, at: at(9) }), destroy: () => undefined, handle: () => seat, timeAt: (x) => NOW - (400 - x) * MIN };
    } } as Partial<ThemePictures> as ThemePictures;
    useThemeStore.setState({ chosen: 'spy', shown: { name: 'spy', pictures } });
    useFrameStore.setState({ ...FRAME_START, day: { ...FRAME_START.day, value: day } });
    useNowStore.setState({ blank: null });
    useRewindStore.setState(REWIND_START);
    box = document.body.appendChild(document.createElement('div'));
    root = createRoot(box);
    opened.mockClear();
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    dropRewind();
    useThemeStore.setState({ chosen: null, shown: null });
    useNowStore.setState({ blank: undefined });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('테마가 말한 자리에 서고, 자리를 모르는 테마에는 서지 않는다', async () => {
    await show();
    expect(grip()!.hidden).toBe(false);
    // 창을 끄는 동안 늘어난 그림을 따라가게 비율로 선다. 440x200 의 400, 180 이다.
    const at = [grip()!.style.left, grip()!.style.top].map(parseFloat);
    expect([at[0] * 4.4, at[1] * 2].map(Math.round)).toEqual([400, 180]);
    expect(useRewindStore.getState().can).toBe(true);
    seat = null;
    act(() => useFrameStore.setState({ day: { ...FRAME_START.day, value: { ...day } } }));
    expect(grip()!.hidden).toBe(true);
    expect(useRewindStore.getState().can).toBe(false);
  });
  it('끌면 그 시각까지의 그림이 되고, 한 번만 받고, 놓아도 상세를 열지 않는다', async () => {
    await show();
    mouse(grip()!, 'pointerdown', 400);
    for (const x of [300, 200, 28]) { mouse(window, 'pointermove', x); await wait(50); }
    mouse(window, 'pointerup', 28);
    mouse(box.querySelector('.picture')!, 'click', 28);
    expect(until()).toBe(at(9, 20));
    expect(drawn.at(-1)).toMatchObject({ until: at(9, 20), used: 30, now: NOW, live: [], low: null });
    expect(drawn.at(-1)!.sky).toMatchObject([{ kind: 'fog', open: true, count: 3 }]); // 뒤에 또 막혔으니 그때는 아직 안 풀렸다
    expect(asked).toBe(1);
    expect(opened).not.toHaveBeenCalled();
    expect(grip()!.getAttribute('aria-valuetext')).toContain('9:20');
  });
  it('손잡이와 같은 높이의 시각 줄을 눌러도 가고, 다른 곳은 누르기다', async () => {
    await show();
    mouse(box.querySelector('.picture')!, 'pointerdown', 100, 60);
    mouse(box.querySelector('.picture')!, 'click', 100, 60);
    expect([until(), opened.mock.calls.length]).toEqual([null, 1]);
    mouse(box.querySelector('.picture')!, 'pointerdown', 308, 185);
    await wait(0);
    mouse(window, 'pointerup', 308, 185);
    expect(until()).toBe(at(14));
  });
  it('방향키는 한 시간씩, Home 은 가장 앞, Esc 는 지금이다', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), addEventListener: () => undefined, removeEventListener: () => undefined }));
    await show();
    const seen: (number | null)[] = [];
    for (const name of ['ArrowLeft', 'ArrowLeft', 'ArrowRight', 'Home', 'Escape']) { await key(name); await wait(0); seen.push(until()); }
    expect(seen).toEqual([at(15), at(14), at(15), day.from + 5 * MIN, null]);
  });
  it('되감은 동안 온 기록은 그림을 바꾸지 않고 왔다고만 알린다', async () => {
    await show();
    await act(async () => stepRewind(-1));
    await wait(0);
    const count = drawn.length;
    act(() => useFrameStore.setState({ day: { ...FRAME_START.day, value: { ...day, to: NOW + MIN, hours: [...day.hours, { hour_ts: at(15), rest: 9 }] } } }));
    expect(box.querySelector('i')!.textContent).toBe('true');
    expect(drawn.length).toBe(count);
  });
  it('아직 세는 중에 받은 하루는 다음에 잡을 때 다시 받는다', async () => {
    let whole = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { if (url.startsWith('/api/picture/rewind')) asked += 1; return new Response(JSON.stringify({ success: true, data: answer, ...(!whole && { status: 'stale', retry_after_ms: 2_000 }) })); }));
    await show();
    const grab = async () => { await act(async () => stepRewind(-1)); await wait(0); expect(until()).toBe(at(15)); act(() => backToNow()); await wait(700); };
    await grab();
    whole = true;
    await grab();
    await grab();
    expect(asked).toBe(2);
  });
  it('상세를 열거나 화면을 떠나면 바로 지금이다', async () => {
    await show();
    await act(async () => stepRewind(-1));
    await wait(0);
    expect(until()).toBe(at(15));
    await show(false);
    expect([until(), useRewindStore.getState().can, grip()]).toEqual([null, false, null]);
  });
  it('하루 보기는 앞에서부터 지나가고, 아무 데나 누르면 서고 상세는 열리지 않는다', async () => {
    await show();
    await act(async () => { await playDay(); });
    await wait(120);
    expect(until()).toBeGreaterThan(day.from + 5 * MIN);
    expect(until()).toBeLessThan(at(-4));
    expect(useRewindStore.getState().playing).toBe(true);
    mouse(box.querySelector('.picture')!, 'pointerdown', 100, 60);
    mouse(box.querySelector('.picture')!, 'click', 100, 60);
    expect([useRewindStore.getState().playing, opened.mock.calls.length]).toEqual([false, 0]);
    await act(async () => backToNow());
    await wait(700);
    expect(until()).toBeNull();
  });
  it('그 무렵의 부탁은 「또」가 있던 자리에만 선다. 새로 서면 시각 줄과 손잡이를 덮는다', async () => {
    const again = { id: 'x', kind: 'said', name: '표로 보여 줘', times: 4, talks: 3, days: 4, hits: [], door: null, goal: null, ahead: 0, most: 1 } as unknown as AgainRow;
    const dock = (row: AgainRow | null) => act(async () => { root.render(<Dock place={{ current: null }} unsure={{ again: false, cards: false }} again={row} cards={[]} minis={null} names={false} away={false} then={<p className="then" />} onAgain={() => undefined} onCard={() => undefined} />); });
    await dock(again);
    expect([box.querySelectorAll('.then').length, box.querySelectorAll('.today-strip').length]).toEqual([1, 0]);
    await dock(null);
    expect(box.querySelectorAll('.then')).toHaveLength(0);
  });
});
