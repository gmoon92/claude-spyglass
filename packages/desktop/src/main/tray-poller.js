/**
 * tray-poller.js — 메뉴 막대가 서버 상태를 확인하는 주기(순수 — 시계·요청을 주입받는다, electron 무관).
 *
 * 확인 비용(허브 기획 `.claude/docs/spyglass/ux-clarity/menubar-plan.md` 확정 8): 창이 닫힌 유휴 상태의 추가 요청은
 *   시간당 90회 이내. 1단계의 /health 60회 + /api/status 30회만으로 이미 90회라, 2·3단계의 세부 확인(한도·오늘·손볼 세션)을
 *   더하려면 요청을 나눠 써야 한다. 그래서 60초 틱마다 "생존 확인" 하나만 보내고 그 자리를 차례대로 쓴다(planTick):
 *   - /api/status 차례(120초)면 /api/status 가 생존 확인을 겸한다. 세부 확인 차례가 겹치면 뒤에 붙인다.
 *   - 세부 확인 차례(300초)만이면 세부 확인(첫 요청 /api/sessions/active)이 생존 확인이다.
 *   - 둘 다 아니면 /health.
 *   유휴(활성 세션 없음) 한 시간: /health 24 + /api/status 30 + 세부 12회 × 3요청 = 90. 서버를 확인하는 간격은 여전히 60초다.
 *   활성 세션이 있으면 세부 확인이 컨텍스트·연속 실패 두 요청을 더 보낸다(쓰는 중이라 유휴 기준 밖).
 *
 *   - 생존 확인이 실패하면 5초 뒤 /health 로 다시, 그 뒤로는 30 → 60 → 120초. 그동안 /api/status·세부 확인은 부르지 않는다.
 *   - 다시 응답하면 /api/status·세부 확인을 곧바로 보고 60초 틱으로 돌아온다.
 *   - 절전 중에는 멈추고(pause), 깨어나면(resume) 한 번 바로 본다.
 *
 * 책임: 확인을 예약하고 결과를 스냅샷({ health, status, statusAt, detail, detailAt })으로 알린다. 판정은 tray-state.js.
 * 의존성: 없음(checkHealth·checkStatus·checkDetail·setTimer·clearTimer·now 를 주입받는다).
 * 호출 흐름: tray.js → createTrayPoller(...).start() · powerMonitor suspend/resume → pause/resume · 서버 다시 시작 → checkNow
 */

/** 생존 확인 간격 = 틱(ms). */
export const TICK_MS = 60_000;
/** /api/status 간격(ms). */
export const STATUS_INTERVAL_MS = 120_000;
/** 세부 확인(한도·오늘·손볼 세션) 간격(ms). */
export const DETAIL_INTERVAL_MS = 300_000;
/** 타이머가 조금 일찍 깨도 차례를 놓치지 않게 두는 여유(ms). */
const SLACK_MS = 1_000;
/** 연속 실패 n 번째 뒤 다음 확인까지(ms) — 1번째 5초, 2번째 30초, 3번째 60초, 그 뒤 120초. */
const FAILURE_BACKOFF_MS = [5_000, 30_000, 60_000, 120_000];

/**
 * 이번 틱에 보낼 것 — 첫 항목이 생존 확인(그 결과로 실패를 센다), 나머지는 붙여 보내는 것.
 * @param {{ now: number, statusAt: number | null, detailAt: number | null, failures: number }} s
 * @returns {Array<'health' | 'status' | 'detail'>}
 */
export function planTick(s) {
  if (s.failures > 0) return ['health'];
  const due = (at, interval) => at === null || s.now - at >= interval - SLACK_MS;
  const statusDue = due(s.statusAt, STATUS_INTERVAL_MS);
  const detailDue = due(s.detailAt, DETAIL_INTERVAL_MS);
  if (statusDue) return detailDue ? ['status', 'detail'] : ['status'];
  return detailDue ? ['detail'] : ['health'];
}

/**
 * @param {{
 *   checkHealth: () => Promise<boolean>,
 *   checkStatus: () => Promise<object | null>,
 *   checkDetail?: () => Promise<object | null>,
 *   onUpdate: (snapshot: { health: { lastOkAt: number | null, consecutiveFailures: number }, status: object | null, statusAt: number | null, detail: object | null, detailAt: number | null }) => void,
 *   setTimer?: (fn: () => void, ms: number) => unknown, clearTimer?: (id: unknown) => void, now?: () => number,
 * }} deps checkStatus·checkDetail 은 응답이 없으면 null(생존 확인일 때 실패로 센다)
 */
export function createTrayPoller(deps) {
  const setTimer = deps.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
  const clearTimer = deps.clearTimer ?? clearTimeout;
  const now = deps.now ?? Date.now;
  const checkDetail = deps.checkDetail ?? (async () => null);

  const health = { lastOkAt: null, consecutiveFailures: 0 };
  let status = null;
  let statusAt = null;
  let detail = null;
  let detailAt = null;
  let timer = null;
  let running = false;

  const snapshot = () => ({ health: { ...health }, status, statusAt, detail, detailAt });
  const emit = () => deps.onUpdate(snapshot());
  const clear = () => { if (timer !== null) clearTimer(timer); timer = null; };
  const schedule = (ms) => { clear(); if (running) timer = setTimer(() => { timer = null; return tick(); }, ms); };

  /** 요청 하나 — 성공 여부만 돌려주고 값은 저장한다. 실패해도 이전 값을 지우지 않는다(끊김이면 tray-state 가 숨긴다). */
  async function run(kind) {
    if (kind === 'health') return deps.checkHealth().catch(() => false);
    if (kind === 'status') {
      const next = await deps.checkStatus().catch(() => null);
      if (next) { status = next; statusAt = now(); }
      return next !== null;
    }
    const next = await checkDetail().catch(() => null);
    if (next) { detail = next; detailAt = now(); }
    return next !== null;
  }

  async function tick(kinds = planTick({ now: now(), statusAt, detailAt, failures: health.consecutiveFailures })) {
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
    // 다시 응답하면 밀린 /api/status·세부 확인을 곧바로 — 끊긴 동안 숨겼던 줄을 새 값으로 채운다.
    const extra = recovered ? ['status', 'detail'] : rest;
    for (const kind of extra) {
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
    await tick(['health', 'status', 'detail']);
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
