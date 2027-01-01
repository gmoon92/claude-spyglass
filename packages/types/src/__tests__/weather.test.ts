/** 그림의 날씨(weather.ts) — 금마다 한 경우. 값은 모두 지어냈다. */
import { describe, expect, it } from 'bun:test';
import { lowOf, seasonOf, skyAt, type StuckRun } from '../weather';

const MIN = 60_000;
const NOON = new Date(2027, 0, 1, 12).getTime();
const run = (times: number, solvedMin: number | null = null): StuckRun => ({
  talkId: 'a', tool: 'Glob', fails: Array.from({ length: times }, (_, i) => NOON + i * MIN), solved_at: solvedMin === null ? null : NOON + solvedMin * MIN,
});
const at = (min: number): number => NOON + min * MIN;

describe('skyAt', () => {
  it.each([[2, null], [3, ['fog', .4]], [4, ['fog', .7]], [5, ['rain', .7]], [6, ['rain', .7]], [7, ['rain', 1]]] as const)('%d번 이어 막히면 %p', (times, want) => {
    const sky = skyAt(run(times), at(20), true);
    expect(sky && [sky.kind, sky.level]).toEqual(want as never);
  });

  it('막힌 동안은 지금까지 걸려 있다', () => {
    expect(skyAt(run(3), at(20), true)).toMatchObject({ from: NOON, to: at(20), open: true, solved: false });
  });

  it('같은 도구가 되면 그때 걷히고 옅은 자국이 남는다', () => {
    expect(skyAt(run(4, 10), at(20), true)).toMatchObject({ to: at(10), open: false, solved: true, level: .25, count: 4 });
  });

  it('대화가 멈추거나 한 시간이 지나면 닫히지만 풀린 것은 아니다', () => {
    for (const [min, going] of [[20, false], [60, true]] as const) {
      expect(skyAt(run(3), at(min), going)).toMatchObject({ to: at(2), open: false, solved: false, level: .25 });
    }
  });

  it('되감으면 그때까지의 것만 본다', () => {
    const later = run(7, 30);
    expect(skyAt(later, at(1), true)).toBeNull();
    expect(skyAt(later, at(2), true)).toMatchObject({ kind: 'fog', count: 3, open: true });
    expect(skyAt(later, at(6), true)).toMatchObject({ kind: 'rain', open: true });
    expect(skyAt(later, at(40), true)).toMatchObject({ solved: true });
  });
});

describe('lowOf', () => {
  it.each([[[85, 20], 0], [[20, 100], 1], [[92.5, null], .5], [[40, null], 0], [[120], 1]])('%p 는 %p', (used, low) => expect(lowOf(used)).toBeCloseTo(low as number));
  it('한도를 모르면 null', () => expect(lowOf([null, null])).toBeNull());
});

describe('seasonOf', () => {
  const on = (month: number): number => new Date(2027, month - 1, 15).getTime();
  it.each([[2, 'winter'], [3, 'spring'], [6, 'summer'], [9, 'autumn'], [12, 'winter']])('%d월은 %s', (month, season) => expect(seasonOf(on(month), 'Asia/Seoul')).toBe(season as never));
  it('남반구면 거꾸로다', () => {
    expect(seasonOf(on(1), 'Australia/Sydney')).toBe('summer');
    expect(seasonOf(on(7), 'America/Argentina/Buenos_Aires')).toBe('winter');
  });
});
