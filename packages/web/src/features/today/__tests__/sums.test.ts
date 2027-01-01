/** 「오늘」의 큰 값 — 무엇과 견주고, 언제 견주지 않는가 */
import { describe, expect, it } from 'vitest';
import type { DayDays, DayHours } from '@spyglass/types';
import type { UsageToday } from '../../../lib/usage-insights-api';
import { saidOf, sumOf, timesName } from '../sums';
import { awayOf } from '../use-away';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIDNIGHT = new Date(2027, 0, 10).getTime();
const used = { from: MIDNIGHT, asks: 4, tokens: { input: 1, cache_write: 2, cache_read: 3, output: 4 } };
const frame = { names: {}, projects: {}, alias_no: {}, project_alias_no: {}, scale: null, marks: [] };
const hours: DayHours = {
  ...frame, range: 'day', used, from: MIDNIGHT - 9 * HOUR, to: MIDNIGHT + 15 * HOUR, typical: null, talks: ['a', 'b'],
  hours: [{ hour_ts: MIDNIGHT - HOUR, a: 60, rest: 0 }, { hour_ts: MIDNIGHT + HOUR, a: 10, b: 20, rest: 10 }],
};
const week = (weights: number[], typical: number | null = 50): DayDays => ({
  ...frame, range: 'week', used, typical, talks: [], days: weights.map((weight, i) => ({ day_start: MIDNIGHT + (i - 6) * DAY, weight, rest: weight, sessions: 1 })),
});
const today = (over: Partial<UsageToday> = {}): UsageToday => ({
  weight: 40, tokens: 9, typicalWeight: 25, ratio: 1.6, daysOfHistory: 10, topSessions: [],
  days: Array.from({ length: 14 }, (_, i) => ({ dayStart: MIDNIGHT + (i - 13) * DAY, weight: 100, tokens: 1, sessions: 1 })), ...over,
});

describe('sumOf', () => {
  it('하루는 자정부터의 양을 평소 이 시각까지와 견준다. 그림의 24시간을 더하지 않는다', () => {
    expect(sumOf(hours, today())).toMatchObject({ used: 40, usual: 25, ratio: 1.6, asks: 4, daysLeft: 0, first: false });
  });
  it('평소 이 시각에 거의 안 쓰면 평소도 몇 배도 말하지 않는다', () => {
    expect(sumOf(hours, today({ typicalWeight: 4, ratio: 10 }))).toMatchObject({ usual: null, ratio: null });
  });
  it('쓴 날이 이레가 안 되면 견주지 않고 남은 날을 센다', () => {
    expect(sumOf(hours, today({ typicalWeight: null, ratio: null, daysOfHistory: 5 }))).toMatchObject({ usual: null, ratio: null, daysLeft: 2, first: false });
    expect(sumOf(hours, today({ typicalWeight: null, ratio: null, daysOfHistory: 0, days: [] }))).toMatchObject({ daysLeft: 7, first: true });
  });
  it('한 주는 하루 평균을 평소 하루와 견주고, 처음 쓴 날보다 앞은 세지 않는다', () => {
    expect(sumOf(week([100, 0, 100, 0, 50, 50, 50]), today())).toMatchObject({ used: 350, usual: 50, ratio: 1 });
    expect(sumOf(week([0, 0, 0, 0, 0, 100, 50]), today())).toMatchObject({ used: 150, ratio: 1.5 });
    expect(sumOf(week([0, 0, 0, 0, 0, 100, 50], null), today()).ratio).toBeNull();
  });
});

it('한 문장은 하루면 가장 많이 쓴 대화, 한 주면 가장 많이 쓴 날이다', () => {
  expect(saidOf(hours)).toEqual({ kind: 'talk', id: 'a', percent: 70 });
  expect(saidOf({ ...hours, hours: [], talks: [] })).toBeNull();
  expect(saidOf(week([0, 0, 0, 30, 0, 10, 0]))).toEqual({ kind: 'day', at: MIDNIGHT - 3 * DAY, percent: 75 });
});

it('몇 배는 두 자리까지 적는다', () => {
  expect([1.64, 0.5, 12.3].map(timesName)).toEqual(['1.6', '0.5', '12']);
});

it('하루 넘게 못 본 것만 비운 것이고, 날은 바뀐 수로 센다', () => {
  const now = MIDNIGHT + 9 * HOUR;
  expect(awayOf(null, now)).toBeNull();
  expect(awayOf(now - DAY + 1, now)).toBeNull();
  expect(awayOf(MIDNIGHT - HOUR - DAY, now)).toEqual({ since: MIDNIGHT - HOUR - DAY, days: 2 });
});
