import { describe, expect, it } from 'bun:test';
import { weekLimitOf } from '../picture';

const DAY = 86_400_000;
const NOW = 1_000_000_000_000;
const base = { observed_at: NOW - 60_000, stale: false, seven_day: null, refilled_at: null };

describe('weekLimitOf', () => {
  it('한 주가 지난 %는 다시 차는 시각에서 센다', () => {
    expect(weekLimitOf({ ...base, seven_day: { used_percentage: 40, resets_at: NOW + 1.75 * DAY } }, NOW))
      .toEqual({ used_percentage: 40, elapsed_percentage: 75, resets_at: NOW + 1.75 * DAY, refilled_at: null, observed_at: NOW - 60_000, stale: false });
  });

  it('다시 찼으면 그 시각만 있고, 한도가 없으면 null 이다', () => {
    expect(weekLimitOf({ ...base, refilled_at: { seven_day: NOW - 5 } }, NOW)).toMatchObject({ used_percentage: null, elapsed_percentage: null, refilled_at: NOW - 5 });
    expect(weekLimitOf(base, NOW)).toBeNull();
  });
});
