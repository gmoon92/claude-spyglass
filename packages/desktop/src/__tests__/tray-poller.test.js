/**
 * tray-poller.test.js — 메뉴 막대 확인 비용(기획 menubar-plan.md "확인 비용", 결정 C 안 확정).
 *
 * 단정:
 *   - 시작하면 /health·/api/status 를 한 번씩 바로 본다.
 *   - /health 60초, /api/status 120초 간격. 창이 닫힌 유휴 상태에서 시간당 추가 요청 90회 이내.
 *   - /health 가 실패하면 5초 뒤 다시, 그 뒤 30 → 60 → 120초로 늘린다. 성공하면 60초로 돌아오고 상태도 곧바로 다시 본다.
 *   - 서버가 응답하지 않는 동안에는 /api/status 를 부르지 않는다.
 *   - 연속 실패 수·마지막 성공 시각을 스냅샷으로 알린다(판정은 tray-state.js).
 *   - 절전(pause) 중에는 아무것도 부르지 않고, 깨어나면(resume) 한 번 바로 본다.
 */

import { describe, expect, it } from 'bun:test';
import { createTrayPoller } from '../main/tray-poller.js';
import { createFakeClock } from './fake-clock.js';

const SEC = 1000;

function setup({ healthOk = () => true } = {}) {
  const clock = createFakeClock(1_000_000);
  const calls = [];
  const snaps = [];
  const poller = createTrayPoller({
    checkHealth: async () => { calls.push(['health', clock.now()]); return healthOk(); },
    checkStatus: async () => { calls.push(['status', clock.now()]); return { overall: 'ok', items: [] }; },
    onUpdate: (s) => snaps.push(s),
    setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
  });
  const count = (kind, from = -Infinity, to = Infinity) => calls.filter(([k, at]) => k === kind && at >= from && at < to).length;
  return { clock, calls, snaps, poller, count };
}

describe('createTrayPoller — 확인 비용', () => {
  it('시작하면 바로 한 번씩 보고, /health 60초·/api/status 120초 간격', async () => {
    const { clock, poller, count } = setup();
    await poller.start();
    expect(count('health')).toBe(1);
    expect(count('status')).toBe(1);
    await clock.advance(120 * SEC);
    expect(count('health')).toBe(3);
    expect(count('status')).toBe(2);
  });

  it('정상 유휴 상태에서 한 시간 요청은 90회 이내(/health 60 + /api/status 30)', async () => {
    const { clock, poller, count } = setup();
    const t0 = clock.now();
    await poller.start();
    await clock.advance(2 * 3600 * SEC);
    const from = t0 + 3600 * SEC, to = t0 + 7200 * SEC;
    expect(count('health', from, to) + count('status', from, to)).toBeLessThanOrEqual(90);
  });

  it('실패하면 5초 → 30 → 60 → 120초, 그동안 /api/status 는 부르지 않는다', async () => {
    let ok = true;
    const { clock, calls, poller, snaps } = setup({ healthOk: () => ok });
    await poller.start();
    ok = false;
    await clock.advance(60 * SEC); // 60초 확인에서 첫 실패
    const t1 = clock.now();
    await clock.advance(5 * SEC + 30 * SEC + 60 * SEC + 120 * SEC + 120 * SEC);
    const healthAt = calls.filter(([k, at]) => k === 'health' && at >= t1 - 1).map(([, at]) => at - t1);
    expect(healthAt).toEqual([0, 5 * SEC, 35 * SEC, 95 * SEC, 215 * SEC, 335 * SEC]);
    expect(calls.filter(([k, at]) => k === 'status' && at > t1 - 60 * SEC)).toHaveLength(0);
    expect(snaps.at(-1).health.consecutiveFailures).toBe(6);
  });

  it('다시 응답하면 연속 실패를 0 으로, 상태를 곧바로 다시 보고 60초 간격으로 돌아온다', async () => {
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
    expect(calls.filter(([k, at]) => k === 'status' && at === t)).toHaveLength(1);
    await clock.advance(60 * SEC);
    expect(calls.filter(([k]) => k === 'health').at(-1)[1]).toBe(t + 60 * SEC);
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
    expect(count('status')).toBeGreaterThanOrEqual(2);
  });

  it('checkNow — 서버를 다시 띄운 직후처럼 바로 다시 본다(예약은 하나만 남는다)', async () => {
    const { clock, poller, count } = setup();
    await poller.start();
    await poller.checkNow();
    expect(count('health')).toBe(2);
    expect(clock.pending()).toBe(2); // health·status 예약 각각 하나
  });
});
