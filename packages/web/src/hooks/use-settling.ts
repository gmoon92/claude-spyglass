/**
 * hooks/use-settling.ts — 누른 뒤 제자리를 찾아가는 모습: 남는 것은 미끄러지고, 새것은 옅게 나타나고, 빠지는 것은 있던 자리에서 옅어진다
 *
 * 바뀐 것은 한 번에 다 바뀌어 있고 보이는 자리와 짙기만 움직인다. 도중에 또 누르면 지금 보이는 자리와 짙기에서 다시 간다.
 * 사라지는 것은 베낀 모습이라 눌리지도 읽히지도 않는다. 「동작 줄이기」이거나 animate 가 없으면 바로 바뀐다.
 * 길이는 themes/base.css 의 --move(자리)와 --quick(짙기)이다. 열고 펼치는 것은 lib/opening.ts.
 */
import { useEffect, useRef, type RefObject } from 'react';
import { useBeforePaint } from './use-before-paint';
import { canMove, EASE, EASE_SHUT, msOf } from '../lib/opening';

/** 보이던 바탕. 베낀 것은 이름표(고른 줄, 패널)를 떼므로 그것으로 정해지던 바탕을 함께 잃는다. */
type Ground = Record<'backgroundColor' | 'boxShadow' | 'backdropFilter', string>;
interface Seen { el: HTMLElement; box: DOMRect; dim: number; scrolled: [number, number][]; ground?: Ground }
type Looked = Map<string, Seen>;

const moving = new WeakMap<Element, Animation[]>();
/** 옅어지는 중인 것. 이름이 같은 것이 돌아오면 그 짙기에서 잇는다. */
const ghosts = new Map<HTMLElement, { name: string; place: Element | null }>();

const play = (el: HTMLElement, frames: Keyframe[], length: '--move' | '--quick', easing = EASE): Animation => {
  const run = el.animate(frames, { duration: msOf(el, length), easing, fill: easing === EASE_SHUT ? 'forwards' : 'none' });
  moving.set(el, [...(moving.get(el) ?? []), run]);
  return run;
};
const stop = (el: Element): void => { moving.get(el)?.forEach((a) => a.cancel()); moving.delete(el); };

/** 지금 보이는 자리와 짙기. 떼이면 굴린 만큼을 잃으므로 함께 적는다. */
function see(el: HTMLElement): Seen {
  const { opacity, backgroundColor, boxShadow, backdropFilter = '' } = getComputedStyle(el);
  return {
    el, box: el.getBoundingClientRect(), dim: moving.has(el) ? Number(opacity) : 1, ground: { backgroundColor, boxShadow, backdropFilter },
    scrolled: [...el.querySelectorAll('*')].flatMap((n, i): [number, number][] => (n.scrollTop ? [[i, n.scrollTop]] : [])),
  };
}

/** 굴리는 칸에서 보이는 만큼. 그 밖에 있던 것은 미끄러져 오지 않는다. */
function windowOf(place: Element): { top: number; bottom: number } {
  let [top, bottom] = [0, window.innerHeight];
  for (let el: Element | null = place; el; el = el.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(el).overflowY)) continue;
    const box = el.getBoundingClientRect();
    [top, bottom] = [Math.max(top, box.top), Math.min(bottom, box.bottom)];
  }
  return { top, bottom };
}
const isIn = (box: DOMRect, view: { top: number; bottom: number }): boolean => box.height > 0 && box.bottom > view.top && box.top < view.bottom;

let copied = 0;
/** 베낀 것의 id 를 새 이름으로 바꾼다. 그림의 자르기와 무늬는 id 로 서로를 찾으므로(url(#…)) 가리키는 쪽도 함께 바꾼다. */
function rename(all: readonly Element[]): void {
  const named = all.filter((n) => n.id !== '');
  if (named.length === 0) return;
  copied += 1;
  const to = new Map(named.map((n) => [n.id, `${n.id}-closing${copied}`]));
  for (const n of all) {
    for (const { name, value } of [...n.attributes]) {
      if (name === 'id') n.id = to.get(value) ?? value;
      else if (value.includes('#')) n.setAttribute(name, value.replace(/#([^)"'\s]+)/g, (whole, id: string) => (to.has(id) ? `#${to.get(id)}` : whole)));
    }
  }
}

/** 떼인 것을 베껴 보던 자리에 놓고 옅게 지운다. 그림(canvas)은 베껴지지 않아 따로 옮긴다. */
function fade({ el, box, dim, scrolled, ground }: Seen, parent: Element, name: string, isOver = false): void {
  if (!canMove(el) || box.width === 0 || box.height === 0) return;
  const copy = el.cloneNode(true) as HTMLElement;
  const drawn = el.querySelectorAll('canvas');
  copy.querySelectorAll('canvas').forEach((c, i) => { if (drawn[i].width && drawn[i].height) c.getContext('2d')?.drawImage(drawn[i], 0, 0); });
  const all = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
  rename(all);
  for (const n of all) {
    for (const mark of ['data-list-row', 'data-slides', 'data-panel', 'aria-current']) n.removeAttribute(mark);
    // 새로 놓인 것이라 @starting-style 을 타면 속이 사라졌다 다시 나타난다.
    if (n.style) Object.assign(n.style, { animation: 'none', transition: 'none' });
  }
  copy.setAttribute('aria-hidden', 'true');
  copy.setAttribute('inert', '');
  // 접히는 상세의 data-closing 은 불투명한 바탕을 입으므로(assets/css/app-feel.css) 이름을 달리한다.
  copy.dataset.fading = '';
  Object.assign(copy.style, ground, { position: 'absolute', inset: 'auto', left: '0', top: '0', margin: '0', width: `${box.width}px`, height: `${box.height}px`, maxHeight: 'none', boxSizing: 'border-box', transform: 'none', pointerEvents: 'none' });
  // 줄은 맨 앞에 두어 밑에서 올라오는 것이 그 위를 덮게 하고, 떠 있던 것은 그대로 위에 둔다.
  if (isOver) parent.append(copy); else parent.prepend(copy);
  const inside = copy.querySelectorAll('*');
  for (const [i, top] of scrolled) inside[i].scrollTop = top;
  const at = copy.getBoundingClientRect();
  Object.assign(copy.style, { left: `${box.left - at.left}px`, top: `${box.top - at.top}px` });
  ghosts.set(copy, { name, place: parent });
  play(copy, [{ opacity: dim }, { opacity: 0 }], '--quick', EASE_SHUT).onfinish = () => gone(copy);
}
const solidOf = (color: string): number => (color === '' || color === 'transparent' ? 0 : Number(/^rgba\(.*,\s*([\d.]+)\)$/.exec(color)?.[1] ?? /\/\s*([\d.]+)\)$/.exec(color)?.[1] ?? 1));
/** 목록의 바탕색. 미끄러지는 줄이 이것을 입어 옅어지는 글과 포개져 보이지 않는다. */
function groundOf(place: Element): string {
  for (let el: Element | null = place; el; el = el.parentElement) {
    const color = getComputedStyle(el).backgroundColor;
    if (solidOf(color) === 1) return color;
  }
  return getComputedStyle(place).getPropertyValue('--face').trim();
}
function gone(copy: HTMLElement): void { stop(copy); ghosts.delete(copy); copy.remove(); }

function look(els: Iterable<HTMLElement>, nameOf: (el: HTMLElement) => string, place: Element | null): Looked {
  const seen: Looked = new Map();
  for (const [copy, of] of ghosts) if (of.place === place) seen.set(of.name, see(copy));
  // 긴 목록에서 안 보이는 것은 자리만 적고 속까지 읽지 않는다.
  const view = place && windowOf(place);
  for (const el of els) {
    const box = el.getBoundingClientRect();
    seen.set(nameOf(el), !view || isIn(box, view) ? see(el) : { el, box, dim: 1, scrolled: [] });
  }
  return seen;
}

/** 본 것에서 지금 있는 것으로 잇는다. from 은 새것이 나타나는 모습이고, 안 주면 옅은 데서 나타난다. */
function settle(was: Looked, els: readonly HTMLElement[], nameOf: (el: HTMLElement) => string, place: Element, from?: Keyframe): void {
  const view = windowOf(place);
  els.forEach(stop);
  const now = els.map((el): [HTMLElement, DOMRect] => [el, el.getBoundingClientRect()]);
  const stays = new Set(els.map(nameOf));
  const left: DOMRect[] = [];
  for (const [name, seen] of was) {
    const isGhost = ghosts.has(seen.el);
    if (isGhost && stays.has(name)) gone(seen.el);
    else if (!isGhost && !stays.has(name) && !seen.el.isConnected && isIn(seen.box, view)) { fade(seen, place, name); left.push(seen.box); }
  }
  const ground = groundOf(place);
  for (const [el, box] of now) {
    if (!canMove(el) || !isIn(box, view)) continue;
    const seen = was.get(nameOf(el));
    const worn = ground && solidOf(getComputedStyle(el).backgroundColor) === 0 ? { backgroundColor: ground } : {};
    if (!seen && from) { play(el, [from, { transform: 'none', opacity: 1 }], '--move'); continue; }
    // 긴 목록의 먼 데서 오는 줄은 미끄러지지 않는다. 빠진 줄의 자리에 서면 바탕으로 덮어 두 글이 포개지지 않게 한다.
    if (!seen || (!from && !isIn(seen.box, view))) {
      const over = left.some((b) => Math.abs(b.top - box.top) < box.height && Math.abs(b.left - box.left) < box.width) ? worn : {};
      play(el, [{ opacity: 0, ...over }, { opacity: 1, ...over }], '--quick');
      continue;
    }
    const [x, y] = [seen.box.left - box.left, seen.box.top - box.top];
    if (x || y) play(el, [{ transform: `translate(${x}px, ${y}px)`, ...worn }, { transform: 'none', ...worn }], '--move');
    if (seen.dim < 1) play(el, [{ opacity: seen.dim }, { opacity: 1 }], '--quick');
  }
}

/** 바뀌기 직전에 적고(그리는 중) 바뀐 뒤 화면에 그려지기 전에 잇는다. */
function useSettle(key: string, before: () => Looked | null, after: (was: Looked) => void): void {
  const last = useRef(key);
  const was = useRef<Looked | null>(null);
  if (last.current !== key) was.current = before();
  useBeforePaint(() => {
    if (last.current === key) return;
    last.current = key;
    const seen = was.current;
    was.current = null;
    if (seen) after(seen);
  }, [key]);
}

const rowName = (el: HTMLElement): string => el.dataset.slides ?? '';
const rowsIn = (box: Element): HTMLElement[] => [...box.querySelectorAll<HTMLElement>('[data-slides]')];

/**
 * 거르기, 정렬, 제외와 되돌리기. 줄마다 data-slides 에 바뀌지 않는 이름을 적는다.
 * @param box 줄을 담은 칸. 빠지는 줄의 모습도 이 안에 잠깐 놓인다.
 * @param key 눌러서 바뀐 차례. 이것이 바뀐 그리기에서만 움직인다. 새 기록이 들어와 밀린 것으로는 움직이지 않게, 줄의 이름을 이어 붙여 주지 않는다.
 */
export function useRowsSlide(box: RefObject<HTMLElement>, key: string): void {
  useSettle(key, () => box.current && look(rowsIn(box.current), rowName, box.current), (was) => { if (box.current) settle(was, rowsIn(box.current), rowName, box.current); });
}

/**
 * 떠 있는 고르기, 단추에서 뜨는 카드, 안내 카드. 닫으면 크기를 그대로 둔 채 제자리에서 옅어진다. 여는 모습은 저마다의 CSS 다.
 * 여닫는 것을 쥔 부품이 부른다. 닫히며 함께 떼이는 부품 안에서는 돌지 않는다.
 */
export function useFadeShut(ref: RefObject<HTMLElement>, open: boolean): void {
  const parent = useRef<Element | null>(null);
  const copies = useRef<HTMLElement[]>([]);
  useSettle(String(open), () => {
    const el = open ? null : ref.current;
    parent.current = el?.parentElement ?? null;
    return new Map(el ? [['', see(el)]] : []);
  }, (was) => {
    copies.current.forEach(gone);
    copies.current = [];
    const [seen] = was.values();
    if (!seen) return;
    const held = new Set(ghosts.keys());
    fade(seen, parent.current?.isConnected ? parent.current : document.body, '', true);
    copies.current = [...ghosts.keys()].filter((g) => !held.has(g));
  });
  useEffect(() => () => copies.current.forEach(gone), []);
}

/** el 보다 밑에 오는 것. el 에서 until 까지 올라가며 뒤의 형제를 모은다. until 안에 없으면 바로 옆의 형제만 본다. */
function below(el: Element, until: string): HTMLElement[] {
  const all: HTMLElement[] = [];
  const end = el.closest(until) ?? el.parentElement;
  for (let at: Element | null = el; at && at !== end; at = at.parentElement) {
    for (let next = at.nextElementSibling; next; next = next.nextElementSibling) if (next instanceof HTMLElement && !ghosts.has(next)) all.push(next);
  }
  return all;
}

/**
 * 접고 펴기. 누른 줄은 그대로 있고, 펴면 밑의 것이 옛 자리에서 미끄러지고 속은 옅게 나타난다. 접으면 바로 바뀐다.
 * @param fold 누르는 줄과 속을 함께 담은 칸. 속은 이 칸의 마지막 자식이다.
 * @param until 밑의 것을 어디까지 볼까. 함께 굴리는 칸의 선택자.
 */
export function useFoldSlide(fold: RefObject<HTMLElement>, open: boolean, until: string): void {
  const names = useRef(new Map<HTMLElement, string>());
  const inner = (): HTMLElement[] => [...(fold.current?.children ?? [])].filter((el): el is HTMLElement => el instanceof HTMLElement && !ghosts.has(el)).slice(1);
  const nameOf = (el: HTMLElement): string => names.current.get(el) ?? 'in';
  useSettle(String(open), () => {
    if (!fold.current) return null;
    const under = below(fold.current, until);
    names.current = new Map(under.map((el, i) => [el, String(i)]));
    return look([...under, ...inner()], nameOf, fold.current);
  }, (was) => {
    if (!fold.current) return;
    const els = [...names.current.keys()].filter((el) => el.isConnected).concat(inner());
    // 접으면 패널의 테두리가 바로 줄어 미끄러지는 글이 밖에 보인다. 그래서 접을 때는 바로 바뀐다.
    if (open) settle(was, els, nameOf, fold.current);
    else els.forEach(stop);
  });
}

const panelName = (el: HTMLElement): string => el.dataset.panel ?? '';
const panelsNow = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.panels > [data-panel]')];

/**
 * 켠 패널은 오른쪽에서 들어오고, 끈 패널은 그 자리에서 옅어지고, 남은 패널은 미끄러진다. 본문은 그 전에 한 번 비켜 있다.
 * 장면을 옮겨 바뀐 것은 옅게 들어오므로(opening 의 useSceneFade) 밀지 않는다.
 * @param shown 지금 보이는 패널의 이름
 */
export function usePanelSlide(scene: string, shown: string[]): void {
  const last = useRef(scene);
  const shell = useRef<HTMLElement | null>(null);
  const alone = useRef<HTMLElement | null>(null);
  useSettle(`${scene}|${shown.join()}`, () => {
    shell.current = document.querySelector<HTMLElement>('.panels');
    return last.current === scene ? look(panelsNow(), panelName, shell.current) : null;
  }, (was) => {
    alone.current?.remove();
    const place = document.querySelector('.panels');
    if (place) { settle(was, panelsNow(), panelName, place, { transform: 'translateX(100%)', opacity: 0.3 }); return; }
    // 마지막 패널을 끄면 담던 칸도 없다. 그 칸이 남으면 본문이 계속 비켜 있으므로, 본문 위에 뜨는 모습(data-over)으로 베껴 세운다.
    if (!shell.current || !canMove(shell.current)) return;
    const holder = shell.current.cloneNode(false) as HTMLElement;
    holder.setAttribute('aria-hidden', 'true');
    holder.dataset.over = '';
    holder.style.pointerEvents = 'none';
    document.body.append(holder);
    for (const [name, seen] of was) if (!ghosts.has(seen.el)) fade(seen, holder, name);
    const end = moving.get(holder.firstElementChild ?? holder)?.at(-1);
    if (!end) { holder.remove(); return; }
    alone.current = holder;
    const fading = end.onfinish;
    end.onfinish = (e) => { fading?.call(end, e); holder.remove(); };
  });
  useEffect(() => () => alone.current?.remove(), []);
  useEffect(() => { last.current = scene; }, [scene]);
}
