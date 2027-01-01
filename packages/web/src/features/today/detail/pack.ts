/** features/today/detail/pack.ts — 방울의 자리(순수). 큰 것부터 가운데에 놓고 빈 곳을 나선으로 찾는다. 넓이가 사용량이다. */
export interface Spot { x: number; y: number; r: number }

/** 칸의 넓이에서 방울이 차지할 몫. 더 채우면 바깥의 작은 것이 놓일 곳이 없다. */
const FILL = 0.6;
const GAP = 1.5;
const TURN = 0.22;
const TURNS_MAX = 400;
/** 몇 안 되는 방울이 칸만큼 커지지 않게 한다. */
const GROW_MAX = 1.4;
const R_MIN = 1.5;
/** 하나뿐이어도 칸의 짧은 쪽에서 이만큼까지만. */
const R_MAX = 0.36;

/** values 는 큰 것부터. 같은 차례로 준다. */
export function packBubbles(values: readonly number[], width: number, height: number): Spot[] {
  const sum = values.reduce((n, v) => n + v, 0);
  if (sum <= 0) return values.map(() => ({ x: width / 2, y: height / 2, r: 0 }));
  const unit = Math.sqrt((width * height * FILL) / Math.PI / sum);
  const wide = Math.min(1.5, width / height);
  const spots: Spot[] = [];
  for (const v of values) {
    const r = Math.max(R_MIN, Math.sqrt(v) * unit);
    const spot = { x: 0, y: 0, r };
    for (let turn = 0; turn < TURNS_MAX; turn += TURN) {
      spot.x = Math.cos(turn) * turn * 1.5 * wide;
      spot.y = Math.sin(turn) * turn * 1.5;
      if (spots.every((s) => (s.x - spot.x) ** 2 + (s.y - spot.y) ** 2 >= (s.r + r + GAP) ** 2)) break;
    }
    spots.push(spot);
  }
  const edge = (of: (s: Spot) => number, pick: (...n: number[]) => number): number => pick(...spots.map(of));
  const [left, right] = [edge((s) => s.x - s.r, Math.min), edge((s) => s.x + s.r, Math.max)];
  const [top, bottom] = [edge((s) => s.y - s.r, Math.min), edge((s) => s.y + s.r, Math.max)];
  const scale = Math.min(width / (right - left), height / (bottom - top), GROW_MAX, (Math.min(width, height) * R_MAX) / spots[0].r);
  return spots.map(({ x, y, r }) => ({ x: (x - (left + right) / 2) * scale + width / 2, y: (y - (top + bottom) / 2) * scale + height / 2, r: r * scale }));
}
