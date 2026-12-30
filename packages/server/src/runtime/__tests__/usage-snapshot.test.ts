/**
 * 상태 줄이 남긴 사용률 — 쉬는 세션이 옛 값을 새 시각으로 다시 써도 속지 않고, 프록시 값과 창마다 합친다.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { UsageLimits } from '@spyglass/storage';
import { mergeUsageLimits, refreshUsageSnapshot, rememberSnapshot, startUsageSnapshot, stopUsageSnapshot, type SeenUsage } from '../usage-snapshot';

const NOW = Date.UTC(2026, 11, 28, 6, 0);
const MIN = 60_000;
const H = 60 * MIN;
const FIVE = NOW + 2 * H;
const WEEK = NOW + 50 * H;
const EMPTY: SeenUsage = { five_hour: null, seven_day: null };

const snap = (at: number, five: [number, number] | null, week: [number, number] | null): string => {
  const w = (x: [number, number] | null) => ({ used_percentage: x?.[0] ?? null, resets_at: x ? new Date(x[1]).toISOString() : null });
  return JSON.stringify({ updated_at: new Date(at).toISOString(), five_hour: w(five), seven_day: w(week) });
};
const proxy = (at: number, week: number, over: Partial<UsageLimits> = {}): UsageLimits => ({
  state: 'ok', observed_at: at, stale: NOW - at > 15 * MIN, status: 'allowed', representative_claim: 'seven_day',
  five_hour: null, seven_day: { used_percentage: week, resets_at: WEEK, status: 'allowed' },
  window_state: { five_hour: 'absent', seven_day: 'ok' }, refilled_at: { five_hour: null, seven_day: null }, five_hour_full_at: null, ...over,
});

describe('rememberSnapshot — 파일을 이어서 읽을 때', () => {
  test('쉬는 세션이 옛 값을 새 시각으로 다시 쓰면 큰 값과 그 값이 처음 보인 시각을 지킨다', () => {
    let seen = rememberSnapshot(EMPTY, snap(NOW - 20 * MIN, [60, FIVE], [80, WEEK]), NOW);
    seen = rememberSnapshot(seen, snap(NOW - MIN, [10, FIVE], [38, WEEK + 900]), NOW);
    expect(seen.seven_day).toEqual({ used_percentage: 80, resets_at: WEEK, observed_at: NOW - 20 * MIN });
    expect(seen.five_hour?.used_percentage).toBe(60);
    seen = rememberSnapshot(seen, snap(NOW, [60, FIVE], [80, WEEK]), NOW); // 같은 값을 다시 써도 새 관측이 아니다
    expect(seen.seven_day?.observed_at).toBe(NOW - 20 * MIN);
    seen = rememberSnapshot(seen, snap(NOW, [60, FIVE], [81, WEEK]), NOW);
    expect(seen.seven_day).toMatchObject({ used_percentage: 81, observed_at: NOW });
  });

  test('리셋이 더 뒤면 새 창이라 작은 값으로 바뀌고, 앞 창의 값은 다시 들어오지 못한다', () => {
    let seen = rememberSnapshot(EMPTY, snap(NOW, [90, NOW + MIN * 5], null), NOW);
    seen = rememberSnapshot(seen, snap(NOW, [3, NOW + 5 * H], null), NOW);
    expect(seen.five_hour?.used_percentage).toBe(3);
    seen = rememberSnapshot(seen, snap(NOW, [90, NOW + MIN * 5], null), NOW);
    expect(seen.five_hour?.used_percentage).toBe(3);
  });

  test('이미 지난 창과 모양이 틀린 값은 버린다', () => {
    expect(rememberSnapshot(EMPTY, snap(NOW, [90, NOW - 1], null), NOW)).toEqual(EMPTY);
    expect(rememberSnapshot(EMPTY, 'null', NOW)).toEqual(EMPTY);
    expect(rememberSnapshot(EMPTY, JSON.stringify({ five_hour: { used_percentage: 5, resets_at: new Date(FIVE).toISOString() } }), NOW)).toEqual(EMPTY);
  });
});

describe('mergeUsageLimits', () => {
  const seen = (at: number, week: number, resetsAt = WEEK): SeenUsage =>
    ({ five_hour: null, seven_day: { used_percentage: week, resets_at: resetsAt, observed_at: at } });

  test('본 것이 없으면 프록시 값 그대로다', () => {
    const p = proxy(NOW - MIN, 38);
    expect(mergeUsageLimits(p, EMPTY, NOW)).toMatchObject({ ...p, source: 'proxy' });
    expect(mergeUsageLimits(null, EMPTY, NOW)).toMatchObject({ state: 'unknown', source: null });
  });

  test('다 쓰는 시각은 5시간 창을 프록시 값으로 보일 때만 준다', () => {
    const p = proxy(NOW - MIN, 38, { five_hour: { used_percentage: 15, resets_at: FIVE, status: 'allowed' }, five_hour_full_at: NOW + H });
    const five = (pct: number): SeenUsage => ({ five_hour: { used_percentage: pct, resets_at: FIVE, observed_at: NOW }, seven_day: null });
    expect(mergeUsageLimits(p, EMPTY, NOW).five_hour_full_at).toBe(NOW + H);
    expect(mergeUsageLimits(p, five(15), NOW).five_hour_full_at).toBe(NOW + H);
    expect(mergeUsageLimits(p, five(96), NOW).five_hour_full_at).toBeNull();
  });

  test('프록시가 옛 값에 멈췄으면 상태 줄 값·시각을 쓴다', () => {
    const m = mergeUsageLimits(proxy(NOW - 11 * H, 38), seen(NOW - MIN, 80), NOW);
    expect(m.seven_day).toEqual({ used_percentage: 80, resets_at: WEEK, status: null });
    expect(m).toMatchObject({ state: 'ok', source: 'statusline', observed_at: NOW - MIN, stale: false, window_state: { five_hour: 'absent', seven_day: 'ok' } });
    expect(m.sources.proxy?.seven_day?.used_percentage).toBe(38);
  });

  test('상태 줄 값이 더 작으면 프록시 값을 쓰고, 시각이 새것이어도 속지 않는다', () => {
    const m = mergeUsageLimits(proxy(NOW - 20 * MIN, 80), seen(NOW - MIN, 38), NOW);
    expect(m).toMatchObject({ source: 'proxy', observed_at: NOW - 20 * MIN, stale: true });
    expect(m.seven_day?.used_percentage).toBe(80);
    expect(m.sources.statusline?.seven_day?.used_percentage).toBe(38);
  });

  test('반올림만 다르면 방금 온 프록시 관측을 쓴다', () => {
    expect(mergeUsageLimits(proxy(NOW - MIN, 79.6), seen(NOW - 30 * MIN, 80), NOW)).toMatchObject({ source: 'proxy', stale: false });
  });

  test('둘 다 15분을 넘었으면 stale 이다', () => {
    expect(mergeUsageLimits(proxy(NOW - 11 * H, 38), seen(NOW - 16 * MIN, 80), NOW).stale).toBe(true);
  });

  test('같은 창에서 난 경고는 남기고, 다른 창의 경고는 옮기지 않는다', () => {
    const warned = proxy(NOW - H, 76, { seven_day: { used_percentage: 76, resets_at: WEEK, status: 'allowed_warning' } });
    expect(mergeUsageLimits(warned, seen(NOW, 80), NOW).seven_day?.status).toBe('allowed_warning');
    expect(mergeUsageLimits(warned, seen(NOW, 2, WEEK + 168 * H), NOW).seven_day).toEqual({ used_percentage: 2, resets_at: WEEK + 168 * H, status: null });
  });

  test('프록시 관측이 없어도 상태 줄 값만으로 답하고, 리셋이 지나면 다시 참이다', () => {
    expect(mergeUsageLimits(null, seen(NOW, 80), NOW)).toMatchObject({ state: 'ok', source: 'statusline', window_state: { five_hour: 'absent', seven_day: 'ok' } });
    const after = mergeUsageLimits(null, seen(NOW, 80), WEEK + 1);
    expect(after).toMatchObject({ state: 'ok', seven_day: null, observed_at: NOW, stale: true, window_state: { five_hour: 'absent', seven_day: 'reset' }, refilled_at: { seven_day: WEEK } });
    expect(after.sources.statusline).toBeNull();
  });
});

describe('refreshUsageSnapshot — 파일', () => {
  let home: string;
  let path: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'spyglass-usage-snapshot-'));
    path = join(home, 'usage-snapshot.json');
    startUsageSnapshot(path);
  });
  afterEach(() => {
    stopUsageSnapshot();
    rmSync(home, { recursive: true, force: true });
  });

  test('없으면 빈 값이고, 생기면 읽고, 사라져도 본 값을 지킨다', async () => {
    expect(await refreshUsageSnapshot(NOW)).toEqual(EMPTY);
    writeFileSync(path, snap(NOW, null, [80, WEEK]));
    expect((await refreshUsageSnapshot(NOW)).seven_day?.used_percentage).toBe(80);
    unlinkSync(path);
    expect((await refreshUsageSnapshot(NOW)).seven_day?.used_percentage).toBe(80);
  });

  test('켜지 않으면 파일이 있어도 읽지 않는다', async () => {
    writeFileSync(path, snap(NOW, null, [80, WEEK]));
    stopUsageSnapshot();
    expect(await refreshUsageSnapshot(NOW)).toEqual(EMPTY);
  });

  test('반쯤 쓰인 파일은 본 값을 지키고, 고친 시각이 같아도 다 쓰인 뒤에 다시 읽는다', async () => {
    const at = new Date(NOW);
    const put = (text: string): void => { writeFileSync(path, text); utimesSync(path, at, at); };
    put(snap(NOW, null, [80, WEEK]).slice(0, 60));
    expect(await refreshUsageSnapshot(NOW)).toEqual(EMPTY);
    put(snap(NOW, null, [80, WEEK]));
    expect((await refreshUsageSnapshot(NOW)).seven_day?.used_percentage).toBe(80);
    put(snap(NOW, null, [99, WEEK])); // 고친 시각이 그대로면 열지 않는다
    expect((await refreshUsageSnapshot(NOW)).seven_day?.used_percentage).toBe(80);
  });
});
