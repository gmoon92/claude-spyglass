/** limit-days.test.ts — 7일 한도가 차 온 길을 날마다의 높이로. 값은 모두 지어냈다(시험의 지역은 UTC). */
import { describe, expect, it } from 'vitest';
import type { LimitWeek, WeekLimit } from '@spyglass/types';
import { lastTime, limitDays, thisTime } from '../limit-days';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 월요일 10시에 0 에서 시작해 다음 월요일 10시에 다시 0. */
const SINCE = Date.UTC(2026, 9, 5, 10);
const NOW = SINCE + 4 * DAY + 2 * HOUR;
const limit = (more: Partial<WeekLimit> = {}): WeekLimit => ({
  used_percentage: 47, elapsed_percentage: 58, resets_at: SINCE + 7 * DAY, refilled_at: null, observed_at: NOW, stale: false, ...more,
});
const path = (points: LimitWeek['points'], since = SINCE): LimitWeek => ({ since, resets_at: since + 7 * DAY, points, last: null });
const used = (...args: Parameters<typeof limitDays>) => limitDays(...args).map((d) => d.used);

describe('날마다 그날까지 찬 높이', () => {
  it('안 쓴 날은 앞의 높이로 잇고, 오늘은 지금 값이고, 올 날은 비운다', () => {
    const points = [{ at: SINCE + HOUR, used: 5 }, { at: SINCE + 3 * HOUR, used: 12 }, { at: SINCE + 3 * DAY, used: 30 }];
    expect(used(path(points), limit(), NOW)).toEqual([12, 12, 12, 30, 47, null, null, null]);
  });
  it('처음 본 날보다 앞은 0 이 아니라 비운다', () => {
    expect(used(path([{ at: SINCE + 2 * DAY, used: 20 }]), limit(), NOW)).toEqual([null, null, 20, 20, 47, null, null, null]);
  });
  it('길을 아직 못 읽었거나 앞 창의 길이면 오늘만 안다', () => {
    const only = [null, null, null, null, 47, null, null, null];
    expect(used(null, limit(), NOW)).toEqual(only);
    expect(used(path([{ at: SINCE - DAY, used: 90 }], SINCE - 7 * DAY), limit(), NOW)).toEqual(only);
  });
  it('다시 0 이 된 뒤 아직 안 썼으면 그때부터 이레를 그리고 오늘은 0 이다', () => {
    const days = limitDays(null, limit({ used_percentage: null, elapsed_percentage: null, resets_at: null, refilled_at: SINCE }), SINCE + HOUR);
    expect(days.map((d) => d.used)).toEqual([0, null, null, null, null, null, null, null]);
    expect(days[0].today).toBe(true);
  });
  it('언제 시작했는지 모르면 그리지 않는다', () => {
    expect(limitDays(null, limit({ resets_at: null }), NOW)).toEqual([]);
  });
});

describe('이번 창의 길', () => {
  const days = limitDays(null, limit(), NOW);
  it('처음 본 때부터 지금 값까지 잇고, 올 날은 그리지 않는다', () => {
    const got = thisTime(path([{ at: SINCE + 14 * HOUR, used: 10 }, { at: SINCE + 2 * DAY, used: 30 }]), days, SINCE, 47, NOW)!;
    expect(got.road!.path).toBe('M12.5 90H30.21V70H56.25V53');
    expect(got.here).toEqual({ x: 56.25, used: 47 });
  });
  it('이 창에서 본 것이 없으면 지금 자리만 안다', () => {
    expect(thisTime(null, days, SINCE, 47, NOW)).toEqual({ road: null, here: { x: 56.25, used: 47 } });
    expect(thisTime(path([{ at: SINCE - DAY, used: 90 }], SINCE - 7 * DAY), days, SINCE, 47, NOW)!.road).toBeNull();
  });
});

describe('앞 창의 길', () => {
  const days = limitDays(null, limit(), NOW);
  const given = (points: LimitWeek['points'], since = SINCE - 7 * DAY): LimitWeek => ({ ...path([]), last: { since, points } });
  const BEFORE = SINCE - 7 * DAY;

  it('시작한 때를 맞춰 놓고, 이맘때의 값과 끝을 준다', () => {
    // 여드레에 걸친 그림이라 하루가 12.5 다. 시작한 월요일 10시는 그 안의 5.21.
    const got = lastTime(given([{ at: BEFORE + 14 * HOUR, used: 10 }, { at: BEFORE + 4 * DAY, used: 52 }, { at: BEFORE + 6 * DAY + 14 * HOUR, used: 74 }]), days, SINCE, NOW)!;
    expect(got.path).toBe('M12.5 90H55.21V48H87.5V26');
    expect(got.area).toBe(`${got.path}V100H12.5Z`);
    expect([got.then, got.end]).toEqual([52, { x: 87.5, used: 74 }]);
    expect(got.at(12.5)).toBe(BEFORE + 14 * HOUR);
  });
  it('그때의 기록이 없으면 글만 없다', () => {
    const got = lastTime(given([{ at: BEFORE + 5 * DAY, used: 60 }]), days, SINCE, NOW)!;
    expect([got.then, got.end.used]).toEqual([null, 60]);
  });
  it('앞 창이 없거나, 막 다시 시작해 다른 창의 답이 오면 그리지 않는다', () => {
    expect(lastTime(path([]), days, SINCE, NOW)).toBeNull();
    expect(lastTime(null, days, SINCE, NOW)).toBeNull();
    expect(lastTime({ ...given([{ at: BEFORE, used: 1 }]), since: BEFORE }, days, SINCE, NOW)).toBeNull();
  });
});
