/**
 * fake-clock.js — 테스트용 가짜 시계(setTimer·clearTimer·now). 실제 시간을 기다리지 않고 advance 로 흘린다.
 *
 * 책임: 예약한 콜백을 가상 시각 순서대로 부른다. 콜백이 async 면 그 Promise 가 끝날 때까지 기다린 뒤 다음 콜백으로 간다.
 * 호출 흐름: tray-poller.test.js·dock-sync.test.js → createFakeClock() → 모듈에 setTimer·clearTimer·now 주입 → advance(ms)
 */
export function createFakeClock(start = 0) {
  let t = start;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + ms, fn }); return id; },
    clearTimer: (id) => { timers.delete(id); },
    pending: () => timers.size,
    /** ms 만큼 시간을 흘리며 때가 된 콜백을 차례로 부른다. */
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [id, x] of timers) if (x.at <= end && (!next || x.at < next[1].at)) next = [id, x];
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        await next[1].fn();
        await Promise.resolve();
      }
      t = end;
    },
  };
}
