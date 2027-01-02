/** lib/limit-time.ts — 한도 하나가 지난 만큼. 메뉴 막대의 작은 창과 「오늘」의 한도 패널이 같은 자리에 눈금을 세운다. */
export const FIVE_HOURS_MS = 5 * 3_600_000;

/** 다시 시작하는 때와 한도의 길이로 지난 %(0~100)를 낸다. */
export const gonePercent = (resetsAt: number, length: number, now: number): number => Math.min(100, Math.max(0, (1 - (resetsAt - now) / length) * 100));
