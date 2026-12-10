/**
 * tray-poller.js — 메뉴 막대가 서버 상태를 확인하는 주기(순수 — 시계·요청을 주입받는다, electron 무관).
 *
 * 확인 비용(허브 기획 `.claude/docs/spyglass/ux-clarity/menubar-plan.md` 확정 8):
 *   - /health 는 앱 메인 프로세스에서만 60초마다.
 *   - /api/status 는 120초마다. 서버가 응답하지 않는 동안에는 부르지 않는다(끊김이면 오래된 값을 숨긴다).
 *   - /health 가 실패하면 5초 뒤 한 번 다시, 그 뒤로는 30 → 60 → 120초. 다시 응답하면 60초로 돌아오고 상태도 곧바로 본다.
 *   - 절전 중에는 멈추고(pause), 깨어나면(resume) 한 번 바로 본다.
 *   정상 유휴 상태 요청은 시간당 /health 60 + /api/status 30 = 90회(기획 상한).
 *
 * 책임: 확인을 예약하고, 결과를 스냅샷({ health: { lastOkAt, consecutiveFailures }, status, statusAt })으로 알린다.
 *   판정(모양·문구)은 tray-state.js 가 한다.
 * 의존성: 없음(checkHealth·checkStatus·setTimer·clearTimer·now 를 주입받는다).
 * 호출 흐름: tray.js → createTrayPoller(...).start() · powerMonitor suspend/resume → pause/resume · 서버 다시 시작 → checkNow
 */

/** /health 간격(ms). */
export const HEALTH_INTERVAL_MS = 60_000;
/** /api/status 간격(ms). */
export const STATUS_INTERVAL_MS = 120_000;
/** 연속 실패 n 번째 뒤 다음 확인까지(ms) — 1번째 5초, 2번째 30초, 3번째 60초, 그 뒤 120초. */
const FAILURE_BACKOFF_MS = [5_000, 30_000, 60_000, 120_000];

/**
 * @param {{
 *   checkHealth: () => Promise<boolean>,
 *   checkStatus: () => Promise<object | null>,
 *   onUpdate: (snapshot: { health: { lastOkAt: number | null, consecutiveFailures: number }, status: object | null, statusAt: number | null }) => void,
 *   setTimer?: (fn: () => void, ms: number) => unknown, clearTimer?: (id: unknown) => void, now?: () => number,
 * }} deps
 */
export function createTrayPoller(deps) {
  const setTimer = deps.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
  const clearTimer = deps.clearTimer ?? clearTimeout;
  const now = deps.now ?? Date.now;

  const health = { lastOkAt: null, consecutiveFailures: 0 };
  let status = null;
  let statusAt = null;
  let healthTimer = null;
  let statusTimer = null;
  let running = false;

  const emit = () => deps.onUpdate({ health: { ...health }, status, statusAt });
  const clearAll = () => {
    if (healthTimer !== null) clearTimer(healthTimer);
    if (statusTimer !== null) clearTimer(statusTimer);
    healthTimer = null;
    statusTimer = null;
  };

  function scheduleHealth(ms) {
    if (healthTimer !== null) clearTimer(healthTimer);
    healthTimer = running ? setTimer(() => { healthTimer = null; return checkHealth(); }, ms) : null;
  }
  function scheduleStatus(ms) {
    if (statusTimer !== null) clearTimer(statusTimer);
    statusTimer = running ? setTimer(() => { statusTimer = null; return checkStatus(); }, ms) : null;
  }

  async function checkStatus() {
    // 서버가 응답하지 않는 동안에는 부르지 않는다 — 다시 응답하면 checkHealth 가 곧바로 부른다.
    if (health.consecutiveFailures > 0) return;
    const next = await deps.checkStatus().catch(() => null);
    if (next) { status = next; statusAt = now(); }
    emit();
    scheduleStatus(STATUS_INTERVAL_MS);
  }

  async function checkHealth() {
    const ok = await deps.checkHealth().catch(() => false);
    if (!running) return;
    if (ok) {
      const recovered = health.consecutiveFailures > 0;
      health.lastOkAt = now();
      health.consecutiveFailures = 0;
      emit();
      scheduleHealth(HEALTH_INTERVAL_MS);
      if (recovered) await checkStatus();
      return;
    }
    health.consecutiveFailures += 1;
    emit();
    scheduleHealth(FAILURE_BACKOFF_MS[Math.min(health.consecutiveFailures, FAILURE_BACKOFF_MS.length) - 1]);
  }

  /** 지금 둘 다 본다 — 시작·깨어남·서버 다시 시작 직후. 예약은 각각 하나만 남는다. */
  async function checkNow() {
    if (!running) return;
    clearAll();
    await checkHealth();
    if (health.consecutiveFailures === 0 && statusTimer === null) await checkStatus();
  }

  return {
    async start() { running = true; await checkNow(); },
    /** 절전 — 예약을 모두 지운다. */
    pause() { running = false; clearAll(); },
    /** 깨어남 — 한 번 바로 본다. */
    async resume() { running = true; await checkNow(); },
    checkNow,
    stop() { running = false; clearAll(); },
    snapshot: () => ({ health: { ...health }, status, statusAt }),
  };
}
