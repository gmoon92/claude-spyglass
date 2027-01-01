/** last-seat.test.ts — 「이전 기간」 글이 어느 길이에서도 선에 닿지 않는다. 값은 모두 지어냈다. */
import { describe, expect, it } from 'vitest';
import { lastSeat, type SeatSizes } from '../last-seat';
import type { Step } from '../limit-days';

const KO = 48, EN = 92;
const sizes = (word: number): SeatSizes => ({ width: 248, height: 71, word, tall: 17, caption: { right: 130, bottom: 20 } });

/** 글의 네모를 계단이 지나는 점의 수. 계단을 0.25px 마다 찍어 본다. */
function crossed(points: readonly Step[], word: number, { left, top }: { left: number; top: number }): number {
  const { width, height, tall } = sizes(word);
  const dots: [number, number][] = [];
  points.forEach((p, i) => {
    const next = points[i + 1];
    const x = (p.x / 100) * width, y = height * (1 - p.used / 100);
    dots.push([x, y]);
    if (!next) return;
    for (let a = x; a <= (next.x / 100) * width; a += .25) dots.push([a, y]);
    for (let b = height * (1 - next.used / 100); b <= y; b += .25) dots.push([(next.x / 100) * width, b]);
  });
  return dots.filter(([a, b]) => a >= left && a <= left + word && b >= top && b <= top + tall).length;
}

const ROADS: Record<string, Step[]> = {
  '끝에서 가파르게 오른 길': [{ x: 5, used: 2 }, { x: 60, used: 20 }, { x: 72, used: 35 }, { x: 80, used: 50 }, { x: 88, used: 66 }, { x: 95, used: 78 }],
  '낮게 끝난 길': [{ x: 5, used: 3 }, { x: 50, used: 12 }, { x: 93, used: 30 }],
  '첫날에 다 찬 길': [{ x: 5, used: 40 }, { x: 12, used: 96 }, { x: 95, used: 100 }],
  '가운데에서 뛴 길': [{ x: 5, used: 10 }, { x: 50, used: 90 }, { x: 95, used: 92 }],
  '고르게 오른 길': Array.from({ length: 19 }, (_, i) => ({ x: 5 + i * 5, used: 4 + i * 5 })),
  '한 번만 본 길': [{ x: 90, used: 60 }],
};
const NOWS: Record<string, Step[]> = {
  '막 시작함': [{ x: 5, used: 1 }, { x: 15, used: 4 }],
  '절반쯤 옴': [{ x: 5, used: 5 }, { x: 30, used: 22 }, { x: 56, used: 47 }],
  '지금 자리만 앎': [{ x: 56, used: 30 }],
};

describe.each(Object.keys(ROADS))('%s', (road) => {
  it.each(Object.keys(NOWS).flatMap((now) => [[now, KO], [now, EN]] as const))('이번 기간이 %s, 글의 너비 %s', (now, word) => {
    const seat = lastSeat(ROADS[road], NOWS[now], sizes(word));
    expect(crossed(ROADS[road], word, seat)).toBe(0);
    expect(crossed(NOWS[now], word, seat)).toBe(0);
    expect(seat.left).toBeGreaterThanOrEqual(0);
    expect(seat.left + word).toBeLessThanOrEqual(248);
    expect(seat.top).toBeGreaterThanOrEqual(0);
    expect(seat.top + 17).toBeLessThanOrEqual(71);
    expect(seat.left < 130 && seat.top < 20).toBe(false);
  });
});

it('자리가 있으면 길이 끝난 오른쪽에 앉는다', () => {
  expect(lastSeat(ROADS['낮게 끝난 길'], NOWS['막 시작함'], sizes(KO)).left).toBe(248 - 8 - KO);
});
