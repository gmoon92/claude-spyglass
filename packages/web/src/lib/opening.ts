/**
 * lib/opening.ts — 열리고 바뀌는 모습: 상세는 누른 자리에서 펼쳐지고 그 자리로 접힌다. 장면은 옅게 이어지고, 메뉴와 패널은 미끄러져 온다
 *
 * 누름을 기다리게 하지 않는다. 내용은 처음부터 다 있고 보이는 모양만 움직인다. 빠르게 여러 번 누르면 마지막 것이 이긴다.
 * 자리(transform), 자르기(clip-path), 짙기(opacity)만 바꾼다. 너비를 장마다 바꾸면 글이 장마다 다시 접힌다.
 * 「동작 줄이기」면 바로 바뀐다. 길이는 themes/base.css 의 --move 와, 접을 때의 --shut 이다.
 */
import { useEffect, useRef, type RefObject } from 'react';
import { useBeforePaint } from '../hooks/use-before-paint';
import { prefersReducedMotion } from './reduced-motion';

interface Press { left: number; right: number; top: number; bottom: number; at: number }

/** 누르고 이만큼 지나 열린 것은 그 누름이 연 것이 아니다. */
const PRESS_MS = 800;
/** 그림을 누르면 단추가 없으므로 그 점의 둘레에서 펼친다. */
const AROUND = 24;
/** 처음 보이는 조각의 가장 작은 크기. */
const LEAST = 40;
const SCENE_PART = 0.7;
const EASE = 'cubic-bezier(.2, .8, .2, 1)';
/** 접히는 것은 끝으로 갈수록 빨라진다. 사람은 이미 다음 것을 보고 있다. */
const EASE_SHUT = 'cubic-bezier(.4, 0, 1, 1)';

let press: Press | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const box = target?.closest('canvas') ? null : target?.closest('button, a')?.getBoundingClientRect();
    press = box ? { left: box.left, right: box.right, top: box.top, bottom: box.bottom, at: e.timeStamp }
      : { left: e.clientX - AROUND, right: e.clientX + AROUND, top: e.clientY - AROUND, bottom: e.clientY + AROUND, at: e.timeStamp };
  }, true);
}

/** 길이는 테마를 단 요소 안에서만 읽힌다. 장면을 담은 틀은 그 바깥이다. */
const msOf = (el: Element, name: '--move' | '--shut' = '--move'): number => parseFloat(getComputedStyle(el.closest('[data-theme]') ?? document.querySelector('[data-theme]') ?? el).getPropertyValue(name)) * 1000 || 0;
const canMove = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && typeof el.animate === 'function' && !prefersReducedMotion();

/** 처음 보이는 조각이 네 변에서 얼마나 안쪽인가. 누른 자리가 열릴 칸의 밖이어도 칸 안의 가장 가까운 곳이다. */
export function cutOf(from: Omit<Press, 'at'>, box: { left: number; right: number; top: number; bottom: number }): [number, number, number, number] {
  const cut = (inside: number, size: number): number => Math.max(0, Math.min(size - LEAST, inside));
  const [width, height] = [box.right - box.left, box.bottom - box.top];
  return [cut(from.top - box.top, height), cut(box.right - from.right, width), cut(box.bottom - from.bottom, height), cut(from.left - box.left, width)];
}

const insetOf = (cuts: number[], round: number): string => `inset(${cuts.map((n) => `${n}px`).join(' ')} round ${round}px)`;

interface Closing { el: HTMLElement; from: Press; box: DOMRect; seen: { left: number; right: number; top: number; bottom: number }; scrolled: [Element, number][] }

/** 떼이면 자리와 굴린 만큼을 잃으므로 떼이기 전에 적어 둔다. */
function beforeClose(el: HTMLElement, from: Press, place: HTMLElement, band: string): Closing | null {
  const box = el.getBoundingClientRect();
  const around = place.getBoundingClientRect();
  const under = place.querySelector(band)?.getBoundingClientRect();
  const seen = {
    left: Math.max(box.left, around.left), right: Math.min(box.right, around.right),
    top: Math.max(box.top, around.top, under?.height ? under.bottom : 0), bottom: Math.min(box.bottom, around.bottom),
  };
  if (seen.right <= seen.left || seen.bottom <= seen.top) return null;
  return { el, from, box, seen, scrolled: [el, ...el.querySelectorAll('*')].flatMap((n): [Element, number][] => (n.scrollTop ? [[n, n.scrollTop]] : [])) };
}

/** 떼인 것을 보던 자리에 다시 놓고 접는다. 눌리지도 읽히지도 않는다. */
function fold({ el, from, box, seen, scrolled }: Closing, place: HTMLElement): () => void {
  const holder = place.cloneNode(false) as HTMLElement;
  holder.setAttribute('aria-hidden', 'true');
  holder.dataset.closing = '';
  const [width, height] = [seen.right - seen.left, seen.bottom - seen.top];
  holder.style.cssText = `position:fixed;z-index:5;left:${seen.left}px;top:${seen.top}px;width:${width}px;height:${height}px;overflow:hidden;pointer-events:none`;
  el.getAnimations?.().forEach((a) => a.cancel());
  el.style.cssText = `position:absolute;inset:auto;left:${box.left - seen.left}px;top:${box.top - seen.top}px;width:${box.width}px;height:${box.height}px;box-sizing:border-box`;
  holder.append(el);
  document.body.append(holder);
  for (const [n, top] of scrolled) n.scrollTop = top;
  const gone = (): void => holder.remove();
  const shut = holder.animate([
    { clipPath: insetOf([0, 0, 0, 0], 0), opacity: 1 }, { opacity: 1, offset: 0.5 }, { clipPath: insetOf(cutOf(from, seen), 14), opacity: 0 },
  ], { duration: msOf(holder, '--shut'), easing: EASE_SHUT, fill: 'forwards' });
  shut.onfinish = gone;
  return gone;
}

/**
 * 열린 것을 마지막에 누른 자리에서 펼치고, 닫으면 그 자리로 접는다. 자판으로 열었으면 CSS 의 모습(밑에서 떠오름) 그대로이고 바로 닫힌다.
 * 다른 것으로 바꿔 열 때는 접지 않고, 새로 열면 접히던 것은 바로 사라진다.
 * @param opened 연 것의 이름. 바뀔 때마다 한 번 펼친다. 닫혀 있으면 null.
 * @param band 열린 것의 위를 덮고 있는 것. 그 밑에 가린 부분은 접는 모습에 나오지 않는다.
 */
export function useOpenFromPress(place: RefObject<HTMLElement>, selector: string, opened: string | null, band: string): void {
  const now = useRef<{ el: HTMLElement; from: Press } | null>(null);
  const closing = useRef<Closing | null>(null);
  const gone = useRef<() => void>();
  if (opened === null && now.current && place.current) closing.current = beforeClose(now.current.el, now.current.from, place.current, band);
  useEffect(() => () => gone.current?.(), []);
  useBeforePaint(() => {
    gone.current?.();
    const shut = opened === null ? closing.current : null;
    [now.current, closing.current] = [null, null];
    if (shut && canMove(shut.el)) { gone.current = fold(shut, place.current!); return; }
    const el = opened === null ? null : place.current?.querySelector(selector) ?? null;
    const from = press;
    press = null;
    if (!canMove(el) || !from || performance.now() - from.at > PRESS_MS) return;
    now.current = { el, from };
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const cuts = cutOf(from, { left, top, right: Math.min(right, window.innerWidth), bottom: Math.min(bottom, window.innerHeight) });
    // 창 밖으로 이어지는 칸은 밑을 그만큼 더 자른다.
    cuts[2] += Math.max(0, bottom - window.innerHeight);
    el.style.animation = 'none';
    el.animate([
      { clipPath: insetOf(cuts, 14), opacity: 0.2 }, { opacity: 1, offset: 0.5 }, { clipPath: insetOf([0, 0, 0, 0], 0), opacity: 1 },
    ], { duration: msOf(el), easing: EASE });
  }, [opened]);
}

/** 장면이 바뀌면 본문과 패널만 옅게 들어온다. 메뉴와 머리는 움직이지 않는다. */
export function useSceneFade(scene: string): void {
  const last = useRef(scene);
  useEffect(() => {
    if (last.current === scene) return;
    last.current = scene;
    for (const el of document.querySelectorAll(FADING)) if (canMove(el)) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: msOf(el) * SCENE_PART, easing: 'ease-out' });
  }, [scene]);
}
const FADING = '.main-layout, .panels';

const slide = (el: Element, frames: Keyframe[]): void => { if (canMove(el)) el.animate(frames, { duration: msOf(el), easing: EASE }); };

/**
 * 메뉴가 접히거나 펴지면 너비는 한 번에 바뀌고, 본문과 메뉴의 글이 옛 자리에서 미끄러져 온다.
 * @param left 메뉴가 차지한 너비(px)
 */
export function useMenuSlide(left: number): void {
  const last = useRef(left);
  useBeforePaint(() => {
    const by = last.current - left;
    last.current = left;
    const win = by ? document.querySelector('.win') : null;
    if (!win) return;
    const body = win.hasAttribute('data-spread') ? '.win-head, .today-lead, .today-dock' : '.win-head, .product-view';
    for (const el of win.querySelectorAll(body)) slide(el, [{ transform: `translateX(${by}px)` }, { transform: 'none' }]);
    const menu = win.querySelector('.win-side');
    if (!menu) return;
    if (by < 0) slide(menu, [{ clipPath: `inset(0 ${-by}px 0 0 round 18px)` }, { clipPath: 'inset(0 0 0 0 round 18px)' }]);
    for (const el of menu.children) slide(el, [{ opacity: 0, transform: `translateX(${Math.sign(by) * 12}px)` }, { opacity: 1, transform: 'none' }]);
  }, [left]);
}

/**
 * 켠 패널은 오른쪽에서 들어온다. 본문은 그 전에 한 번 비켜 있다. 장면을 옮겨 나타난 것은 옅게 들어오므로(useSceneFade) 밀지 않는다.
 * @param shown 지금 보이는 패널의 이름
 */
export function usePanelSlide(scene: string, shown: string[]): void {
  const last = useRef<{ scene: string; shown: string[] }>();
  useBeforePaint(() => {
    const was = last.current;
    last.current = { scene, shown };
    if (was?.scene !== scene) return;
    for (const id of shown) {
      const el = was.shown.includes(id) ? null : document.querySelector(`.panels > [data-panel="${id}"]`);
      if (el) slide(el, [{ transform: 'translateX(100%)', opacity: 0.3 }, { transform: 'none', opacity: 1 }]);
    }
  }, [scene, shown.join()]); // eslint-disable-line react-hooks/exhaustive-deps
}
