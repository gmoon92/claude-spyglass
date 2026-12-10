/**
 * dock-sync.js — Dock 아이콘 보이기·숨기기를 1초 단위로 묶는다(순수 — 시계와 show·hide 를 주입받는다).
 *
 * 왜: Dock 아이콘은 창이 있을 때만 보인다(허브 기획 `.claude/docs/spyglass/ux-clarity/menubar-plan.md` 결정 3).
 *   그런데 macOS 에서 app.dock.hide()·show() 를 1초 안에 연달아 부르면 마지막 호출이 반영되지 않는다(기획 1단계 위험).
 *   창을 닫자마자 다시 여는 경우가 그렇다. 그래서 처음 요청은 바로 반영하고, 1초 안의 뒤 요청들은 1초가 지난 뒤
 *   마지막 상태 하나만 반영한다. 이미 그 상태면 부르지 않는다.
 *
 * 의존성: 없음. 호출 흐름: main.js(창 생성·모든 창 닫힘) → dockSync.set(visible) → app.dock.show()/hide()
 */

/** 묶는 시간(ms). */
export const DOCK_SETTLE_MS = 1000;

/**
 * @param {{ initial: boolean, show: () => void, hide: () => void,
 *   setTimer?: (fn: () => void, ms: number) => unknown, clearTimer?: (id: unknown) => void, now?: () => number, settleMs?: number }} deps
 */
export function createDockSync(deps) {
  const setTimer = deps.setTimer ?? setTimeout;
  const clearTimer = deps.clearTimer ?? clearTimeout;
  const now = deps.now ?? Date.now;
  const settleMs = deps.settleMs ?? DOCK_SETTLE_MS;
  let applied = deps.initial;
  let wanted = deps.initial;
  let lastAppliedAt = -Infinity;
  let timer = null;

  function apply() {
    timer = null;
    if (wanted === applied) return;
    applied = wanted;
    lastAppliedAt = now();
    if (applied) deps.show(); else deps.hide();
  }

  return {
    /** @param {boolean} visible */
    set(visible) {
      wanted = visible === true;
      if (timer !== null) return; // 묶는 중 — 끝날 때 마지막 상태로
      const wait = lastAppliedAt + settleMs - now();
      if (wait <= 0) apply();
      else timer = setTimer(apply, wait);
    },
    dispose() { if (timer !== null) clearTimer(timer); timer = null; },
  };
}
