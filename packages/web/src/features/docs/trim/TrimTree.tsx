/**
 * features/docs/trim/TrimTree.tsx — 그림 칸: 하늘의 원, 땅, 나무 하나(견줄 때는 둘), 이름표
 *
 * 이름표는 단추라 키보드로 닿는다. 이름표가 없는 가지는 올리면 이름이 나오고, 「문서, 도구, 대화 모두 보기」에서 글로 읽는다.
 * 움직이는 것은 없다. 칸의 크기, 테마, 값이 바뀔 때만 다시 그린다.
 */
import { useRef, useState, type PointerEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useBeforePaint } from '../../../hooks/use-before-paint';
import { drawTree, type TreeMarks } from './draw-tree';
import { placeLabels, type Label, type Placed } from './place-labels';
import type { TreeSpec } from './tree-spec';

export interface TreeName { id: string; text: string; /** 큰 가지의 수. */ count?: number; look: 'limb' | 'todo' | 'done' | 'need' | 'on' }
export interface TreeSide { spec: TreeSpec; title: string; /** 재지 못했으면 null. */ value: string | null }

export interface TrimTreeProps {
  /** 읽지 못했으면 null 이고, 하늘과 땅만 그린다. */
  spec: TreeSpec | null;
  /** 견줄 때의 왼쪽(전)과 오른쪽(후)의 글. */
  pair: { before: TreeSide; after: TreeSide } | null;
  /** 놓는 차례. 앞의 것이 좋은 자리를 갖는다. */
  names: readonly TreeName[];
  /** 메뉴와 패널이 덮은 너비. */
  inset: { left: number; right: number; top: number };
  /** 머리의 글과 풀이. 이 칸보다 뒤에 서므로 ref 로 받으면 처음 그릴 때 비어 있다. */
  lead: HTMLElement | null;
  foot: HTMLElement | null;
  /** 그리는 색이 바뀌면 달라지는 글. 테마를 읽기 전이면 null 이고 그리지 않는다. */
  look: string | null;
  dark: boolean;
  tipOf: (id: string) => { name: string; words: string | null } | null;
  onPick: (id: string) => void;
}

/** 둘을 이은 가지 이름을 두 줄로 나눌 자리: 가운뎃점 뒤, and 와 和 앞. */
const JOINT = /(?<=[·・])|(?=and |和)/;
/** 이름표를 찾아볼 거리. */
const FAR = { mark: 130, limb: 110 } as const;
const NEAR = 14;
const HALF = { height: 62, gap: 20 } as const;

interface Half { x: number; y: number; title: string; value: string | null }

export function TrimTree({ spec, pair, names, inset, lead, foot, look, dark, tipOf, onPick }: TrimTreeProps): ReactElement {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const busy = useRef<TreeMarks['busy']>([]);
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [halves, setHalves] = useState<Half[]>([]);
  const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null);
  const [size, setSize] = useState('');

  useBeforePaint(() => {
    const parts = [canvas.current, lead, foot].filter((el) => el !== null);
    const sizes = new ResizeObserver(() => setSize(parts.map((el) => `${el.offsetWidth}x${el.offsetHeight}`).join(' ')));
    for (const el of parts) sizes.observe(el);
    return () => sizes.disconnect();
  }, [lead, foot]);

  useBeforePaint(() => {
    const cv = canvas.current;
    const c = look === null ? null : cv?.getContext('2d');
    if (!cv || !c || !lead || !foot) return;
    const [w, h] = [cv.offsetWidth, cv.offsetHeight];
    if (w === 0 || h === 0) return;
    const css = getComputedStyle(cv);
    const known = new Map<string, string>();
    const color = (name: string): string => {
      const has = known.get(name) ?? css.getPropertyValue(`--${name}`).trim();
      known.set(name, has);
      return has;
    };
    const dots = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dots);
    cv.height = Math.round(h * dots);
    c.scale(dots, dots);

    const left = inset.left;
    const right = w - inset.right;
    const text = { right: lead.offsetLeft + lead.offsetWidth, bottom: lead.offsetTop + lead.offsetHeight };
    const by = foot.offsetTop - 20;
    const sides = pair ? [pair.before.spec, pair.after.spec] : [spec];
    const wide = (right - left) / sides.length;
    const room = by - (pair ? text.bottom + HALF.height + HALF.gap : inset.top + 16);
    let H = Math.max(120, Math.min(pair ? 420 : 620, room, wide / 1.24));
    const middle = (i: number): number => left + wide * (i + 0.5) + H * 0.03;
    const scene = (): TreeMarks[] => {
      c.clearRect(0, 0, w, h);
      sides.forEach((_, i) => sky(c, color, middle(i) + 4, by - H * 0.58, H * 0.54));
      land(c, color, by, w, h);
      return sides.flatMap((s, i) => (s === null ? [] : [drawTree(c, color, s, { x: middle(i), y: by, h: H, k: H / 480 }, dark)]));
    };
    let drawn = scene();
    if (drawn.length === 0) return;
    // 머리의 글에 닿지 않는 가장 큰 나무
    for (let i = 0; i < 12 && !pair && drawn[0].busy.some(([x, y]) => x < text.right + 10 && y < text.bottom + 10); i += 1) { H *= 0.94; drawn = scene(); }
    busy.current = drawn.flatMap((m) => m.busy);

    // 글꼴과 자간이 걸린 그대로의 크기. 놓기 전에는 가려져 있다.
    const measured = [...(cv.parentElement?.querySelectorAll<HTMLElement>('[data-name]') ?? [])].map((el): Label => {
      const limb = el.dataset.look === 'limb';
      const [height, lines] = [el.offsetHeight / (el.dataset.split === undefined ? 1 : 2), [...el.querySelectorAll('span')].map((s) => s.offsetWidth)];
      const size = { width: lines.length > 1 ? lines.reduce((a, n) => a + n, 0) : el.offsetWidth, height };
      return { id: el.dataset.name!, ...size, far: limb ? FAR.limb : FAR.mark, limb, split: lines.length > 1 ? { width: Math.max(...lines), height: height * 2 } : undefined };
    });
    const at = placeLabels(measured, drawn[drawn.length - 1], { left: pair ? left + wide : left, right, top: inset.top + 8, bottom: by + 8, lead: text });
    c.strokeStyle = color('ink');
    c.lineWidth = 1;
    c.globalAlpha = 0.6;
    for (const { x, y, width, height, from, limb } of at) {
      if (limb) continue;
      c.beginPath();
      c.moveTo(...from);
      c.lineTo(Math.max(x, Math.min(x + width, from[0])), Math.max(y, Math.min(y + height, from[1])));
      c.stroke();
    }
    c.globalAlpha = 1;
    setPlaced(at);
    setHalves(pair ? [pair.before, pair.after].map(({ title, value }, i) => ({ x: middle(i), y: Math.max(text.bottom + HALF.gap, by - H * 1.14 - HALF.height), title, value })) : []);
  }, [spec, pair, names, inset, look, dark, size, lead, foot]);

  const nearest = (e: PointerEvent): string | null => {
    const box = e.currentTarget.getBoundingClientRect();
    const [px, py] = [e.clientX - box.left, e.clientY - box.top];
    let best: string | null = null;
    let most = NEAR;
    for (const [x, y, id] of busy.current) {
      const far = id === null ? NEAR : Math.hypot(x - px, y - py);
      if (far < most) { most = far; best = id; }
    }
    return best;
  };
  const move = (e: PointerEvent): void => {
    const id = nearest(e);
    const box = e.currentTarget.getBoundingClientRect();
    setTip(id === null ? null : { id, x: e.clientX - box.left, y: e.clientY - box.top });
  };
  const spots = new Map(placed.map((p) => [p.id, p]));
  const said = tip && tipOf(tip.id);
  return (
    <>
      <canvas ref={canvas} className="trim-canvas" {...(spec === null ? { 'aria-hidden': true } : { role: 'img', 'aria-label': t('ui:trim.picture') })} onPointerMove={move} onPointerLeave={() => setTip(null)} onPointerUp={(e) => { const id = nearest(e); if (id !== null) onPick(id); }} />
      {halves.map((half, i) => <p key={i} className="trim-half" style={{ left: half.x, top: half.y }}><span>{half.title}</span>{half.value === null ? null : <b>{half.value}</b>}</p>)}
      {names.map(({ id, text, count, look: kind }) => {
        const spot = spots.get(id);
        const own = { 'data-name': id, 'data-look': kind, style: spot ? { left: spot.x, top: spot.y } : { visibility: 'hidden' as const } };
        return kind === 'limb'
          ? <span key={id} className="trim-limb" data-split={spot?.split ? '' : undefined} {...own}>{text.split(JOINT).map((part, i, all) => <span key={part}>{part}{i === all.length - 1 ? <> <small>{count}</small></> : null}</span>)}</span>
          : <button key={id} type="button" className="trim-mark" data-tip={text} data-tip-cut="" onClick={() => onPick(id)} {...own}>{text}</button>;
      })}
      {said && tip ? <p className="trim-tip" style={{ left: tip.x, top: tip.y }}><b>{said.name}</b>{said.words}</p> : null}
    </>
  );
}

/** 나무 뒤의 원. 눈금을 두는 테마에서는 이번 달의 눈금이 밝다. */
function sky(c: CanvasRenderingContext2D, color: (name: string) => string, x: number, y: number, r: number): void {
  c.fillStyle = color('disc');
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
  if (color('trim-hours') === '') return;
  const month = new Date().getMonth();
  c.lineCap = 'round';
  for (let i = 0; i < 12; i += 1) {
    const a = i * Math.PI / 6 - Math.PI / 2;
    c.strokeStyle = color(i === month ? 'brand-mark' : 'dim');
    c.globalAlpha = i === month ? 1 : 0.45;
    c.lineWidth = i === month ? 4 : 2;
    c.beginPath();
    c.moveTo(x + Math.cos(a) * r * 0.94, y + Math.sin(a) * r * 0.94);
    c.lineTo(x + Math.cos(a) * r * 0.98, y + Math.sin(a) * r * 0.98);
    c.stroke();
  }
  c.globalAlpha = 1;
}

function land(c: CanvasRenderingContext2D, color: (name: string) => string, by: number, w: number, h: number): void {
  const soil = c.createLinearGradient(0, by - 10, 0, h);
  soil.addColorStop(0, color('soil'));
  soil.addColorStop(1, color('soil-low'));
  c.fillStyle = soil;
  c.beginPath();
  c.moveTo(0, by + 14);
  c.bezierCurveTo(w * 0.25, by - 12, w * 0.6, by - 10, w, by + 18);
  c.lineTo(w, h);
  c.lineTo(0, h);
  c.fill();
}
