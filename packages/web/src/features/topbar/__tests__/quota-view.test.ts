/**
 * quota-view.test.ts — 상단 줄 한도 칸(주 화면 v4 T-2 · F04 · 6-1①~⑨)
 *
 * 데이터: GET /api/usage/limits(서버가 리셋 지난 창을 이미 뺀다). 판정은 헤더 status 그대로 — 우리 문턱 없음(기획 확정 4).
 * 단정:
 *  - 칸이 없음: 구독 아님(state none)·관측 없음(unknown)·두 창 모두 없음(대응표 absent·unread — 한도 헤더 실패는 상단 줄에 안 띄움, F11).
 *  - 정상(회색): 5시간 값(없으면 주간). 경고: 막힌 쪽 창(헤더 status 가 난 쪽, 같으면 representative_claim). 막힘: "한도 도달", 값 없음.
 *  - 다시 차는 시각: 오늘이면 15:40, 내일이면 "내일 09:00", 그 뒤면 요일과 시각(개발 문서 6-2).
 *  - 관측이 15분을 넘으면 "○분 전"(관측 지남) — 값은 두되 "적어도 62%" 로 적는다(끊긴 동안에도 마지막 수신값, 대응표 6-1⑨).
 *  - 팝오버 줄: 5시간 · 주간, 막힌 쪽만 색. 값이 없는 창은 서버 window_state 로 가른다(5.0.0 검증 #7):
 *    reset(리셋이 지나 다음 응답 때 새 값) → "다시 참" 줄 · absent(이 한도가 없는 계정) → 줄 없음 · 옛 서버(모름) → "정보 없음".
 *    앱이 값을 들고 있는 동안 리셋 시각이 지난 창도 "다시 참"(지난 사용률을 보이지 않는다).
 */
import { describe, it, expect } from 'vitest';
import { readQuota, readStatusLimits, quotaChip, resetLabel, STALE_MS } from '../quota-view';

const NOW = new Date(2026, 11, 11, 10, 42).getTime(); // 금요일
const at = (d: number, h: number, m: number): number => new Date(2026, 11, d, h, m).getTime();
const t = (k: string, v?: Record<string, unknown>): string => (v ? `${k}${JSON.stringify(v)}` : k);

function limits(over: Record<string, unknown> = {}) {
  return {
    state: 'ok', observed_at: NOW - 2 * 60000, status: 'allowed', representative_claim: 'five_hour',
    five_hour: { used_percentage: 62, resets_at: at(11, 15, 40), status: 'allowed' },
    seven_day: { used_percentage: 41, resets_at: at(14, 9, 0), status: 'allowed' },
    ...over,
  };
}

describe('readQuota — 응답 읽기', () => {
  it('구독 아님·관측 없음·두 창 없음이면 null(칸 없음)', () => {
    expect(readQuota(limits({ state: 'none', five_hour: null, seven_day: null }))).toBeNull();
    expect(readQuota(limits({ state: 'unknown' }))).toBeNull();
    expect(readQuota(limits({ five_hour: null, seven_day: null }))).toBeNull();
    expect(readQuota(null)).toBeNull();
  });
  it('경고·막힘은 헤더 status 로만, 막힌 쪽 창', () => {
    expect(readQuota(limits())).toMatchObject({ reason: 'ok', bind: null });
    expect(readQuota(limits({ seven_day: { used_percentage: 99, resets_at: at(14, 9, 0), status: 'allowed_warning' } }))).toMatchObject({ reason: 'warning', bind: 'week' });
    expect(readQuota(limits({ five_hour: { used_percentage: 100, resets_at: at(11, 15, 40), status: 'rejected' }, seven_day: { used_percentage: 90, resets_at: at(14, 9, 0), status: 'allowed_warning' } }))).toMatchObject({ reason: 'rejected', bind: 'five' });
    // 사용률이 높아도 헤더가 allowed 면 정상(우리 문턱 없음)
    expect(readQuota(limits({ seven_day: { used_percentage: 99, resets_at: at(14, 9, 0), status: 'allowed' } }))).toMatchObject({ reason: 'ok' });
  });
});

describe('resetLabel — 다시 차는 시각', () => {
  it('오늘 15:40 · 내일 09:00 · 그 뒤는 요일', () => {
    expect(resetLabel(at(11, 15, 40), NOW, 'ko', t)).toBe('15:40');
    expect(resetLabel(at(12, 9, 0), NOW, 'ko', t)).toBe('ui:quota.tomorrow{"time":"09:00"}');
    expect(resetLabel(at(14, 9, 0), NOW, 'en', t).replace(/\s/g, ' ')).toBe('ui:quota.weekday-time{"weekday":"Mon","time":"9:00 AM"}');
  });
});

describe('quotaChip — 칸 한 개', () => {
  const chip = (over = {}, now = NOW) => quotaChip(readQuota(limits(over))!, now, 'ko', t);
  it('정상 — 회색, 5시간 62%, 15:40', () => {
    expect(chip()).toMatchObject({ tone: 'neutral', icon: 'gauge', name: 'ui:quota.five', value: '62%', reset: '15:40', stale: null });
  });
  it('이 속도면 다 쓰는 시각 — 서버가 준 때만, 지났거나 관측이 오래되면 뺀다', () => {
    const full = { five_hour_full_at: at(11, 14, 10) };
    expect(chip(full).forecast).toBe('ui:quota.forecast{"at":"14:10"}');
    expect(chip().forecast).toBeNull();
    expect(chip(full, at(11, 14, 10)).forecast).toBeNull();
    expect(chip({ ...full, observed_at: NOW - STALE_MS - 1 }).forecast).toBeNull();
    // 상단 줄은 /api/status 의 limits 항목으로 읽는다
    const fromStatus = readStatusLimits({ reason: 'ok', detail: { ...limits(full), count_429_1h: 0, last_429_at: null } })!;
    expect(quotaChip(fromStatus, NOW, 'ko', t).forecast).toBe('ui:quota.forecast{"at":"14:10"}');
  });
  it('5시간 값이 없으면 주간', () => {
    expect(chip({ five_hour: null })).toMatchObject({ name: 'ui:quota.week', value: '41%' });
  });
  it('경고 — 막힌 쪽(주간) 99%, 노랑', () => {
    expect(chip({ seven_day: { used_percentage: 99.4, resets_at: at(14, 9, 0), status: 'allowed_warning' } }))
      .toMatchObject({ tone: 'warning', icon: 'warn', name: 'ui:quota.week', value: '99%', reset: 'ui:quota.weekday-time{"weekday":"월","time":"09:00"}' });
  });
  it('막힘 — "한도 도달", 값 없음, 빨강', () => {
    expect(chip({ five_hour: { used_percentage: 100, resets_at: at(11, 15, 40), status: 'rejected' } }))
      .toMatchObject({ tone: 'danger', icon: 'error', name: 'ui:quota.rejected', value: null, reset: '15:40' });
  });
  it('두 출처의 값이 5%p 넘게 다르면 둘을 함께 준다 — 한쪽이 지난 관측이면 아니다', () => {
    const src = (ago: number, week: number) => ({ observed_at: NOW - ago * 60000, five_hour: null, seven_day: { used_percentage: week, resets_at: at(14, 9, 0) } });
    const differ = (s: object, p: object) => chip({ source: 'statusline', sources: { statusline: s, proxy: p } });
    expect(differ(src(1, 80), src(14, 38))).toMatchObject({ source: 'statusline', differ: ['ui:quota.differ{"name":"ui:quota.week","statusline":80,"proxy":38}'] });
    expect(differ(src(1, 80), src(16, 38)).differ).toEqual([]);
    expect(differ(src(16, 80), src(1, 38)).differ).toEqual([]);
    expect(differ(src(1, 80), src(1, 75)).differ).toEqual([]);
    expect(chip()).toMatchObject({ source: 'proxy', differ: [] });
    const item = readStatusLimits({ reason: 'ok', detail: { ...limits(), source: 'statusline', sources: { statusline: src(1, 80), proxy: src(1, 38) } } })!;
    expect(quotaChip(item, NOW, 'ko', t)).toMatchObject({ source: 'statusline', differ: [expect.stringContaining('80')] });
  });
  it('관측이 15분을 넘으면 "○분 전" 을 붙이고 값은 하한으로 적는다', () => {
    expect(STALE_MS).toBe(15 * 60000);
    expect(chip({ observed_at: NOW - 20 * 60000 })).toMatchObject({
      value: 'ui:quota.at-least{"pct":62}', stale: 'ui:quota.stale{"n":20}',
      rows: [{ pct: 62, value: 'ui:quota.at-least{"pct":62}' }, { pct: 41, value: 'ui:quota.at-least{"pct":41}' }],
    });
    expect(chip({ observed_at: NOW - 14 * 60000 }).stale).toBeNull();
  });
  it('팝오버 줄 — 5시간·주간, 값 없는 창은 null, 막힌 쪽만 색', () => {
    const c = chip({ five_hour: null, seven_day: { used_percentage: 99, resets_at: at(14, 9, 0), status: 'allowed_warning' } });
    expect(c.rows).toEqual([
      { name: 'ui:quota.five', pct: null, value: null, tone: 'neutral', reset: null, empty: 'no-value', refilledAt: null },
      { name: 'ui:quota.week', pct: 99, value: '99%', tone: 'warning', reset: 'ui:quota.weekday-time{"weekday":"월","time":"09:00"}', empty: null, refilledAt: null },
    ]);
  });
  it('#7 리셋이 지난 창(reset)은 "다시 참" 줄, 이 한도가 없는 창(absent)은 줄을 뺀다', () => {
    const reset = chip({ five_hour: null, window_state: { five_hour: 'reset', seven_day: 'ok' }, refilled_at: { five_hour: at(11, 9, 30), seven_day: null } });
    expect(reset.rows.map((r) => [r.name, r.empty, r.refilledAt])).toEqual([['ui:quota.five', 'refilled', '09:30'], ['ui:quota.week', null, null]]);
    // 옛 응답(refilled_at 없음)이면 시각 없이
    expect(chip({ five_hour: null, window_state: { five_hour: 'reset', seven_day: 'ok' } }).rows[0].refilledAt).toBeNull();
    const absent = chip({ five_hour: null, window_state: { five_hour: 'absent', seven_day: 'ok' } });
    expect(absent.rows.map((r) => r.name)).toEqual(['ui:quota.week']);
    expect(absent).toMatchObject({ name: 'ui:quota.week', value: '41%' });
  });
  it('들고 있는 동안 리셋 시각이 지난 창도 "다시 참" — 지난 사용률을 보이지 않는다', () => {
    const c = chip({ five_hour: { used_percentage: 62, resets_at: NOW - 60000, status: 'allowed' } });
    expect(c.rows[0]).toMatchObject({ name: 'ui:quota.five', pct: null, empty: 'refilled', reset: null, refilledAt: '10:41' });
    // 칸은 값이 살아 있는 주간으로
    expect(c).toMatchObject({ name: 'ui:quota.week', value: '41%' });
  });
});

describe('5.1 C6 대조 차이(디자이너 4, 09-51-c4-c6.md)', () => {
  const chip = (over: Record<string, unknown>) => quotaChip(readQuota(limits(over))!, NOW, 'ko', t);
  it('Q1 두 창이 다 리셋 지나면 칸을 남기고 "다시 참", 팝오버 두 줄 다 "다시 참"', () => {
    const both = { five_hour: null, seven_day: null, window_state: { five_hour: 'reset', seven_day: 'reset' }, refilled_at: { five_hour: at(11, 9, 30), seven_day: at(11, 8, 0) } };
    expect(readQuota(limits(both))).not.toBeNull();
    const c = chip(both);
    expect(c).toMatchObject({ tone: 'neutral', name: 'ui:quota.five', value: 'ui:quota.refilled', reset: null, refilledAt: '09:30' });
    expect(c.rows.map((r) => r.empty)).toEqual(['refilled', 'refilled']);
    // 하나는 리셋 지남·하나는 없는 한도여도 칸은 남는다
    expect(chip({ five_hour: null, seven_day: null, window_state: { five_hour: 'absent', seven_day: 'reset' } })).toMatchObject({ name: 'ui:quota.week', value: 'ui:quota.refilled', refilledAt: null });
    // 둘 다 없는 한도·옛 서버(이유 모름)면 지금처럼 칸 없음
    expect(readQuota(limits({ five_hour: null, seven_day: null, window_state: { five_hour: 'absent', seven_day: 'absent' } }))).toBeNull();
  });
  it('Q1 들고 있는 두 창이 다 리셋 시각을 지나도 지난 사용률 대신 "다시 참"', () => {
    const c = chip({ five_hour: { used_percentage: 62, resets_at: NOW - 60000, status: 'allowed' }, seven_day: { used_percentage: 41, resets_at: NOW - 120000, status: 'allowed' } });
    expect(c).toMatchObject({ value: 'ui:quota.refilled', reset: null });
  });
  it('Q2 5시간 줄이 없으면 출처 툴팁의 5시간 문장을 뺀다', () => {
    expect(chip({}).fiveListed).toBe(true);
    expect(chip({ five_hour: null, window_state: { five_hour: 'absent', seven_day: 'ok' } }).fiveListed).toBe(false);
  });
});

describe('readStatusLimits — 서버 한도 판정(F04 /api/status limits)', () => {
  const item = (reason: string, detail: Record<string, unknown> = {}) => ({
    reason,
    detail: {
      five_hour: { used_percentage: 62, resets_at: at(11, 15, 40), status: 'allowed' },
      seven_day: { used_percentage: 41, resets_at: at(14, 9, 0), status: 'allowed' },
      observed_at: NOW - 60000, count_429_1h: 0, last_429_at: null, ...detail,
    },
  });
  it('서버 reason 을 그대로 — 요청 거절이면 429 횟수·마지막 시각을 싣는다', () => {
    expect(readStatusLimits(item('ok'))).toMatchObject({ reason: 'ok', count429: 0 });
    // 결정 A — 한도 칸 판정은 헤더 status(여기선 둘 다 allowed → ok), 429 횟수·마지막 시각은 남긴다
    expect(readStatusLimits(item('throttled', { count_429_1h: 3, last_429_at: NOW - 60000 }))).toMatchObject({ reason: 'ok', count429: 3, last429At: NOW - 60000 });
    expect(readStatusLimits(item('warning', { seven_day: { used_percentage: 99, resets_at: at(14, 9, 0), status: 'allowed_warning' } }))).toMatchObject({ reason: 'warning', bind: 'week' });
  });
  it('detail.window_state 를 그대로 읽는다(#7)', () => {
    const q = readStatusLimits(item('ok', { five_hour: null, window_state: { five_hour: 'absent', seven_day: 'ok' } }))!;
    expect(quotaChip(q, NOW, 'ko', t).rows.map((r) => r.name)).toEqual(['ui:quota.week']);
  });
  it('Q3 서버 판정이면 요청 거절 횟수는 늘 숫자(값이 빠져도 0) — 같은 조건이면 같은 줄', () => {
    const { count_429_1h: _c, ...noCount } = item('ok').detail;
    expect(readStatusLimits({ reason: 'ok', detail: noCount })!.count429).toBe(0);
    expect(readStatusLimits(item('ok', { five_hour: null, window_state: { five_hour: 'absent', seven_day: 'ok' } }))!.count429).toBe(0);
  });
  it('값 없음(no-data)·창이 모두 없음이면 null', () => {
    expect(readStatusLimits(item('no-data'))).toBeNull();
    expect(readStatusLimits(item('ok', { five_hour: null, seven_day: null }))).toBeNull();
  });
  it('요청 거절이어도 칸은 회색(429 는 한도 도달이 아니다 — CON-009)', () => {
    const c = quotaChip(readStatusLimits(item('throttled', { count_429_1h: 3 }))!, NOW, 'ko', t);
    expect(c.tone).toBe('neutral');
  });
});

describe('한도 칸 색은 헤더 판정만(기획자 대장 결정 A msg_f58d4f588a49)', () => {
  const item = (reason: string, seven: Record<string, unknown>) => ({
    reason,
    detail: { five_hour: { used_percentage: 62, resets_at: at(11, 15, 40), status: 'allowed' }, seven_day: { used_percentage: 99, resets_at: at(14, 9, 0), ...seven }, observed_at: NOW - 60000, count_429_1h: 3, last_429_at: NOW - 60000 },
  });
  it('서버 reason 이 throttled 여도 창이 allowed_warning 이면 주의 색 — 429 횟수는 남는다', () => {
    const q = readStatusLimits(item('throttled', { status: 'allowed_warning' }))!;
    expect(q).toMatchObject({ reason: 'warning', bind: 'week', count429: 3 });
    expect(quotaChip(q, NOW, 'ko', t).tone).toBe('warning');
  });
  it('throttled + 창 rejected 면 오류 색, 창이 모두 allowed 면 회색', () => {
    expect(readStatusLimits(item('throttled', { status: 'rejected' }))!.reason).toBe('rejected');
    expect(quotaChip(readStatusLimits(item('throttled', { status: 'allowed' }))!, NOW, 'ko', t).tone).toBe('neutral');
  });
});

