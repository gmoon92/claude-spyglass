/**
 * range-carry.test.ts — 풍경 테마: 기간을 바꾸면 산이 바닥에서 다시 솟거나 한 장 만에 갈리지 않고, 보이던 윤곽에서 새 윤곽으로 이어진다.
 *
 * 한 장에 칠한 산들의 바깥 윤곽을 가로 자리마다 잰다. 장마다 그리는 일과 시계는 시험이 돌린다. 값은 모두 지어냈다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { paper, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { PictureHandle, PictureOptions, ThemeValues } from '../types';

type Day = ThemeValues['day'];

const HOUR = 3_600_000, DAY = 24 * HOUR, MOVE = 320;
const NOW = new Date(2027, 0, 5, 16, 30).getTime(), TODAY = new Date(2027, 0, 5).getTime();
const SIZE = { width: 1100, height: 760 };
const INSET = { top: 190, right: 24, bottom: 130, left: 100, text: 500, say: 420 };
const GROUND = SIZE.height - INSET.bottom;

/** 마지막 장의 윤곽(2px 마다의 높이)과 글. */
let outline: number[] = [];
let written: string[] = [];
/** 마지막에 칠한 산 하나의 윤곽. 대화가 하나면 그 대화의 색 있는 산이다. */
let front: number[] = [];
/** 곧게 내려 그은 선과 봉우리에 얹은 눈의 짙기. */
let drops: number[] = [];
let snows: number[] = [];
/** 옅게 겹친 장(위 끝과 짙기). 그리고 하늘을 새로 칠한 수. */
let veils: { y: number; alpha: number }[] = [];
let skies = 0;
let waiting: FrameRequestCallback[] = [];
let clock = 0;
const clean = (): void => { outline = []; written = []; drops = []; snows = []; veils = []; skies = 0; };
const frame = (ms: number): void => {
  clock += ms;
  const due = waiting;
  waiting = [];
  clean();
  due.forEach((run) => run(clock));
};
const settle = (): void => { for (let i = 0; i < 200 && waiting.length; i++) frame(16); };

beforeEach(() => {
  openRoom();
  clean();
  waiting = [];
  clock = 1000;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => waiting.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => { waiting = []; });
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const plain = vi.mocked(HTMLCanvasElement.prototype.getContext).getMockImplementation() ?? (() => paper());
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    const page = plain.call(this, kind as never) as unknown as Record<string, unknown>;
    let path: { x: number; y: number }[] = [], start = { x: 0, y: 0 };
    const alpha = (): number => (page.globalAlpha as number | undefined) ?? 1;
    return new Proxy(page, {
      get: (from, key: string) => {
        if (key === 'beginPath') return () => { path = []; };
        if (key === 'moveTo') return (x: number, y: number) => { start = { x, y }; };
        if (key === 'stroke') return () => { if (path.length === 1 && path[0].x === start.x && path[0].y < GROUND) drops.push(alpha()); };
        if (key === 'lineTo') return (x: number, y: number) => path.push({ x, y });
        if (key === 'clearRect') return (_x: number, _y: number, w: number, h: number) => { if (w === SIZE.width && h === SIZE.height) outline = []; }; // 한 장을 처음부터 다시 그린다
        if (key === 'fillRect') return (x: number, y: number, w: number, h: number) => { if (!x && !y && w === SIZE.width && h === GROUND + 2) skies++; };
        if (key === 'drawImage') return (...at: number[]) => { if (at.length === 9 && at[7] === SIZE.width && at[6] >= 0 && alpha() < 1) veils.push({ y: at[6], alpha: alpha() }); };
        if (key === 'fillText') return (text: string) => written.push(text);
        if (key === 'fill') return () => {
          if (path.length === 14) snows.push(alpha()); // 눈의 아래쪽은 톱니 열셋이다
          if (path.length < SIZE.width / 2) return; // 산과 안개만 2px 마다 잇는다
          front = [];
          path.forEach(({ x, y }) => { if (y <= GROUND) front[x / 2] = GROUND - y; });
          path.forEach(({ x, y }) => { if (y <= GROUND) outline[x / 2] = Math.max(outline[x / 2] ?? 0, GROUND - y); });
        };
        return from[key];
      },
      set: (from, key: string, value) => { from[key] = value; return true; },
    });
  } as never);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

const common = { now: NOW, typical: null, marks: [], low: null, season: 'summer', live: [], sky: [], talks: [{ id: 'a', name: '보고서' }, { id: 'b', name: '쇼핑몰' }] };
const scale = (max: number): object => ({ max, ticks: [max / 2], word: '사용량', format: String });
const days = (view: 'week' | 'month', used: number[]): Day => ({ ...common, view, days: used.map((weight, i) => ({ day_start: TODAY - (used.length - 1 - i) * DAY, weight, rest: weight, sessions: 1 })), scale: scale(Math.max(...used)) }) as unknown as Day;
const today = (used: Record<number, number>, more: object = {}): Day => ({ ...common, view: 'day', hours: Object.entries(used).map(([hour, a]) => ({ hour_ts: TODAY + Number(hour) * HOUR, a, rest: 0 })), scale: scale(90), ...more }) as unknown as Day;
const WEEK = days('week', [40, 80, 60, 0, 90, 30, 70]);
const MONTH = days('month', Array.from({ length: 30 }, (_, i) => (i % 9 === 4 ? 0 : 20 + (i * 37) % 70)));
const HOURS = today({ 2: 30, 9: 50, 11: 90, 14: 40 });

async function stand(values: Day, more: Partial<PictureOptions> = {}): Promise<PictureHandle<Day>> {
  await folders.pictures['./landscape/pictures.js']();
  const box = document.body.appendChild(document.createElement('div'));
  const picture = window.SpyTheme!.landscape.day(box, values, { ...SIZE, inset: INSET, dark: false, pick: null, motion: true, pace: 'full', seat: seatLabels, text: wordsIn('ko', ko, null), ...more } as PictureOptions);
  settle();
  return picture;
}
const press = (picture: PictureHandle<Day>, values: Day): number[] => { clean(); picture.update(values); return outline; };
async function stood(values: Day, more: Partial<PictureOptions> = {}): Promise<{ outline: number[]; written: string[] }> {
  clean();
  (await stand(values, { motion: false, pace: 'still' as never, ...more })).destroy();
  const seen = { outline, written };
  clean();
  return seen;
}
/** 가장 많이 어긋난 자리의 차이. */
const apart = (a: number[], b: number[]): number => Math.max(...a.map((y, i) => Math.abs(y - (b[i] ?? 0))));
/** 앞과 뒤 사이를 벗어난 만큼. */
const outside = (now: number[], a: number[], b: number[]): number => Math.max(...now.map((y, i) => Math.max(Math.min(a[i] ?? 0, b[i] ?? 0) - y, y - Math.max(a[i] ?? 0, b[i] ?? 0))));
/** 낮은 기슭에서는 두 겹이 맞물려 몇 px 어긋날 수 있다. */
const SLACK = 12;

describe('풍경은 앞 윤곽에서 이어진다', () => {
  it.each([['하루', '한 주', HOURS, WEEK], ['한 주', '30일', WEEK, MONTH], ['30일', '하루', MONTH, HOURS]])('%s에서 %s로 바꾸면 보이던 윤곽에서 시작해 사이를 지나 새 윤곽에 선다', async (_from, _to, a, b) => {
    const before = await stood(a), after = await stood(b);
    const picture = await stand(a), first = press(picture, b);
    expect(apart(first, before.outline)).toBeLessThan(1);
    for (const ms of [1, 39, 40, 50]) {
      frame(ms);
      expect(outside(outline, before.outline, after.outline), `${clock}`).toBeLessThan(SLACK);
    }
    frame(MOVE);
    expect(apart(outline, after.outline)).toBeLessThan(.01);
    expect(waiting, '다 서면 더 그리지 않는다').toHaveLength(0);
    picture.destroy();
  });
  it('색 있는 산은 뒤의 옅은 산에 대한 몫을 지키며 함께 간다', async () => {
    const mixed = { ...today({ 9: 50, 11: 90 }), hours: [{ hour_ts: TODAY + 9 * HOUR, a: 20, rest: 30 }, { hour_ts: TODAY + 11 * HOUR, a: 36, rest: 54 }] } as unknown as Day;
    const after = await stood(mixed), picture = await stand(WEEK);
    press(picture, mixed);
    const shares = (): number[] => outline.flatMap((y, i) => ((after.outline[i] ?? 0) > 24 && y > 1 ? [front[i] / y] : []));
    const first = shares();
    expect(first.length).toBeGreaterThan(20);
    first.forEach((share) => expect(share).toBeCloseTo(.4, 1));
    frame(60);
    shares().forEach((share) => expect(share).toBeCloseTo(.4, 1));
    picture.destroy();
  });
  it('글은 첫 장부터 새것이고, 가는 동안 자리를 다시 고르지 않는다', async () => {
    const after = await stood(WEEK), picture = await stand(HOURS);
    press(picture, WEEK);
    expect([...new Set(written)].sort()).toEqual([...new Set(after.written)].sort());
    frame(60);
    expect(written).toEqual([]);
    picture.destroy();
  });
  it('하늘과 물에 어린 빛은 앞의 것을 걷으며 바뀌고, 그동안 하늘을 다시 칠하지 않는다', async () => {
    const picture = await stand(HOURS);
    press(picture, WEEK);
    let before = 1;
    for (const ms of [40, 40, 50]) {
      frame(ms);
      expect(veils.map((q) => q.y)).toEqual([0, GROUND]);
      expect(veils[0].alpha).toBe(veils[1].alpha);
      expect(veils[0].alpha).toBeLessThan(before);
      expect(skies).toBe(0);
      before = veils[0].alpha;
    }
    frame(MOVE);
    expect(veils).toEqual([]);
    picture.destroy();
  });
  it('눈과 이름에서 봉우리로 내린 선은 산이 거의 선 뒤에 옅은 데서 나타난다', async () => {
    const high = { ...days('month', Array.from({ length: 30 }, (_, i) => (i === 20 ? 90 : 20))), typical: 20 } as Day;
    const hidden = { ...today({}), scale: scale(130), hours: [{ hour_ts: TODAY + 11 * HOUR, a: 40, b: 90, rest: 0 }, ...[12, 13, 14].map((hour) => ({ hour_ts: TODAY + hour * HOUR, a: 40, rest: 0 }))] } as unknown as Day;
    const picture = await stand(WEEK);
    for (const [to, seen] of [[high, () => snows], [hidden, () => drops]] as const) {
      press(picture, to);
      expect(seen()).toEqual([]);
      frame(MOVE / 2);
      expect(seen()).toEqual([]);
      frame(MOVE / 3);
      expect(seen()).toEqual([expect.closeTo(.5, 2)]);
      frame(MOVE);
      expect(seen()).toEqual([1]);
      settle();
    }
    picture.destroy();
  });
  it('가는 동안 올려 보아도 새 기간의 값으로 읽는다', async () => {
    const picture = await stand(HOURS), still = await stand(WEEK, { motion: false, pace: 'still' as never });
    press(picture, WEEK);
    frame(40);
    for (let x = INSET.left; x < SIZE.width - INSET.right; x += 40) for (let y = INSET.top; y < GROUND; y += 40) expect(picture.hit(x, y), `${x},${y}`).toEqual(still.hit(x, y));
    picture.destroy();
    still.destroy();
  });
  it('도중에 또 누르면 지금 보이는 윤곽에서 간다', async () => {
    const picture = await stand(WEEK);
    press(picture, MONTH);
    frame(60);
    const shown = outline;
    expect(apart(press(picture, HOURS), shown)).toBeLessThan(SLACK);
    settle();
    expect(apart(outline, (await stood(HOURS)).outline)).toBeLessThan(.01);
    picture.destroy();
  });
  it('누른 것과 함께 글의 자리가 바뀌어도 보이던 윤곽에서 시작하고, 도중에 바뀌어도 끊지 않는다', async () => {
    const lower = { ...INSET, text: 700, say: 660 }, before = await stood(HOURS), after = await stood(WEEK, { inset: lower });
    const picture = await stand(HOURS);
    picture.set({ inset: { ...INSET, text: 600 } });
    expect(apart(press(picture, WEEK), before.outline)).toBeLessThan(1);
    frame(60);
    clean();
    picture.set({ inset: lower });
    expect(apart(outline, after.outline)).toBeGreaterThan(20);
    settle();
    expect(apart(outline, after.outline)).toBeLessThan(.01);
    picture.destroy();
  });
  it('하루에서 지난 시각들이 달라지면(프로젝트를 고름) 같은 길로 잇고, 새 기록이 온 한 주는 잇지 않는다', async () => {
    const before = await stood(HOURS), picture = await stand(HOURS);
    expect(apart(press(picture, today({ 2: 10, 9: 10, 11: 90, 14: 20 })), before.outline)).toBeLessThan(1);
    expect(waiting).not.toHaveLength(0);
    picture.destroy();
    const week = await stand(WEEK);
    press(week, days('week', [40, 80, 60, 0, 90, 30, 74]));
    expect(waiting).toHaveLength(0);
    week.destroy();
  });
  it('이전 시각 보기와 움직임 줄이기는 바로 그린다', async () => {
    const picture = await stand(HOURS), then = today({ 2: 30, 9: 50 }, { until: TODAY + 10 * HOUR });
    press(picture, then);
    expect(waiting).toHaveLength(0);
    picture.destroy();
    const calm = await stand(WEEK, { motion: false, pace: 'still' as never }), after = await stood(MONTH);
    expect(apart(press(calm, MONTH), after.outline)).toBeLessThan(.01);
    expect(waiting).toHaveLength(0);
    calm.destroy();
  });
});
