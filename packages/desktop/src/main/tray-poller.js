/**
 * tray-poller.js — 메뉴 막대가 서버 상태를 확인하는 주기(순수 — 시계·요청을 주입받는다, electron 무관).
 *
 * 물음이 서면 1분 안에 아이콘이 바뀌어야 하므로 60초마다 /api/now 를 묻는다. 그 답이 생존 확인을 겸한다.
 *   - /api/status(기록이 들어오나, 한도, 알림)는 120초마다 뒤에 붙인다. 한 시간에 90번.
 *   - 생존 확인이 실패하면 5초 뒤 /health 로 다시, 그 뒤로는 30 → 60 → 120초. 그동안 나머지는 부르지 않는다.
 *   - 다시 응답하면 나머지를 곧바로 보고 60초 틱으로 돌아온다.
 *   - 절전 중에는 멈추고(pause), 깨어나면(resume) 한 번 바로 본다.
 *
 * 책임: 확인을 예약하고 결과를 스냅샷({ health, now, status })으로 알린다. 판정은 tray-state.js.
 * 의존성: 없음(checkHealth·readNow·checkStatus·setTimer·clearTimer·now 를 주입받는다).
 * 호출 흐름: tray.js → createTrayPoller(...).start() · powerMonitor suspend/resume → pause/resume · 서버 다시 시작 → checkNow
 */

/** 생존 확인 간격 = 틱(ms). */
export const TICK_MS = 60_000;
/** /api/status 간격(ms). */
export const STATUS_INTERVAL_MS = 120_000;
/** 타이머가 조금 일찍 깨도 차례를 놓치지 않게 두는 여유(ms). */
const SLACK_MS = 1_000;
/** 연속 실패 n 번째 뒤 다음 확인까지(ms) — 1번째 5초, 2번째 30초, 3번째 60초, 그 뒤 120초. */
const FAILURE_BACKOFF_MS = [5_000, 30_000, 60_000, 120_000];

/**
 * 이번 틱에 보낼 것 — 첫 항목이 생존 확인(그 결과로 실패를 센다), 나머지는 붙여 보내는 것.
 * @param {{ now: number, statusAt: number | null, failures: number }} s
 * @returns {Array<'health' | 'now' | 'status'>}
 */
export function planTick({ now, statusAt, failures }) {
  if (failures > 0) return ['health'];
  return statusAt === null || now - statusAt >= STATUS_INTERVAL_MS - SLACK_MS ? ['now', 'status'] : ['now'];
}

/**
 * @param {{
 *   checkHealth: () => Promise<boolean>,
 *   readNow: () => Promise<object | null>,
 *   checkStatus: () => Promise<object | null>,
 *   onUpdate: (snapshot: { health: { lastOkAt: number | null, consecutiveFailures: number }, now: object | null, status: object | null }) => void,
 *   setTimer?: (fn: () => void, ms: number) => unknown, clearTimer?: (id: unknown) => void, now?: () => number,
 * }} deps readNow·checkStatus 는 응답이 없으면 null(생존 확인일 때 실패로 센다)
 */
export function createTrayPoller(deps) {
  const setTimer = deps.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
  const clearTimer = deps.clearTimer ?? clearTimeout;
  const now = deps.now ?? Date.now;

  const health = { lastOkAt: null, consecutiveFailures: 0 };
  let talks = null;
  let status = null;
  let statusAt = null;
  let timer = null;
  let running = false;

  const snapshot = () => ({ health: { ...health }, now: talks, status });
  const emit = () => deps.onUpdate(snapshot());
  const clear = () => { if (timer !== null) clearTimer(timer); timer = null; };
  const schedule = (ms) => { clear(); if (running) timer = setTimer(() => { timer = null; return tick(); }, ms); };

  /** 요청 하나 — 성공 여부만 돌려주고 값은 저장한다. 실패해도 이전 값을 지우지 않는다. */
  async function run(kind) {
    if (kind === 'health') return deps.checkHealth().catch(() => false);
    if (kind === 'now') {
      const next = await deps.readNow().catch(() => null);
      if (next) talks = next;
      return next !== null;
    }
    const next = await deps.checkStatus().catch(() => null);
    if (next) { status = next; statusAt = now(); }
    return next !== null;
  }

  async function tick(kinds = planTick({ now: now(), statusAt, failures: health.consecutiveFailures })) {
    const [primary, ...rest] = kinds;
    const ok = await run(primary);
    if (!running) return;
    if (!ok) {
      health.consecutiveFailures += 1;
      emit();
      schedule(FAILURE_BACKOFF_MS[Math.min(health.consecutiveFailures, FAILURE_BACKOFF_MS.length) - 1]);
      return;
    }
    const recovered = health.consecutiveFailures > 0;
    health.lastOkAt = now();
    health.consecutiveFailures = 0;
    for (const kind of recovered ? ['now', 'status'] : rest) {
      await run(kind); // 붙여 보낸 것의 실패는 생존과 무관 — 이전 값을 두고 다음 차례에 다시
      if (!running) return;
    }
    emit();
    schedule(TICK_MS);
  }

  /** 지금 모두 본다 — 시작·깨어남·서버 다시 시작 직후. /health 로 spyglass 인지 확인한 뒤 나머지. 예약은 하나만 남는다. */
  async function checkNow() {
    if (!running) return;
    clear();
    await tick(['health', 'now', 'status']);
  }

  return {
    async start() { running = true; await checkNow(); },
    /** 절전 — 예약을 지운다. */
    pause() { running = false; clear(); },
    /** 깨어남 — 한 번 바로 본다. */
    async resume() { running = true; await checkNow(); },
    checkNow,
    stop() { running = false; clear(); },
    snapshot,
  };
}
