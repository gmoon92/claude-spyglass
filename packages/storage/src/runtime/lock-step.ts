/**
 * 큰 쓰기를 나눠 할 때 한 묶음의 크기를 정한다 — 앞 묶음이 쓰기 잠금을 쥔 시간에 맞춘다.
 *
 * 왜: 같은 수를 지워도 걸리는 시간은 기계와 그때의 디스크에 따라 열 배 넘게 다르다. 수를 고정하면 느린 때 잠금도 그만큼 길어져,
 *   훅 저장이 훅의 제한(1초)을 넘긴다.
 * 호출: archive/archive-proxy-bodies.ts, server runtime/cleanup-ops.ts·maintenance.ts
 */

/** 한 묶음이 잠금을 쥘 시간. */
const LOCK_TARGET_MS = 150;

/** 다음 묶음의 크기. 한 번에 두 배까지만 늘리고, max 의 1/32 아래로는 줄이지 않는다(전체 시간이 끝없이 늘지 않게). */
export function nextStepSize(size: number, heldMs: number, max: number): number {
  const fit = Math.round((size * LOCK_TARGET_MS) / Math.max(heldMs, 1));
  return Math.max(Math.ceil(max / 32), Math.min(max, size * 2, fit));
}

/** 첫 묶음의 크기 — 얼마나 걸릴지 모르므로 작게 시작한다. */
export const firstStepSize = (max: number): number => Math.ceil(max / 4);
