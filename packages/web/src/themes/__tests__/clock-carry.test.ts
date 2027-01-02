/** clock-carry.test.ts — 시계 테마: 기간을 바꾸면 살이 바닥에서 다시 서거나 한 장 만에 갈리지 않고, 같은 각도에 서 있던 살의 길이에서 이어진다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paper } from '../../test-support/drawn-pictures';
import { HOURS, MONTH, MOVE, WEEK, at, days, openDay, runFrames, today, type Day } from '../../test-support/range-pictures';
import { openRoom } from '../../test-support/theme-room';

/** 마지막 장에 칠한 살: 가운데의 각도와 바깥 끝의 반지름. 시간판처럼 넓은 것과 점은 세지 않는다. */
let bars: { a: number; r: number }[] = [];
/** 살이 서는 안쪽 반지름. */
let root = Infinity;
let written: string[] = [];
let frames: ReturnType<typeof runFrames>;
const clean = (): void => { bars = []; written = []; };
const apartBy = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
/** 그 각도를 차지한 살의 끝. 두 살의 경계이면 둘 다이고, 쓰지 않은 날에는 살이 없어 뿌리다. */
const endsAt = (of: typeof bars, a: number): number[] => {
  const angles = [...new Set(of.map((q) => q.a))].sort((x, y) => x - y), half = Math.min(...angles.slice(1).map((q, i) => q - angles[i])) / 2;
  const there = of.filter((q) => apartBy(q.a, a) < half + 1e-6);
  if (!there.length) return [root];
  return [...new Set(there.map((q) => q.a))].map((angle) => Math.max(...there.filter((q) => q.a === angle).map((q) => q.r)));
};
/** 마디 사이의 틈 1px 은 길이가 아니다. */
const startsAt = (r: number, ends: number[]): boolean => ends.some((end) => Math.abs(end - r) < 1.5);

beforeEach(() => {
  openRoom();
  clean();
  frames = runFrames(clean);
  const plain = vi.mocked(HTMLCanvasElement.prototype.getContext).getMockImplementation() ?? (() => paper());
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    const page = plain.call(this, kind as never) as unknown as Record<string, unknown>;
    let arcs: number[][] = [];
    page.beginPath = () => { arcs = []; };
    page.arc = (...of: number[]) => { arcs.push(of); };
    page.clearRect = () => { clean(); };
    page.fillText = (text: string) => { written.push(text); };
    page.fill = () => { if (arcs.length !== 2 || arcs[0][4] - arcs[0][3] >= .6) return; root = Math.min(root, arcs[1][2]); bars.push({ a: (arcs[0][3] + arcs[0][4]) / 2, r: arcs[0][2] }); };
    return page as never;
  } as never);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

/** tip 은 값이 아니라 말풍선을 붙일 끝이라, 보이는 길이를 따라간다. */
const valueOf = (hit: unknown): unknown => hit && { ...hit, tip: null };
const stood = async (values: Day): Promise<{ bars: typeof bars; written: string[] }> => {
  clean();
  (await openDay('clock', values, 'still')).destroy();
  const seen = { bars, written };
  clean();
  return seen;
};
const open = async (values: Day): ReturnType<typeof openDay> => { const picture = await openDay('clock', values); frames.settle(); return picture; };

describe('시계는 앞 살의 길이에서 이어진다', () => {
  it.each([['한 주', '30일', WEEK, MONTH], ['30일', '한 주', MONTH, WEEK]])('%s에서 %s로 바꾸면 같은 각도의 앞 살에서 시작해 새 살로 간다', async (_from, _to, a, b) => {
    const before = await stood(a), after = await stood(b), picture = await open(a);
    picture.update(b);
    expect(bars.length).toBeGreaterThan(0);
    for (const { a: where, r } of bars) expect(startsAt(r, endsAt(before.bars, where)), `${where}`).toBe(true);
    for (const ms of [40, 40, 50]) {
      frames.frame(ms);
      for (const { a: where, r } of after.bars) {
        const ends = [...endsAt(before.bars, where), r], [now] = endsAt(bars, where);
        expect(now).toBeGreaterThan(Math.min(...ends) - 1.5);
        expect(now).toBeLessThan(Math.max(...ends) + 1.5);
      }
    }
    frames.frame(MOVE);
    expect(bars).toEqual(after.bars);
    expect(frames.waiting(), '다 서면 장마다 그리지 않는다').toBe(0);
    picture.destroy();
  });
  it('하루로 바꾸면 쓰지 않은 시각의 앞 살은 남아서 줄어들고, 다 가면 없다', async () => {
    const after = await stood(HOURS), picture = await open(MONTH);
    picture.update(HOURS);
    const first = bars.length;
    expect(new Set(bars.map((q) => q.a.toFixed(3))).size).toBeGreaterThan(18);
    frames.frame(MOVE / 2);
    expect(bars.length).toBeLessThanOrEqual(first);
    frames.frame(MOVE);
    expect(bars).toEqual(after.bars);
    picture.destroy();
  });
  it('가운데의 수와 글은 첫 장부터 새것이고, 올려 보면 새 기간의 값이 나온다', async () => {
    const after = await stood(WEEK), still = await openDay('clock', WEEK, 'still'), picture = await open(HOURS);
    picture.update(WEEK);
    expect(written).toEqual(after.written);
    frames.frame(40);
    for (let x = 300; x < 1000; x += 30) for (let y = 200; y < 620; y += 30) expect(valueOf(picture.hit(x, y)), `${x},${y}`).toEqual(valueOf(still.hit(x, y)));
    picture.destroy();
    still.destroy();
  });
  it('도중에 또 누르면 지금 보이는 길이에서 간다', async () => {
    const picture = await open(WEEK);
    picture.update(MONTH);
    frames.frame(60);
    const shown = bars;
    picture.update(WEEK);
    for (const { a, r } of bars) expect(startsAt(r, endsAt(shown, a)), `${a}`).toBe(true);
    frames.settle();
    expect(bars).toEqual((await stood(WEEK)).bars);
    picture.destroy();
  });
  it('프로젝트를 골라 지난 날이 달라지면 잇고, 새 기록이 온 것은 잇지 않는다', async () => {
    const picture = await open(WEEK);
    picture.update(days('week', [40, 80, 60, 0, 90, 30, 74]));
    expect(frames.waiting()).toBe(0);
    picture.update(days('week', [10, 80, 20, 0, 90, 30, 74]));
    expect(frames.waiting()).toBe(1);
    picture.destroy();
  });
  it('이전 시각 보기와 「동작 줄이기」는 바로 그린다', async () => {
    const picture = await open(HOURS);
    picture.update(today({ 2: [30, 0], 9: [20, 30] }, { until: at(10) }));
    expect(frames.waiting()).toBe(0);
    picture.destroy();
    const after = await stood(MONTH), calm = await openDay('clock', WEEK, 'still');
    calm.update(MONTH);
    expect(bars).toEqual(after.bars);
    expect(frames.waiting()).toBe(0);
    calm.destroy();
  });
});
