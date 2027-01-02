/**
 * features/docs/trim/draw-tree.ts — 나무 한 그루를 그린다. 시안 design/app/tree-picture.js 의 그림 그대로다.
 *
 * 큰 가지 넷, 작은 가지 하나가 문서나 도구나 문제 하나, 잎 하나가 사용된 날 하루, 밑동의 작은 순은 지금 열려 있는 대화다.
 * 색은 모두 그 테마의 CSS 변수다(themes/<이름>/tokens.css). 모양은 가지의 id 로 정해 다시 그려도 같다.
 */
import type { TreeLimb, TreeSpec, TreeTwig } from './tree-spec';

export type Point = readonly [x: number, y: number];
type Curve = readonly [Point, Point, Point, Point];
/** k 는 선의 굵기와 잎의 크기, h 는 나무의 높이. */
export interface TreeBox { x: number; y: number; h: number; k: number }
export interface TreeMarks {
  /** 이름표가 가리킬 자리. 큰 가지는 `#` 을 붙인 이름이다. */
  at: Map<string, Point>;
  /** 무엇이 그려진 점과 그 주인. 누르기와 이름표의 빈자리를 이것으로 찾는다. */
  busy: Array<readonly [x: number, y: number, id: string | null]>;
}

const UP = -Math.PI / 2;
const TAU = Math.PI * 2;

const random = (seed: number) => (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const hash = (text: string): number => [...text].reduce((a, c) => (a * 31 + c.codePointAt(0)!) | 0, 7);
const at = ([a, b, c, d]: Curve, t: number): Point => {
  const one = (i: 0 | 1): number => (1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t * t * c[i] + t ** 3 * d[i];
  return [one(0), one(1)];
};
const way = (q: Curve, t: number): number => {
  const a = at(q, Math.max(0, t - 0.02));
  const b = at(q, Math.min(1, t + 0.02));
  return Math.atan2(b[1] - a[1], b[0] - a[0]);
};
/** a 쪽으로 나가 up 만큼 위로 굽는다. */
const bend = (x: number, y: number, a: number, len: number, up: number): Curve => {
  const e = a + (UP - a) * up;
  const mid: Point = [x + Math.cos(a) * len * 0.6, y + Math.sin(a) * len * 0.6];
  return [[x, y], [x + Math.cos(a) * len * 0.34, y + Math.sin(a) * len * 0.34], mid, [mid[0] + Math.cos(e) * len * 0.4, mid[1] + Math.sin(e) * len * 0.4]];
};

/** 줄기에서 나가는 자리, 방향, 길이, 굽는 정도. 차례는 규칙, 스킬, 도구, 문제. */
const SIDES = [[0.52, -2.74, 0.52, 0.34], [0.66, -0.42, 0.54, 0.34], [0.95, -2.02, 0.41, 0.42], [0.97, -0.98, 0.45, 0.4]] as const;
const isFresh = ({ look }: TreeTwig): boolean => look === 'cut' || look === 'grown';

export function drawTree(c: CanvasRenderingContext2D, color: (name: string) => string, spec: TreeSpec, { x: bx, y: by, h: H, k }: TreeBox, dark: boolean): TreeMarks {
  const marks: TreeMarks = { at: new Map(), busy: [] };
  let who: string | null = null;
  const note = (...points: Point[]): void => { for (const [x, y] of points) marks.busy.push([x, y, who]); };
  const front: Array<() => void> = [];
  const top: Array<() => void> = [];
  /** 가지를 다 그린 뒤에 그린다. 주인은 지금의 것이다. */
  const later = (list: Array<() => void>, draw: () => void): void => { const own = who; list.push(() => { who = own; draw(); }); };

  function limb(q: Curve, from: number, to: number, fill: string, lit?: string): void {
    const left: Point[] = [];
    const right: Point[] = [];
    const wide = (t: number): number => from + (to - from) * t ** 0.8;
    for (let i = 0; i <= 26; i += 1) {
      const t = i / 26;
      const [x, y] = at(q, t);
      const a = way(q, t);
      const w = wide(t) / 2;
      note([x, y]);
      left.push([x + Math.sin(a) * w, y - Math.cos(a) * w]);
      right.unshift([x - Math.sin(a) * w, y + Math.cos(a) * w]);
    }
    const outline = (): void => { c.beginPath(); for (const p of [...left, ...right]) c.lineTo(...p); c.closePath(); };
    c.fillStyle = fill;
    outline();
    c.fill();
    c.beginPath();
    c.arc(...at(q, 1), to / 2, 0, TAU);
    c.fill();
    if (lit === undefined) return;
    c.save();
    outline();
    c.clip();
    c.strokeStyle = lit;
    c.lineWidth = from * 0.28;
    c.globalAlpha = 0.55;
    c.beginPath();
    for (let i = 0; i <= 26; i += 1) {
      const t = i / 26;
      const [x, y] = at(q, t);
      const a = way(q, t);
      c.lineTo(x - Math.sin(a) * wide(t) * 0.32, y + Math.cos(a) * wide(t) * 0.32);
    }
    c.stroke();
    c.restore();
  }
  function leaf([x, y]: Point, a: number, s: number, fill: string, vein?: string): void {
    note([x + Math.cos(a) * s * 0.5, y + Math.sin(a) * s * 0.5], [x + Math.cos(a) * s, y + Math.sin(a) * s]);
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.fillStyle = fill;
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(s * 0.45, -s * 0.42, s, 0);
    c.quadraticCurveTo(s * 0.45, s * 0.42, 0, 0);
    c.fill();
    if (vein !== undefined) {
      c.strokeStyle = vein;
      c.lineWidth = 0.8;
      c.globalAlpha *= 0.5;
      c.beginPath();
      c.moveTo(s * 0.12, 0);
      c.lineTo(s * 0.8, 0);
      c.stroke();
    }
    c.restore();
  }
  function bloom(x: number, y: number, s: number, turn: number): void {
    note([x, y], [x - s, y], [x + s, y], [x, y - s]);
    c.fillStyle = color('bloom');
    for (let i = 0; i < 5; i += 1) {
      const a = turn + i * TAU / 5;
      c.beginPath();
      c.ellipse(x + Math.cos(a) * s * 0.56, y + Math.sin(a) * s * 0.56, s * 0.5, s * 0.4, a, 0, TAU);
      c.fill();
    }
    c.fillStyle = color('bloom-eye');
    c.beginPath();
    c.arc(x, y, s * 0.26, 0, TAU);
    c.fill();
  }
  function glow([x, y]: Point, r: number): void {
    const light = c.createRadialGradient(x, y, 0, x, y, r);
    light.addColorStop(0, color('tree-glow'));
    light.addColorStop(1, `${color('tree-glow')}00`);
    c.save();
    c.globalAlpha = dark ? 0.34 : 0.95;
    c.fillStyle = light;
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
    c.restore();
  }

  const treeTop = by - H;
  const lean = H * 0.05;
  const trunk: Curve = [[bx, by], [bx - lean, by - H * 0.2], [bx + lean * 1.1, by - H * 0.34], [bx + lean * 0.2, by - H * 0.56]];
  const girth = (15 + spec.months * 4.5) * k;
  const limbs = spec.limbs.map((l, i) => {
    const [t, a, len, up] = SIDES[i];
    return { ...l, q: bend(...at(trunk, t), a, H * len * (spec.young ? 0.78 : 1), up), w: girth * (i > 1 ? 0.5 : 0.46) };
  });
  type Limb = TreeLimb & { q: Curve };

  const spot = (l: Limb, w: TreeTwig, j: number) => {
    const n = l.twigs.length;
    const r = random(hash(w.id));
    const t = n === 1 ? 1 : 0.24 + 0.76 * (j / (n - 1));
    const [x, y] = at(l.q, t);
    const last = j === n - 1;
    const a = way(l.q, t) + (last ? 0 : (j % 2 ? 1 : -1) * (0.62 + r() * 0.3));
    const len = (46 + r() * 20 + Math.min(24, w.leaves) * 0.9) * k * (last ? 0.9 : 1);
    return { r, x, y, a, len, q: bend(x, y, a, len, 0.3), w: (3.4 - t) * k };
  };
  const sprig = (x: number, y: number, a: number) => {
    const size = (k < 0.8 ? 1.6 : 1.12) * k;
    const stub = bend(x, y, a, 15 * k, 0.2);
    const shoot = bend(...at(stub, 0.55), a + (UP - a) * 0.6, 34 * size, 0.8);
    return { size, stub, shoot, tip: at(shoot, 1) };
  };

  function twig(l: Limb, w: TreeTwig, j: number): void {
    who = w.id;
    const { r, x, y, a, len, q, w: thick } = spot(l, w, j);
    if (isFresh(w)) {
      const { size: f, stub, shoot, tip } = sprig(x, y, a);
      const end = at(stub, 1);
      limb(stub, thick * 1.5, thick * 1.35, color('bark'));
      c.fillStyle = color('cut');
      c.beginPath();
      c.ellipse(...end, thick * 0.5, thick * 0.85, way(stub, 1), 0, TAU);
      c.fill();
      marks.at.set(w.id, [tip[0], tip[1] - 6 * f]);
      later(w.leaves > 0 ? top : front, () => {
        limb(shoot, 3 * f, 2 * f, color('sprout-line'));
        ([[0.5, -1], [0.62, 1], [1, -0.5], [1, 0.5]] as const).forEach(([p, d], i) => leaf(at(shoot, p), way(shoot, p) + d * 0.85, (i < 2 ? 15 : 19) * f, color('sprout'), color('sprout-line')));
        if (w.look === 'grown') ([[0, -9, 9], [-11, 1, 7], [11, 2, 7]] as const).forEach(([dx, dy, s], i) => bloom(tip[0] + dx * f, tip[1] + dy * f, s * f, i));
      });
      // 겹친 문장만 줄인 문서는 그대로 사용되고 있어 잎이 있다.
      if (w.leaves === 0) return;
    }
    if (w.look === 'bare') {
      const d = bend(x, y, a, len * 1.15, 0.15);
      marks.at.set(w.id, at(d, 0.8));
      later(front, () => {
        limb(d, thick * 1.25, 1.6 * k, color('dry'));
        for (const [p, s] of [[0.42, 0.7], [0.6, -0.7], [0.78, 0.6]] as const) limb(bend(...at(d, p), way(d, p) + s, len * 0.3, 0.2), 2.2 * k, 1.1 * k, color('dry'));
      });
      return;
    }
    if (w.look === 'twist') {
      const d = bend(x, y, a, len * 1.35, 0.25);
      const rope = (s: number, stroke: string): void => {
        c.strokeStyle = stroke;
        c.lineWidth = 2.8 * k;
        c.lineCap = 'round';
        c.beginPath();
        for (let i = 0; i <= 40; i += 1) {
          const t = i / 40;
          const [X, Y] = at(d, t);
          const g = way(d, t);
          const o = Math.sin(t * 15) * s * 7.5 * k * Math.sin(Math.min(1, t * 1.3) * Math.PI * 0.8);
          c.lineTo(X + Math.sin(g) * o, Y - Math.cos(g) * o);
          note([X, Y]);
        }
        c.stroke();
      };
      marks.at.set(w.id, at(d, 0.55));
      later(front, () => {
        rope(1, color('tangle'));
        rope(-1, color('bark'));
        [-1.1, -0.4, 0.3, 1].forEach((o, i) => leaf(at(d, 1), way(d, 1) + o, 12 * k, color(`leaf-${1 + i % 3}`)));
      });
      return;
    }
    if (w.look === 'heavy') {
      const o = l.q[3][0] < bx ? -1 : 1;
      const end: Point = [x + o * len * 1.25, y + len * 0.5];
      const d: Curve = [[x, y], [x + o * len * 0.5, y - len * 0.22], [x + o * len * 1.1, y - len * 0.2], end];
      marks.at.set(w.id, [end[0], end[1] + 20 * k]);
      later(front, () => {
        limb(d, thick * 1.2, 1.8 * k, color('bark'));
        for (const [p, s] of [[0.62, 9], [0.82, 11], [1, 12.5]] as const) {
          const m = at(d, p);
          note([m[0], m[1] + s * k], [m[0], m[1] + (s * 2 + 6) * k]);
          c.strokeStyle = color('bark');
          c.lineWidth = 1.4 * k;
          c.beginPath();
          c.moveTo(...m);
          c.lineTo(m[0], m[1] + 9 * k);
          c.stroke();
          c.fillStyle = color('load');
          c.beginPath();
          c.ellipse(m[0], m[1] + (9 + s) * k, s * 0.74 * k, s * k, 0, 0, TAU);
          c.fill();
          c.fillStyle = color('bark-lit');
          c.globalAlpha = 0.5;
          c.beginPath();
          c.ellipse(m[0] - s * 0.25 * k, m[1] + (7 + s) * k, s * 0.18 * k, s * 0.5 * k, 0.2, 0, TAU);
          c.fill();
          c.globalAlpha = 1;
        }
      });
      return;
    }
    limb(q, thick, 1.2 * k, color('bark'));
    // 잔가지마다 잎 넷쯤
    const arms = Math.max(1, Math.round(w.leaves / 4));
    const paths = Array.from({ length: arms }, (_, i): Curve => {
      if (i === arms - 1) return q;
      const p = 0.2 + 0.62 * (i / Math.max(1, arms - 1));
      const s = bend(...at(q, p), way(q, p) + (i % 2 ? 1 : -1) * (0.7 + r() * 0.3), (24 + r() * 10) * k, 0.35);
      limb(s, 1.6 * k, 0.9 * k, color('bark'));
      return s;
    });
    for (let i = 0; i < w.leaves; i += 1) {
      const own = paths[i % arms];
      const many = Math.ceil((w.leaves - i % arms) / arms);
      const nth = Math.floor(i / arms);
      const share = (nth + 1) / many;
      const p = own === q ? 0.62 + 0.38 * share : 0.3 + 0.7 * share;
      const m = at(own, p);
      const side = nth === many - 1 ? 0 : nth % 2 ? 1 : -1;
      const turn = way(own, p) - side * (0.75 + r() * 0.45);
      const size = (14 + r() * 5) * k;
      const tone = color(`leaf-${1 + Math.floor((1 - (m[1] - treeTop) / H) * 1.6 + r() * 1.5) % 3}`);
      const vein = r() < 0.5 ? color('leaf-1') : undefined;
      later(front, () => leaf(m, turn, size, tone, vein));
    }
    const tip = at(q, 1);
    if (w.look === 'bloom') later(front, () => ([[0, -3, 10], [-13, 5, 8], [12, 6, 8], [2, 13, 7]] as const).forEach(([dx, dy, s], i) => bloom(tip[0] + dx * k, tip[1] + dy * k, s * k, i * 0.7)));
    if (!isFresh(w)) marks.at.set(w.id, tip);
  }

  function shoots(): void {
    spec.shoots.forEach((s, i) => {
      who = s.id;
      const r = random(i * 13 + 5);
      const d = i % 2 ? 1 : -1;
      const x = bx + d * (girth * 0.8 + 13 * k + Math.floor(i / 2) * 21 * k);
      const long = s.look === 'long';
      const idle = s.look === 'idle';
      const len = (long ? 168 : idle ? 118 : 42 + r() * 18) * k;
      const q: Curve = idle
        ? [[x, by + 2], [x + d * 16 * k, by - len * 0.95], [x + d * 82 * k, by - len * 0.85], [x + d * 104 * k, by - 10 * k]]
        : [[x, by + 2], [x + d * 3 * k, by - len * 0.4], [x + d * (long ? 12 : 4) * k, by - len * 0.7], [x + d * (long ? 30 : 9) * k, by - len]];
      limb(q, (long || idle ? 3.6 : 2.8) * k, 1.6 * k, color('live'));
      const n = long ? 15 : idle ? 9 : 4;
      c.globalAlpha = 0.86;
      for (let j = 0; j < n; j += 1) {
        const p = 0.3 + 0.7 * (j / (n - 1));
        leaf(at(q, p), way(q, p) + (j === n - 1 ? 0 : j % 2 ? 0.95 : -0.95), (long || idle ? 12 : 11) * k, color('live'));
      }
      c.globalAlpha = 1;
      marks.at.set(s.id, at(q, long ? 0.9 : idle ? 0.6 : 1));
    });
  }

  /** 밑동이 땅에서 벌어진 모양. */
  function foot(): void {
    const [mx, my] = at(trunk, 0.16);
    const half = girth * (1.1 - 0.48 * 0.16 ** 0.8) / 2;
    c.fillStyle = color('bark');
    c.beginPath();
    c.moveTo(bx - girth * 1.2, by + 4);
    c.quadraticCurveTo(mx - half * 1.02, by - 3, mx - half, my);
    c.lineTo(mx - half * 0.2, my + 8);
    c.lineTo(mx + half * 0.55, by - 4);
    c.quadraticCurveTo(mx + half, by - 10 * k, mx + half, my + 6 * k);
    c.quadraticCurveTo(mx + half * 1.1, by - 3, bx + girth * 1.25, by + 4);
    c.fill();
  }
  function ground(): void {
    const stones = color('trim-pebbles') !== '';
    const size = Math.max(0.7, k);
    [-2.6, -1.9, -1.35, 1.4, 1.8, 2.5].forEach((o, i) => {
      if (stones) {
        c.fillStyle = color(i % 2 ? 'grass' : 'tree-ring');
        c.globalAlpha = 0.7;
        c.beginPath();
        c.ellipse(bx + o * girth * 1.1, by + 4, (7 + i * 3 % 5) * size, (4 + i % 3) * size, 0, 0, TAU);
        c.fill();
        c.globalAlpha = 1;
        return;
      }
      c.strokeStyle = color('grass');
      c.lineWidth = 1.6;
      c.lineCap = 'round';
      for (let z = -1; z < 2; z += 1) {
        const x = bx + o * girth + z * 2.4;
        const h = (8 + (i * 5) % 5 - Math.abs(z) * 2) * Math.max(0.8, k);
        c.beginPath();
        c.moveTo(x, by + 5);
        c.quadraticCurveTo(x, by - h * 0.4, x + z * 4 + 1, by + 5 - h);
        c.stroke();
      }
    });
  }
  /** 줄기의 마디 하나가 한 달. */
  function rings(): void {
    c.strokeStyle = color('tree-ring');
    c.lineWidth = 2.2 * k;
    c.globalAlpha = 0.8;
    for (let i = 1; i <= spec.months; i += 1) {
      const t = i * 0.42 / spec.months + 0.03;
      const [x, y] = at(trunk, t);
      const g = way(trunk, t);
      const w = girth * (1.15 - 0.53 * t ** 0.8) * 0.5;
      c.beginPath();
      c.moveTo(x + Math.sin(g) * w, y - Math.cos(g) * w);
      c.quadraticCurveTo(x - Math.cos(g) * 5 * k, y - Math.sin(g) * 5 * k, x - Math.sin(g) * w, y + Math.cos(g) * w);
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  // 빛은 가지보다 먼저
  for (const l of limbs) l.twigs.forEach((w, j) => { if (isFresh(w)) { const s = spot(l, w, j); const { tip, size } = sprig(s.x, s.y, s.a); glow(tip, 42 * size); } });
  for (const l of limbs) if (l.twigs.length > 0) limb(l.q, l.w, 3.4 * k, color('bark'), color('bark-lit'));
  limb(trunk, girth * 1.1, girth * 0.62, color('bark'), color('bark-lit'));
  foot();
  ground();
  rings();
  for (const l of limbs) l.twigs.forEach((w, j) => twig(l, w, j));
  for (const draw of [...front, ...top]) draw();
  shoots();
  for (const l of limbs) marks.at.set(`#${l.kind}`, at(l.q, 1));
  return marks;
}
