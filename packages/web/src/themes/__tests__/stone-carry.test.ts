/** stone-carry.test.ts — 돌 테마: 기간을 바꾸면 기둥과 뒤의 언덕이 한 장 만에 갈리지 않고, 같은 자리에 서 있던 높이에서 이어진다. 돌은 첫 장부터 제자리다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paper } from '../../test-support/drawn-pictures';
import { HOURS, MONTH, MOVE, WEEK, at, days, openDay, runFrames, today, type Day } from '../../test-support/range-pictures';
import { openRoom } from '../../test-support/theme-room';

const GROUND = 630;
type Bar = { x: number; h: number };
/** 세운 기둥, 가는 동안 그린 기둥, 그린 돌(가운데), 적은 글. 세운 것은 새 그림을 만들 때만 생긴다. */
let built: Bar[] = [], moving: Bar[] = [], stones: { x: number; y: number; r: number }[] = [], written: string[] = [];
/** 그린 언덕의 높이. 가로로 2 마다 한 점씩 이은 길이다. */
let hills: Bar[][] = [];
let frames: ReturnType<typeof runFrames>;
const clean = (): void => { built = []; moving = []; stones = []; written = []; hills = []; };
const onGround = (y: number, h: number): boolean => Math.abs(y + h - GROUND) < .01;
/** 그 자리를 차지한 기둥의 높이. 사이의 틈은 가까운 기둥의 것이고, 두 기둥의 경계이면 둘 다다. 쓰지 않은 날에는 기둥이 없다. */
const heightsAt = (of: Bar[], x: number): number[] => {
  const half = Math.min(...of.slice(1).map((q, i) => q.x - of[i].x)) / 2, there = of.filter((q) => Math.abs(q.x - x) < half + 1).map((q) => q.h);
  return there.length ? there : [0];
};
const startsAt = (h: number, heights: number[]): boolean => heights.some((from) => Math.abs(from - h) < 1);

beforeEach(() => {
  openRoom();
  clean();
  frames = runFrames(clean);
  const plain = vi.mocked(HTMLCanvasElement.prototype.getContext).getMockImplementation() ?? (() => paper());
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    const page = plain.call(this, kind as never) as unknown as Record<string, unknown> | null;
    if (!page) return null;
    page.roundRect = (x: number, y: number, w: number, h: number) => { if (onGround(y, h)) built.push({ x: x + w / 2, h }); };
    page.drawImage = (...of: number[]) => {
      if (of.length === 9 && of[7] < 60 && onGround(of[6], of[8])) moving.push({ x: of[5] + of[7] / 2, h: of[8] });
      if (of.length === 5 && of[3] === of[4] && this.isConnected) stones.push({ x: of[1] + of[3] / 2, y: of[2] + of[3] / 2, r: of[3] / 1.5 * .415 });
    };
    page.fillRect = (x: number, y: number, w: number, h: number) => { if (w > 2 && w < 60 && h > .5 && onGround(y, h)) moving.push({ x: x + w / 2, h }); };
    let path: Bar[] = [];
    page.beginPath = () => { path = []; };
    page.lineTo = (x: number, y: number) => { path.push({ x, h: GROUND - y }); };
    page.fill = () => { if (path.length > 200) hills.push(path); };
    page.fillText = (text: string) => { written.push(text); };
    return page as never;
  } as never);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

const stood = async (values: Day): Promise<{ built: Bar[]; stones: typeof stones; written: string[] }> => {
  clean();
  (await openDay('stone', values, 'still')).destroy();
  const seen = { built, stones, written };
  clean();
  return seen;
};
const open = async (values: Day): ReturnType<typeof openDay> => { const picture = await openDay('stone', values); frames.settle(); clean(); return picture; };

describe('돌은 앞 그림의 높이에서 이어진다', () => {
  it.each([['한 주', '30일', WEEK, MONTH], ['30일', '한 주', MONTH, WEEK]])('%s에서 %s로 바꾸면 기둥이 같은 자리의 앞 기둥 높이에서 시작해 새 높이로 간다', async (_from, _to, a, b) => {
    const before = await stood(a), after = await stood(b), picture = await open(a);
    picture.update(b);
    expect(moving.length).toBeGreaterThan(0);
    for (const { x, h } of moving) expect(startsAt(h, heightsAt(before.built, x)), `${x}`).toBe(true);
    for (const ms of [40, 40, 50]) {
      frames.frame(ms);
      expect(built, '가는 동안 기둥을 다시 세우지 않는다').toEqual([]);
      for (const { x, h } of after.built) {
        const ends = [...heightsAt(before.built, x), h], [now] = heightsAt(moving, x);
        expect(now).toBeGreaterThan(Math.min(...ends) - 1);
        expect(now).toBeLessThan(Math.max(...ends) + 1);
      }
    }
    frames.frame(MOVE);
    expect(moving).toEqual([]);
    expect(frames.waiting(), '다 서면 장마다 그리지 않는다').toBe(0);
    picture.destroy();
  });
  it('하루로 바꾸면 돌은 첫 장부터 제자리에 있고, 뒤의 언덕만 앞 기둥의 높이에서 시작한다', async () => {
    const before = await stood(WEEK), after = await stood(HOURS), picture = await open(WEEK);
    picture.update(HOURS);
    const hillAt = (x: number): number => Math.max(...hills.map((of) => of.reduce((best, q) => (Math.abs(q.x - x) < Math.abs(best.x - x) ? q : best)).h));
    for (const { x, h } of before.built) expect(hillAt(x), `${x}`).toBeGreaterThan(h - 1);
    for (const ms of [0, 40, 60, MOVE]) {
      if (ms) frames.frame(ms);
      expect(stones, `${ms}`).toEqual(after.stones);
    }
    expect(frames.waiting()).toBe(0);
    picture.destroy();
  });
  it('하루에서 한 주로 바꾸면 기둥이 쌓인 돌의 높이에서 시작한다', async () => {
    const before = await stood(HOURS), picture = await open(HOURS);
    picture.update(WEEK);
    expect(moving.length).toBeGreaterThan(0);
    for (const { x, h } of moving) {
      const tops = before.stones.filter((s) => Math.abs(s.x - x) < s.r - 2).map((s) => GROUND - s.y + Math.sqrt(s.r ** 2 - (s.x - x) ** 2));
      expect(h, `${x}`).toBeGreaterThan(Math.max(0, ...tops) - 2);
    }
    frames.settle();
    expect(moving).toEqual([]);
    picture.destroy();
  });
  it('수와 글은 첫 장부터 새것이고, 올려 보면 새 기간의 값이 나온다', async () => {
    const after = await stood(WEEK), still = await openDay('stone', WEEK, 'still'), picture = await open(HOURS);
    picture.update(WEEK);
    expect([...new Set(written)].sort()).toEqual([...new Set(after.written)].sort());
    frames.frame(40);
    for (let x = 110; x < 1070; x += 40) for (let y = 200; y < GROUND; y += 40) expect(picture.hit(x, y), `${x},${y}`).toEqual(still.hit(x, y));
    picture.destroy();
    still.destroy();
  });
  it('도중에 또 누르면 지금 보이는 높이에서 간다', async () => {
    const picture = await open(WEEK);
    picture.update(MONTH);
    frames.frame(60);
    const shown = moving;
    clean();
    picture.update(WEEK);
    expect(moving.length).toBeGreaterThan(0);
    for (const { x, h } of moving) expect(startsAt(h, heightsAt(shown, x)), `${x}`).toBe(true);
    frames.settle();
    expect(moving).toEqual([]);
    picture.destroy();
  });
  it('프로젝트를 골라 지난 날이 달라지면 잇고, 새 기록이 온 것과 이전 시각 보기와 「동작 줄이기」는 잇지 않는다', async () => {
    const picture = await open(WEEK);
    picture.update(days('week', [40, 80, 60, 0, 90, 30, 74]));
    expect(moving).toEqual([]);
    frames.settle();
    picture.update(days('week', [10, 80, 20, 0, 90, 30, 74]));
    expect(moving.length).toBeGreaterThan(0);
    picture.destroy();
    clean();
    const day = await open(HOURS);
    day.update(today({ 2: [30, 0], 9: [20, 30] }, { until: at(10) }));
    day.destroy();
    const calm = await openDay('stone', WEEK, 'still');
    calm.update(MONTH);
    expect(moving).toEqual([]);
    expect(frames.waiting()).toBe(0);
    calm.destroy();
  });
});
