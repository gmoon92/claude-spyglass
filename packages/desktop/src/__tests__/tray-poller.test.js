/**
 * tray-poller.test.js — 메뉴 막대가 서버를 확인하는 주기.
 *
 * 물음이 서면 1분 안에 아이콘이 바뀌어야 하므로 60초마다 /api/now, 120초마다 /api/status 를 묻는다. 한 시간 90번.
 */
import { describe, expect, it } from 'bun:test';
import { createTrayPoller, planTick } from '../main/tray-poller.js';
import { createFakeClock } from './fake-clock.js';

const SEC = 1000;
function setup({ healthOk = () => true, statusOk = () => true } = {}) {
  const clock = createFakeClock(1_000_000);
  const calls = [];
  const snaps = [];
  const poller = createTrayPoller({
    checkHealth: async () => { calls.push(['health', clock.now()]); return healthOk(); },
    readNow: async () => { calls.push(['now', clock.now()]); return healthOk() ? { waiting: [], running: [] } : null; },
    checkStatus: async () => { calls.push(['status', clock.now()]); return healthOk() && statusOk() ? { overall: 'ok', items: [] } : null; },
    onUpdate: (s) => snaps.push(s),
    setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
  });
  const count = (kind, from = -Infinity, to = Infinity) => calls.filter(([k, at]) => k === kind && at >= from && at < to).length;
  return { clock, calls, snaps, poller, count };
}

describe('planTick — 이번 틱에 보낼 것', () => {
  const now = 1_000_000;
  it('늘 /api/now 를 묻고, 120초가 지났으면 /api/status 를 뒤에 붙인다', () => {
    expect(planTick({ now, statusAt: now - 60 * SEC, failures: 0 })).toEqual(['now']);
    expect(planTick({ now, statusAt: now - 120 * SEC, failures: 0 })).toEqual(['now', 'status']);
    expect(planTick({ now, statusAt: null, failures: 0 })).toEqual(['now', 'status']);
  });
  it('실패 중이면 /health 만', () => {
    expect(planTick({ now, statusAt: null, failures: 1 })).toEqual(['health']);
  });
});

describe('createTrayPoller — 확인 비용', () => {
  it('시작하면 /health·/api/now·/api/status 를 바로 한 번씩', async () => {
    const { poller, count } = setup();
    await poller.start();
    expect([count('health'), count('now'), count('status')]).toEqual([1, 1, 1]);
  });

  it('한 시간에 90번 — 60초마다 /api/now, 120초마다 /api/status', async () => {
    const { clock, poller, count } = setup();
    const t0 = clock.now();
    await poller.start();
    await clock.advance(2 * 3600 * SEC);
    const hour = [t0 + 3600 * SEC, t0 + 7200 * SEC];
    expect([count('health', ...hour), count('now', ...hour), count('status', ...hour)]).toEqual([0, 60, 30]);
  });

  it('실패하면 5초 → 30 → 60 → 120초 /health 만, 그동안 나머지는 없다', async () => {
    let ok = true;
    const { clock, calls, poller, snaps } = setup({ healthOk: () => ok });
    await poller.start();
    ok = false;
    await clock.advance(60 * SEC); // 60초 틱에서 첫 실패
    const t1 = clock.now();
    await clock.advance(5 * SEC + 30 * SEC + 60 * SEC + 120 * SEC + 120 * SEC);
    const after = calls.filter(([, at]) => at >= t1);
    expect(after.map(([k, at]) => [k, (at - t1) / SEC])).toEqual([
      ['now', 0], ['health', 5], ['health', 35], ['health', 95], ['health', 215], ['health', 335],
    ]);
    expect(snaps.at(-1).health.consecutiveFailures).toBe(6);
  });

  it('/api/now 가 실패하면 실패로 세고 나머지는 부르지 않는다(그 뒤로는 /health)', async () => {
    let ok = true;
    const { clock, calls, poller, snaps } = setup({ healthOk: () => ok });
    await poller.start();
    await clock.advance(60 * SEC);
    ok = false;
    await clock.advance(60 * SEC); // 120초 = /api/status 차례
    expect(calls.at(-1)[0]).toBe('now');
    expect(snaps.at(-1).health.consecutiveFailures).toBe(1);
    await clock.advance(5 * SEC);
    expect(calls.at(-1)[0]).toBe('health');
  });

  it('다시 응답하면 연속 실패 0, 나머지를 곧바로, 그 뒤 60초 틱', async () => {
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
    expect(calls.filter(([, at]) => at === t).map(([k]) => k)).toEqual(['health', 'now', 'status']);
    await clock.advance(60 * SEC);
    expect(calls.at(-1)).toEqual(['now', t + 60 * SEC]);
  });

  it('/api/status 만 실패하면(서버는 살아 있음) 이전 값을 두고 실패로 세지 않는다', async () => {
    let status = true;
    const { clock, poller, snaps } = setup({ statusOk: () => status });
    await poller.start();
    const first = snaps.at(-1).status;
    status = false;
    await clock.advance(120 * SEC);
    expect(snaps.at(-1).health.consecutiveFailures).toBe(0);
    expect(snaps.at(-1).status).toBe(first);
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
    expect(count('status')).toBe(2);
  });

  it('checkNow — 서버를 다시 띄운 직후처럼 바로 다시 본다(틱 예약은 하나만 남는다)', async () => {
    const { clock, poller, count } = setup();
    await poller.start();
    await poller.checkNow();
    expect(count('health')).toBe(2);
    expect(clock.pending()).toBe(1);
  });
});
