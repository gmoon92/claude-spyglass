/**
 * components/panels/last-seat.ts — 한도 그래프에서 「이전 기간」 글이 앉을 자리(순수, T25)
 *
 * 글의 길이는 언어마다 달라 길이 끝난 한 점만 보면 긴 글이 선에 닿는다. 글의 너비만큼의 선을 모두 보고 비킨다.
 */
import type { Step } from './limit-days';

/** 그림, 글, 왼쪽 위의 「주간 한도 · 100%」의 크기(px). */
export interface SeatSizes { width: number; height: number; word: number; tall: number; caption: { right: number; bottom: number } }

/** 글과 선의 사이. 지금 자리의 점은 반지름이 3 이다. */
const GAP = 4;
/** 그림의 오른쪽 끝과 글의 사이. */
const EDGE = 8;
/** 자리를 찾아 왼쪽으로 옮기는 걸음. */
const STEP = 4;

/** 가로 from~to 에 걸친 계단의 가장 낮은 값과 높은 값. 걸친 것이 없으면 null. */
function within(points: readonly Step[], from: number, to: number): { low: number; high: number } | null {
  const met = points.filter((p, i) => p.x <= to && (points[i + 1]?.x ?? p.x) >= from);
  return met.length ? { low: Math.min(...met.map((p) => p.used)), high: Math.max(...met.map((p) => p.used)) } : null;
}

/** 오른쪽 끝부터 왼쪽으로 가며 선의 위, 선의 아래 차례로 본다. 끝까지 없으면 이번 기간의 면 위에라도 선을 피해 앉는다. */
export function lastSeat(last: readonly Step[], now: readonly Step[], { width, height, word, tall, caption }: SeatSizes): { left: number; top: number } {
  const y = (used: number): number => height * (1 - used / 100);
  const end = width - EDGE - word;
  for (const over of [false, true]) {
    for (let left = end; left >= 0; left -= STEP) {
      const from = ((left - GAP) / width) * 100;
      const to = ((left + word + GAP) / width) * 100;
      const was = within(last, from, to);
      const is = within(now, from, to);
      if (!was) continue;
      const above = Math.min(y(was.high), is ? y(is.high) : height) - GAP - tall;
      const least = left < caption.right + GAP ? caption.bottom : 0;
      if (above >= least) return { left, top: above };
      const below = Math.max(y(was.low), over && is ? y(is.low) : 0) + GAP;
      if (below >= least && below + tall <= (is && !over ? y(is.high) - GAP : height)) return { left, top: below };
    }
  }
  return { left: Math.max(0, end), top: 0 };
}
