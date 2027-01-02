/**
 * tree-records.test.ts — 나무 테마: 꼭대기가 쓴 양이고, 달리고 앉고 드리운 것마다 기록이 있다. 기록이 없으면 그리지 않는다.
 *
 * 색의 이름을 그대로 색으로 주고, 무슨 색으로 몇 번 칠했는지 센다. 값은 모두 지어냈다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOW_FROM, lowOf } from '../../../../types/src/weather';
import en from '../../../locales/en/ui.json';
import ja from '../../../locales/ja/ui.json';
import ko from '../../../locales/ko/ui.json';
import zh from '../../../locales/zh/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { paper, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { PictureHandle, PictureOptions, ThemeValues } from '../types';

type Day = ThemeValues['day'];
type Today = Day & { view: 'day' };

const HOUR = 3_600_000;
const NOW = new Date(2027, 0, 5, 16, 30).getTime();
const at = (hour: number): number => new Date(2027, 0, 5, hour).getTime();
const SIZE = { width: 1100, height: 760 };
const INSET = { top: 190, right: 24, bottom: 130, left: 100, text: 500, say: 420 };

/** 색 이름마다 칠한 횟수. 번지는 빛은 이름 뒤에 짙기가 붙어 온다. */
const filled = new Map<string, number>();
const painted = (name: string): number => [...filled].filter(([color]) => color.startsWith(name) && !/^-\w/.test(color.slice(name.length))).reduce((n, [, times]) => n + times, 0);

beforeEach(() => {
  openRoom();
  filled.clear();
  const note = (color: unknown): void => { if (typeof color === 'string') filled.set(color, (filled.get(color) ?? 0) + 1); };
  const sheet = (): object => {
    const plain = paper() as unknown as Record<string, unknown>;
    let fill: unknown = '';
    return new Proxy(plain, {
      get: (from, key: string) => {
        if (key === 'fill') return () => note(fill);
        if (/^create\w+Gradient$/.test(key)) return () => ({ addColorStop: (_: number, color: string) => note(color) });
        return from[key];
      },
      set: (from, key: string, value) => { if (key === 'fillStyle') fill = value; from[key] = value; return true; },
    });
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => sheet()) as never);
  vi.stubGlobal('getComputedStyle', () => ({ fontFamily: 'sans-serif', getPropertyValue: (name: string) => name }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const today = (more: Partial<Today> = {}): Today => ({
  view: 'day', now: NOW, typical: null, marks: [], low: null, season: 'summer', live: [], sky: [],
  talks: [{ id: 'a', name: '보고서' }, { id: 'b', name: '쇼핑몰' }],
  hours: [[10, 20, 10, 5], [11, 60, 20, 10], [14, 30, 0, 0], [16, 8, 4, 3]].map(([hour, a, b, rest]) => ({ hour_ts: at(hour), a, b, rest })),
  scale: { max: 90, ticks: [50], word: '1시간 사용량', format: String }, ...more,
} as unknown as Today);
const withWork = (work: object): Today['hours'] => today().hours.map((h, i) => (i === 1 ? { ...h, ...work } : h)) as Today['hours'];

async function draw(values: Day, more: Partial<PictureOptions> = {}): Promise<PictureHandle<Day>> {
  await folders.pictures['./tree/pictures.js']();
  const box = document.body.appendChild(document.createElement('div'));
  return window.SpyTheme!.tree.day(box, values, { ...SIZE, inset: INSET, dark: false, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, null), ...more });
}
/** 그 시각의 나무에서 짚히는 것. 위에서 아래로. */
const column = (picture: PictureHandle<Day>, hour: number) => {
  const first = Math.floor(NOW / HOUR) * HOUR - 23 * HOUR, gap = (SIZE.width - INSET.left - INSET.right - 60) / 24;
  const x = INSET.left + 30 + ((at(hour) - first) / HOUR + .5) * gap;
  return Array.from({ length: SIZE.height }, (_, y) => picture.hit(x, y)).filter((hit) => hit !== null);
};

describe('높이', () => {
  it('꼭대기가 그 시각에 쓴 양과 곧게 맞고, 철과 안개와 한도가 바꾸지 않는다', async () => {
    const ground = SIZE.height - INSET.bottom - 6;
    const talls: number[][] = [];
    for (const more of [{}, { season: 'winter' }, { season: 'autumn', low: 1 }, { sky: [{ from: at(10), to: at(12), count: 9, level: 1, kind: 'rain', open: true, solved: false }] }]) {
      const picture = await draw(today(more as Partial<Today>));
      talls.push([10, 11, 14, 16].map((hour) => ground - column(picture, hour).find((hit) => hit.kind === 'rest')!.y));
      picture.destroy();
    }
    for (const tall of talls) expect(tall).toEqual(talls[0]);
    const per = talls[0][1] / 90;
    [35, 90, 30, 15].forEach((used, i) => expect(talls[0][i]).toBeCloseTo(used * per, 5));
  });
  it('잎의 빛깔은 아래에서부터 그 대화의 몫만큼이다', async () => {
    const picture = await draw(today());
    const tall = (id: string): number => column(picture, 11).filter((hit) => hit.kind === 'talk' && hit.id === id).length;
    expect(tall('a') / tall('b')).toBeGreaterThan(2.7);
    expect(tall('a') / tall('b')).toBeLessThan(4); // 가장 아래의 몫은 줄기까지 짚힌다
    picture.destroy();
  });
});

describe('기록과 그림의 짝', () => {
  const RESULTS = ['--fruit', '--unripe', '--bloom', '--bloom-heart'];
  it('많이 써도 결과가 없으면 꽃도 열매도 없다', async () => {
    (await draw(today({ hours: today().hours.map((h) => ({ ...h, a: 900, b: 700 })) as Today['hours'] }))).destroy();
    expect(painted('--t1') + painted('color-mix(in oklab, --t1')).toBeGreaterThan(0);
    expect(RESULTS.map(painted)).toEqual([0, 0, 0, 0]);
  });
  it('끝난 요청은 열매가 되고, 파일을 남긴 것만 익는다', async () => {
    (await draw(today({ hours: withWork({ done: { a: 3 } }) }))).destroy();
    expect([painted('--unripe'), painted('--fruit')]).toEqual([3, 0]);
    filled.clear();
    (await draw(today({ hours: withWork({ done: { a: 3 }, made: { a: 1 } }) }))).destroy();
    expect([painted('--unripe'), painted('--fruit')]).toEqual([2, 1]);
  });
  it('열네째 날까지 재발이 없으면 그 시각의 꼭대기에 꽃이 선다', async () => {
    (await draw(today({ marks: [{ kind: 'clear', id: 'w1', at: at(11) + 60_000, name: '오류' }] as never }))).destroy();
    expect(painted('--bloom-heart')).toBe(1);
  });
  it('입력이 필요한 것과 거듭된 오류만 주홍이다', async () => {
    (await draw(today())).destroy();
    expect(painted('--call')).toBe(0);
    for (const kind of ['waiting', 'stuck']) {
      filled.clear();
      const picture = await draw(today({ marks: [{ kind, at: at(14) + 60_000, talkId: 'a', text: '' }] as never }));
      expect(painted('--call'), kind).toBeGreaterThan(0);
      picture.destroy();
    }
  });
  it('쓰지 않은 시각의 물음도 땅에 세운 가지에 앉는다', async () => {
    (await draw(today({ marks: [{ kind: 'waiting', at: at(13) + 60_000, talkId: 'a', text: '' }] as never }))).destroy();
    expect(painted('--call')).toBeGreaterThan(0);
  });
  it('한 시각에 몰린 오류와 작업 중인 대화도 하나씩 모두 짚힌다', async () => {
    for (const kind of ['stuck', 'running']) {
      const marks = Array.from({ length: 7 }, (_, i) => ({ kind, at: kind === 'running' ? NOW - i * 60_000 : at(11) + (i + 1) * 60_000, talkId: `t${i}`, text: '' }));
      const picture = await draw(today({ marks: marks as never }));
      const found = new Set<string>();
      for (let x = 0; x < SIZE.width; x += 2) for (let y = 150; y < SIZE.height; y += 2) { const hit = picture.hit(x, y); if (hit?.kind === 'mark') found.add(hit.id as string); }
      picture.destroy();
      expect([...found].sort(), kind).toEqual(marks.map((q) => q.talkId + kind));
    }
  });
  it('이어진 오류는 안개, 심하면 비이고, 풀린 것에만 빛이 든다', async () => {
    const sky = (more: object): Today => today({ sky: [{ from: at(10), to: at(12), count: 5, level: .7, kind: 'mist', open: false, solved: false, ...more }] as never });
    (await draw(sky({}))).destroy();
    expect(painted('--mist')).toBeGreaterThan(0);
    expect(painted('--ray'), '풀리지 않은 채 끝났다').toBe(0);
    (await draw(sky({ open: true, solved: true }))).destroy();
    expect(painted('--ray'), '아직 이어지고 있다').toBe(0);
    (await draw(sky({ solved: true }))).destroy();
    expect(painted('--ray')).toBeGreaterThan(0);
  });
  it('한도의 금을 넘어야 잎이 드리운다', async () => {
    (await draw(today({ low: lowOf([LOW_FROM - 1, 20]) }))).destroy();
    expect(painted('--gloom')).toBe(0);
    (await draw(today({ low: lowOf([20, LOW_FROM + 1]) }))).destroy();
    expect(painted('--gloom')).toBeGreaterThan(0);
  });
  it('지는 잎은 가을에만, 눈은 겨울에만 있다', async () => {
    const seen: Record<string, [boolean, boolean]> = {};
    for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) {
      filled.clear();
      (await draw(today({ season }))).destroy();
      seen[season] = [painted('--autumn') > 0, painted('--snow') > 0];
    }
    expect(seen).toEqual({ spring: [false, false], summer: [false, false], autumn: [true, false], winter: [false, true] });
  });
  it('쓰지 않은 시각과 쓰지 않은 날에는 아무것도 없다', async () => {
    (await draw(today({ hours: [], scale: { max: 1, ticks: [], format: String } }))).destroy();
    (await draw({ ...today(), view: 'week', days: Array.from({ length: 7 }, (_, i) => ({ day_start: at(0) - (6 - i) * 24 * HOUR, weight: 0, rest: 0, sessions: 0 })) } as never)).destroy();
    expect(painted('--bark')).toBe(0);
  });
});

it('테마의 이름과 파일을 남긴 것의 글은 네 언어에 있고, 그림의 이름을 말하지 않는다', () => {
  expect([ko, en, ja, zh].map((words) => words['themes.tree'])).toEqual(['나무', 'Tree', '木', '树']);
  for (const words of [ko, en, ja, zh]) expect(words['living.made']).not.toMatch(/열매|꽃|fruit|flower|blossom|果実|実り|花|果实/i);
});
