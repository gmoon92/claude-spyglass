/**
 * tree-carry.test.ts — 나무 테마: 기간이나 프로젝트를 바꾸면 바닥에서 다시 자라지 않고, 같은 자리에 있던 앞 나무의 키에서 이어진다.
 *
 * 줄기의 높이를 잰다. 장마다 그리는 일과 시계는 시험이 돌린다. 값은 모두 지어냈다.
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

/** 마지막 장에 선 줄기: 자리와 높이. */
let trunks: { x: number; tall: number }[] = [];
let waiting: FrameRequestCallback[] = [];
let clock = 0;
/** 다음 장을 그린다. */
const frame = (ms: number): void => {
  clock += ms;
  const due = waiting;
  waiting = [];
  trunks = [];
  due.forEach((run) => run(clock));
};
/** 더 그릴 것이 없을 때까지. */
const settle = (): void => { for (let i = 0; i < 200 && waiting.length; i++) frame(16); };

beforeEach(() => {
  openRoom();
  trunks = [];
  waiting = [];
  clock = 1000;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => waiting.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => { waiting = []; });
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('getComputedStyle', () => ({ fontFamily: 'sans-serif', getPropertyValue: (name: string) => ({ '--move': '.32s', '--grow': '.6s' })[name] ?? name }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => {
    const plain = paper() as Record<string, unknown>;
    let fill: unknown = '', path: { x: number; y: number }[] = [];
    return new Proxy(plain, {
      get: (from, key: string) => {
        if (key === 'beginPath') return () => { path = []; };
        if (key === 'lineTo') return (x: number, y: number) => path.push({ x, y });
        if (key === 'fill') return () => { if (fill === '--bark' && path.length) trunks.push({ x: (path[0]!.x + path.at(-1)!.x) / 2, tall: Math.max(...path.map((p) => p.y)) - Math.min(...path.map((p) => p.y)) }); };
        return from[key];
      },
      set: (from, key: string, value) => { if (key === 'fillStyle') fill = value; from[key] = value; return true; },
    });
  }) as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const common = { now: NOW, typical: null, marks: [], low: null, season: 'summer', live: [], sky: [], talks: [{ id: 'a', name: '보고서' }, { id: 'b', name: '쇼핑몰' }] };
const scale = (max: number): object => ({ max, ticks: [max / 2], word: '사용량', format: String });
/** 마지막 날이 오늘이다. */
const days = (view: 'week' | 'month', used: number[]): Day => ({ ...common, view, days: used.map((weight, i) => ({ day_start: TODAY - (used.length - 1 - i) * DAY, weight, rest: weight, sessions: 1 })), scale: scale(Math.max(...used)) }) as unknown as Day;
const today = (used: Record<number, number>, more: object = {}): Day => ({ ...common, view: 'day', hours: Object.entries(used).map(([hour, a]) => ({ hour_ts: TODAY + Number(hour) * HOUR, a, rest: 0 })), scale: scale(90), ...more }) as unknown as Day;
const WEEK = days('week', [40, 80, 60, 0, 90, 30, 70]);
const MONTH = days('month', Array.from({ length: 30 }, (_, i) => 20 + (i * 37) % 70));

async function stand(values: Day, more: Partial<PictureOptions> = {}): Promise<PictureHandle<Day>> {
  await folders.pictures['./tree/pictures.js']();
  const box = document.body.appendChild(document.createElement('div'));
  const picture = window.SpyTheme!.tree.day(box, values, { ...SIZE, inset: INSET, dark: false, pick: null, motion: true, pace: 'full', seat: seatLabels, text: wordsIn('ko', ko, null), ...more } as PictureOptions);
  settle();
  return picture;
}
/** 값만 바꾸고, 그 순간에 그려진 첫 장을 본다. */
const press = (picture: PictureHandle<Day>, values: Day): typeof trunks => { trunks = []; picture.update(values); return trunks; };
const tallest = (list: typeof trunks): number => Math.max(0, ...list.map((t) => t.tall));
/** 다 선 모습. */
async function stood(values: Day): Promise<typeof trunks> {
  trunks = [];
  (await stand(values, { motion: false, pace: 'still' as never })).destroy();
  return trunks;
}

describe('나무는 앞 키에서 이어진다', () => {
  it('한 주에서 30일로 바꾸면 같은 자리에 있던 나무의 키에서 시작해 새 키에 선다', async () => {
    const before = await stood(WEEK), after = await stood(MONTH);
    const picture = await stand(WEEK), first = press(picture, MONTH);
    const gap = (SIZE.width - INSET.left - INSET.right - 100) / 7;
    expect(first.length).toBeGreaterThan(20);
    for (const tree of first) {
      const was = before.find((t) => Math.floor((t.x - INSET.left - 30) / gap) === Math.floor((tree.x - INSET.left - 30) / gap));
      expect(tree.tall, `x ${Math.round(tree.x)}`).toBeCloseTo(was?.tall ?? 0, 0);
    }
    frame(MOVE + 1);
    expect(trunks.map((t) => Math.round(t.tall))).toEqual(after.map((t) => Math.round(t.tall)));
    expect(waiting, '다 서면 더 그리지 않는다').toHaveLength(0);
    picture.destroy();
  });
  it('빈 땅이던 자리의 나무는 땅에서 자란다', async () => {
    const picture = await stand(days('week', [0, 0, 0, 0, 0, 0, 70])), first = press(picture, MONTH);
    expect(first.length).toBeLessThan(6); // 오늘의 칸에 드는 날들만 키를 물려받는다
    settle();
    expect(trunks.length).toBeGreaterThan(20);
    picture.destroy();
  });
  it('바뀌는 도중에 또 누르면 지금 보이는 키에서 간다', async () => {
    const picture = await stand(WEEK);
    press(picture, MONTH);
    trunks = [];
    frame(60);
    const shown = trunks, again = press(picture, days('month', Array.from({ length: 30 }, (_, i) => 10 + (i * 53) % 80)));
    expect(again.map((t) => Math.round(t.tall))).toEqual(shown.map((t) => Math.round(t.tall)));
    picture.destroy();
  });
  it('하루에서도 지난 시각들이 달라지면(프로젝트를 고름) 앞 키에서 잇는다', async () => {
    const picture = await stand(today({ 9: 50, 11: 90, 14: 40 })), before = await stood(today({ 9: 50, 11: 90, 14: 40 }));
    const first = press(picture, today({ 9: 10, 11: 90, 14: 20 }));
    expect(first.map((t) => Math.round(t.tall))).toEqual(before.map((t) => Math.round(t.tall)));
    picture.destroy();
  });
  it('이전 시각 보기와 움직임 줄이기는 바로 그린다', async () => {
    const picture = await stand(today({ 9: 50, 11: 90, 14: 40 }));
    const back = press(picture, today({ 9: 50, 11: 30 }, { until: TODAY + 12 * HOUR }));
    expect(waiting).toHaveLength(0);
    expect(back).toHaveLength(2);
    picture.destroy();
    const calm = await stand(WEEK, { motion: false, pace: 'still' as never }), after = await stood(MONTH);
    expect(tallest(press(calm, MONTH))).toBeCloseTo(tallest(after), 0);
    expect(waiting).toHaveLength(0);
    calm.destroy();
  });
});
