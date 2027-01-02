/**
 * tree-height.test.ts — 나무 테마: 그린 잎의 꼭대기가 눈금과 맞는다. 눈금만큼 쓴 나무는 그 점선에 닿는다.
 *
 * 누르는 자리(hit)가 아니라 캔버스에 칠한 잎의 자리를 잰다. 값은 모두 지어냈다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { paper, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { ThemeValues } from '../types';

type Day = ThemeValues['day'];

const HOUR = 3_600_000;
const NOW = new Date(2027, 0, 5, 16, 30).getTime();
const TICK = 50;
/** 창의 너비마다 화면이 그림에 건네는 크기. */
const WINDOWS = {
  '큰 창': { width: 1440, height: 900, inset: { top: 190, right: 24, bottom: 250, left: 190, text: 500, say: 420 } },
  '720': { width: 720, height: 600, inset: { top: 240, right: 24, bottom: 240, left: 90, text: 440, say: 430 } },
};

interface Spot { x: number; y: number }
/** 잎 하나가 덮는 점(잎의 밑, 끝, 두 옆)과 가로 점선의 높이. */
let leaves: Spot[][] = [], dashes: number[] = [];

/** 옮기고 돌리고 늘인 것까지 셈해 칠한 잎과 점선의 자리를 적는 캔버스. */
function sheet(): object {
  const plain = paper() as Record<string, unknown>;
  let m = [1, 0, 0, 1, 0, 0], dashed = false, from: Spot | null = null;
  const saved: number[][] = [];
  const by = (a: number, b: number, c: number, d: number, e: number, f: number): void => { m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]; };
  const spot = (x: number, y: number): Spot => ({ x: (m[0] * x + m[2] * y + m[4]) / 2, y: (m[1] * x + m[3] * y + m[5]) / 2 });
  const mine: Record<string, unknown> = {
    save: () => { saved.push(m); }, restore: () => { m = saved.pop() ?? m; },
    setTransform: (...to: number[]) => { m = to; }, translate: (x: number, y: number) => by(1, 0, 0, 1, x, y), scale: (x: number, y: number) => by(x, 0, 0, y, 0, 0),
    rotate: (a: number) => by(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0),
    setLineDash: (dash: number[]) => { dashed = dash.length > 0; },
    moveTo: (x: number, y: number) => { from = spot(x, y); },
    lineTo: (x: number, y: number) => { const to = spot(x, y); if (dashed && from && Math.abs(from.y - to.y) < .01) dashes.push(to.y); },
    fill: (shape?: unknown) => { if (shape) leaves.push([spot(0, 0), spot(1, 0), spot(.5, -.26), spot(.5, .26)]); },
  };
  return new Proxy(plain, { get: (kept, key: string) => mine[key] ?? kept[key], set: (kept, key: string, value) => { kept[key] = value; return true; } });
}

beforeEach(() => {
  openRoom();
  leaves = []; dashes = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => sheet()) as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** 그린 잎의 가장 높은 곳이 눈금의 점선에서 얼마나 떨어졌나. */
async function offTick(values: object, at: (typeof WINDOWS)['720'], days: number | null): Promise<number> {
  await folders.pictures['./tree/pictures.js']();
  const picture = window.SpyTheme!.tree.day(document.body.appendChild(document.createElement('div')), values as Day, { ...at, dark: false, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, days) });
  picture.destroy();
  expect(new Set(dashes).size).toBe(1);
  return Math.min(...leaves.flat().map(({ y }) => y)) - dashes[0];
}

const scale = { max: 90, ticks: [TICK], word: '1시간 사용량', format: String };
const common = { now: NOW, typical: null, marks: [], low: null, season: 'summer', live: [], sky: [], talks: [{ id: 'a', name: '보고서' }, { id: 'b', name: '쇼핑몰' }], scale };
const START = Math.floor(NOW / HOUR) * HOUR;
/** 씨앗이 시각이라 시각마다 다른 나무가 선다. */
const hourAt = (back: number) => ({ ...common, view: 'day', hours: [{ hour_ts: START - back * HOUR, a: 30, b: 15, rest: 5 }] });
const DAY0 = new Date(2027, 0, 5).getTime();
const days = (n: number, one: number) => ({ ...common, view: n > 7 ? 'month' : 'week', days: Array.from({ length: n }, (_, i) => ({ day_start: DAY0 - (n - 1 - i) * 24 * HOUR, weight: i === one ? TICK : 0, rest: 0, sessions: 1, a: 0, b: 0 })) });

describe.each(Object.entries(WINDOWS))('눈금만큼 쓴 나무의 꼭대기: %s', (_, size) => {
  it.each([1, 4, 9, 14])('하루: %i시간 전', async (back) => {
    expect(Math.abs(await offTick(hourAt(back), size, null))).toBeLessThanOrEqual(2);
  });
  it.each([[7, 5], [30, 20], [30, 28]])('%i일의 한 그루', async (n, one) => {
    expect(Math.abs(await offTick(days(n, one), size, n))).toBeLessThanOrEqual(2);
  });
});
