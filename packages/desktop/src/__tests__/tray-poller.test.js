/**
 * tray-poller.test.js — 메뉴 막대 확인 비용(기획 menubar-plan.md 확정 8, C 안).
 *
 * 2·3단계에서 한도·오늘·손볼 세션(세부 확인)이 더해져도 창이 닫힌 유휴 상태 추가 요청은 시간당 90회 이내여야 한다.
 * 그래서 60초마다 "생존 확인" 하나만 보내고, 그 자리를 이렇게 나눠 쓴다:
 *   - /api/status 차례(120초)면 /api/status 가 생존 확인을 겸한다.
 *   - 세부 확인 차례(300초)면 세부 확인(활성 세션·한도·오늘, 활성 세션이 있으면 컨텍스트·연속 실패)을 함께 보낸다.
 *     /api/status 차례와 겹치지 않으면 세부 확인이 그 틱의 생존 확인이다.
 *   - 둘 다 아니면 /health.
 * 단정:
 *   - 시작하면 /health → /api/status → 세부 확인을 한 번씩 바로 본다.
 *   - 60초 틱마다 생존 확인 하나. 유휴 한 시간 HTTP 요청(세부 확인 1회 = 3요청) 90회 이내.
 *   - 실패하면 5초 → 30 → 60 → 120초 뒤 /health 만. 그동안 /api/status·세부 확인은 부르지 않는다.
 *   - 다시 응답하면 연속 실패 0, /api/status·세부 확인을 곧바로 다시 보고 60초 틱으로 돌아온다.
 *   - 절전(pause) 중에는 아무것도 부르지 않고, 깨어나면(resume) 한 번 바로 본다.
 */

import { describe, expect, it } from 'bun:test';
import { createTrayPoller, planTick } from '../main/tray-poller.js';
import { createFakeClock } from './fake-clock.js';

const SEC = 1000;
/** 세부 확인 1회가 유휴 상태에서 보내는 HTTP 요청 수 — 활성 세션·한도·오늘. */
const DETAIL_IDLE_REQUESTS = 3;

function setup({ healthOk = () => true, detailOk = () => true } = {}) {
  const clock = createFakeClock(1_000_000);
  const calls = [];
  const snaps = [];
  const poller = createTrayPoller({
    checkHealth: async () => { calls.push(['health', clock.now()]); return healthOk(); },
    checkStatus: async () => { calls.push(['status', clock.now()]); return healthOk() ? { overall: 'ok', items: [] } : null; },
    checkDetail: async () => { calls.push(['detail', clock.now()]); return healthOk() && detailOk() ? { limits: null } : null; },
    onUpdate: (s) => snaps.push(s),
    setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
  });
  const count = (kind, from = -Infinity, to = Infinity) => calls.filter(([k, at]) => k === kind && at >= from && at < to).length;
  return { clock, calls, snaps, poller, count };
}

describe('planTick — 60초 틱 하나에 무엇을 보낼까', () => {
  const now = 1_000_000;
  it('실패 중이면 /health 만', () => {
    expect(planTick({ now, statusAt: 0, detailAt: 0, failures: 1 })).toEqual(['health']);
  });
  it('/api/status·세부 확인 차례가 아니면 /health', () => {
    expect(planTick({ now, statusAt: now - 60 * SEC, detailAt: now - 60 * SEC, failures: 0 })).toEqual(['health']);
  });
  it('/api/status 차례면 그것이 생존 확인, 세부 확인 차례가 겹치면 뒤에 붙인다', () => {
    expect(planTick({ now, statusAt: now - 120 * SEC, detailAt: now - 60 * SEC, failures: 0 })).toEqual(['status']);
    expect(planTick({ now, statusAt: now - 120 * SEC, detailAt: now - 300 * SEC, failures: 0 })).toEqual(['status', 'detail']);
  });
  it('세부 확인 차례만이면 세부 확인이 생존 확인', () => {
    expect(planTick({ now, statusAt: now - 60 * SEC, detailAt: now - 300 * SEC, failures: 0 })).toEqual(['detail']);
  });
});

describe('createTrayPoller — 확인 비용', () => {
  it('시작하면 /health·/api/status·세부 확인을 바로 한 번씩', async () => {
    const { poller, count } = setup();
    await poller.start();
    expect([count('health'), count('status'), count('detail')]).toEqual([1, 1, 1]);
  });

  it('60초 틱마다 생존 확인 하나 — 120초에 /api/status, 300초에 세부 확인', async () => {
    const { clock, calls, poller } = setup();
    const t0 = clock.now();
    await poller.start();
    await clock.advance(600 * SEC);
    const byTick = new Map();
    for (const [k, at] of calls) if (at > t0) byTick.set((at - t0) / SEC, [...(byTick.get((at - t0) / SEC) ?? []), k]);
    expect([...byTick.entries()]).toEqual([
      [60, ['health']], [120, ['status']], [180, ['health']], [240, ['status']], [300, ['detail']],
      [360, ['status']], [420, ['health']], [480, ['status']], [540, ['health']], [600, ['status', 'detail']],
    ]);
  });

  it('유휴 한 시간 HTTP 요청은 90회 이내(세부 확인 1회 = 3요청)', async () => {
    const { clock, poller, count } = setup();
    const t0 = clock.now();
    await poller.start();
    await clock.advance(2 * 3600 * SEC);
    const from = t0 + 3600 * SEC, to = t0 + 7200 * SEC;
    const requests = count('health', from, to) + count('status', from, to) + DETAIL_IDLE_REQUESTS * count('detail', from, to);
    expect(requests).toBeLessThanOrEqual(90);
    expect(count('health', from, to) + count('status', from, to) + count('detail', from, to)).toBeGreaterThanOrEqual(60 - 6); // 틱마다 생존 확인
  });

  it('실패하면 5초 → 30 → 60 → 120초 /health 만, 그동안 /api/status·세부 확인은 없다', async () => {
    let ok = true;
    const { clock, calls, poller, snaps } = setup({ healthOk: () => ok });
    await poller.start();
    ok = false;
    await clock.advance(60 * SEC); // 60초 틱에서 첫 실패
    const t1 = clock.now();
    await clock.advance(5 * SEC + 30 * SEC + 60 * SEC + 120 * SEC + 120 * SEC);
    const after = calls.filter(([, at]) => at >= t1);
    expect(after.map(([k, at]) => [k, (at - t1) / SEC])).toEqual([
      ['health', 0], ['health', 5], ['health', 35], ['health', 95], ['health', 215], ['health', 335],
    ]);
    expect(snaps.at(-1).health.consecutiveFailures).toBe(6);
  });

  it('/api/status 가 생존 확인일 때 실패해도 실패로 센다(그 뒤로는 /health)', async () => {
    let ok = true;
    const { clock, calls, poller, snaps } = setup({ healthOk: () => ok });
    await poller.start();
    await clock.advance(60 * SEC);
    ok = false;
    await clock.advance(60 * SEC); // 120초 = /api/status 차례
    expect(calls.at(-1)[0]).toBe('status');
    expect(snaps.at(-1).health.consecutiveFailures).toBe(1);
    await clock.advance(5 * SEC);
    expect(calls.at(-1)[0]).toBe('health');
  });

  it('다시 응답하면 연속 실패 0, /api/status·세부 확인을 곧바로, 그 뒤 60초 틱', async () => {
    let ok = true;
    const { clock, calls, poller, snaps } = setup({ healthOk: () => ok });
    await poller.start();
    ok = false;
    await clock.advance(60 * SEC + 5 * SEC); // 실패 2번
    expect(snaps.at(-1).health.consecutiveFailures).toBe(2);
    ok = true;
    await clock.advance(30 * SEC);
    const t = clock.now();
    expect(snaps.at(-1).health).toEqual({ lastOkAt: t, consecutiveFailures: 0 });
    expect(calls.filter(([, at]) => at === t).map(([k]) => k)).toEqual(['health', 'status', 'detail']);
    await clock.advance(60 * SEC);
    expect(calls.at(-1)).toEqual(['health', t + 60 * SEC]);
  });

  it('세부 확인만 실패(서버는 살아 있음)하면 이전 값을 두고 실패로 세지 않는다 — 생존 확인이 /api/status 일 때', async () => {
    let detail = true;
    const { clock, poller, snaps } = setup({ detailOk: () => detail });
    await poller.start();
    await clock.advance(300 * SEC); // 300초 = 세부 확인이 생존 확인(성공)
    const first = snaps.at(-1).detail;
    detail = false;
    await clock.advance(300 * SEC); // 600초 = status + detail(세부만 실패)
    expect(snaps.at(-1).health.consecutiveFailures).toBe(0);
    expect(snaps.at(-1).detail).toBe(first);
  });

  it('절전 중에는 부르지 않고, 깨어나면 한 번 바로 본다', async () => {
    const { clock, poller, count } = setup();
    await poller.start();
    poller.pause();
    const before = count('health');
    await clock.advance(3600 * SEC);
    expect(count('health')).toBe(before);
    expect(clock.pending()).toBe(0);
    await poller.resume();
    expect(count('health')).toBe(before + 1);
    expect(count('detail')).toBe(2);
  });

  it('checkNow — 서버를 다시 띄운 직후처럼 바로 다시 본다(틱 예약은 하나만 남는다)', async () => {
    const { clock, poller, count } = setup();
    await poller.start();
    await poller.checkNow();
    expect(count('health')).toBe(2);
    expect(clock.pending()).toBe(1);
  });
});
