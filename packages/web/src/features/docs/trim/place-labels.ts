/** features/docs/trim/place-labels.ts — 이름표를 가지와 잎과 다른 이름표를 비켜 가장 가까운 빈자리에 놓는다(순수). */
import type { Point, TreeMarks } from './draw-tree';

export interface Label { id: string; width: number; height: number; /** 이 안에서만 찾는다. */ far: number; /** 큰 가지의 이름. 줄을 긋지 않고 가지 끝보다 위를 고른다. */ limb?: boolean; /** 두 줄로 나눴을 때의 크기. 한 줄로 설 빈자리가 없을 때만 쓴다. */ split?: { width: number; height: number } }
export interface Placed extends Omit<Label, 'far' | 'split'> { x: number; y: number; from: Point; limb: boolean; split: boolean }
export interface Room { left: number; right: number; top: number; bottom: number; /** 머리의 글. */ lead: { right: number; bottom: number } }

const TURNS = 32;
const BLOCKED = 9999;
interface Spot { cost: number; /** 가린 가지와 잎의 점. */ hit: number; x: number; y: number }

export function placeLabels(labels: readonly Label[], { at, busy }: TreeMarks, room: Room): Placed[] {
  const placed: Placed[] = [];
  const taken: Array<readonly [number, number, number, number]> = [[room.left, 0, room.lead.right + 8, room.lead.bottom + 8]];
  const find = (from: Point, { width: w, height: h, far, limb }: Omit<Label, 'id'>): Spot | null => {
    const near = busy.filter(([x, y]) => Math.abs(x - from[0]) < far + w + 5 && Math.abs(y - from[1]) < far + h + 5);
    let best: Spot | null = null;
    for (let r = 20; r <= far; r += 6) {
      if (best && best.cost <= r) break;
      for (let i = 0; i < TURNS; i += 1) {
        const a = i * Math.PI * 2 / TURNS;
        const x = from[0] + Math.cos(a) * (r + w / 2) - w / 2;
        const y = from[1] + Math.sin(a) * (r + h / 2) - h / 2;
        if (x < room.left || x + w > room.right || y < room.top || y + h > room.bottom) continue;
        if (taken.some((t) => x < t[2] + 6 && x + w > t[0] - 6 && y < t[3] + 6 && y + h > t[1] - 6)) continue;
        const hit = near.filter(([X, Y]) => X > x - 5 && X < x + w + 5 && Y > y - 5 && Y < y + h + 5).length;
        const cost = r + hit * 24 + (limb && y + h / 2 > from[1] ? 24 : 0);
        if (cost < (best?.cost ?? BLOCKED)) best = { cost, hit, x, y };
      }
    }
    return best;
  };
  for (const label of labels) {
    const { id, limb = false, split } = label;
    const from = at.get(id);
    if (!from) continue;
    const one = find(from, label);
    const two = split && (one === null || one.hit > 0) ? find(from, { ...label, ...split }) : null;
    const isSplit = two !== null && two.cost < (one?.cost ?? BLOCKED);
    const best = isSplit ? two : one;
    if (!best) continue;
    const { width: w, height: h } = isSplit ? split! : label;
    const [x, y] = [Math.round(best.x), Math.round(best.y)];
    taken.push([x, y, x + w, y + h]);
    placed.push({ id, x, y, width: w, height: h, from, limb, split: isSplit });
  }
  return placed;
}
