/** 그림이 피할 자리 — 글의 칸이 새것으로 바뀌어도 지금 선 글의 밑에서 재는가 */
import { act, useRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Inset } from '../../../themes/types';
import { useRoom } from '../use-room';

const FRAME: Inset = { top: 52, left: 216, right: 304, bottom: 12 };
const rect = (left: number, top: number, width: number, height: number): DOMRect => ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;

let room: Inset;
let root: Root;
let box: HTMLDivElement;
/** 지금 지켜보는 칸과 그때 부를 것. 떼어 낸 칸은 크기가 바뀌지 않으므로 부르지 않는다. */
let watching: { el: Element; tell: () => void }[];

function Scene({ words, height, middle, limits }: { words: 'now' | 'past' | null; height: number; middle?: boolean; limits?: string }): ReactElement {
  const lead = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const blank = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLButtonElement>(null);
  room = useRoom({ lead, dock, blank, limits: line }, FRAME, { shown: 'same', round: false, asked: false, docked: 'same', drawn: true });
  return (
    <section>
      {words && <div key={words} className="lead" ref={lead} data-height={height}><button type="button">글</button></div>}
      {middle && <div className="middle" ref={blank} data-height={762}><button type="button">가운데</button></div>}
      {limits && <button key={limits} type="button" className="limits" ref={line}><code>{limits}</code></button>}
    </section>
  );
}
const show = (scene: Parameters<typeof Scene>[0]): void => act(() => root.render(<Scene {...scene} />));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  watching = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(private tell: () => void) {}
    observe(el: Element): void { watching.push({ el, tell: this.tell }); }
    disconnect(): void { watching = watching.filter((w) => w.tell !== this.tell); }
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return Number(this.dataset.height ?? 0); });
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return this.className === 'lead' ? 68 : 0; });
  vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (this: HTMLElement) { return this.parentElement; });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.tagName === 'SECTION') return rect(10, 20, 1200, 762);
    if (this.tagName === 'CODE') return rect(1060, 80, 120, 32);
    return this.tagName === 'BUTTON' ? rect(500, 300, 200, 36) : rect(0, 0, 0, 0);
  });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1200);
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('되감기를 끝내고 선 새 글의 밑에서 그림이 시작한다', () => {
  show({ words: 'now', height: 286 });
  expect(room.top).toBe(68 + 286 + 12);
  show({ words: 'past', height: 108 });
  show({ words: 'now', height: 286 });
  expect(room.top).toBe(68 + 286 + 12);
});

it('새로 선 글이 길어지면 그림도 내려간다', () => {
  show({ words: 'past', height: 108 });
  show({ words: 'now', height: 200 });
  const el = box.querySelector<HTMLElement>('.lead')!;
  el.dataset.height = '286';
  act(() => watching.filter((w) => w.el === el).forEach((w) => w.tell()));
  expect(room.top).toBe(68 + 286 + 12);
});

it('글과 단추의 네모를 그림의 왼쪽 위에서 재어 준다', () => {
  show({ words: 'now', height: 286 });
  expect(room.over).toEqual({ left: 490, top: 280, right: 690, bottom: 316 });
  expect(room.say).toBe(690);
});

it('기록이 없어 가운데에 선 글도 네모로 주고, 그림의 위는 줄지 않는다', () => {
  show({ words: null, height: 0, middle: true });
  expect(room.over).toEqual({ left: 490, top: 280, right: 690, bottom: 316 });
  expect([room.top, room.say]).toEqual([72, 0]);
});

it('글이 없으면 네모도 없고, 값이 같으면 같은 객체다', () => {
  show({ words: 'now', height: 286 });
  const was = room.over;
  show({ words: 'now', height: 286 });
  expect(room.over).toBe(was);
  show({ words: null, height: 0 });
  expect(room.over).toBeUndefined();
});

it('한도 줄은 오른쪽 끝에서 잰 너비와 밑을 주고, 늦게 와도 글의 네모는 같은 객체다', () => {
  show({ words: 'now', height: 286 });
  expect(room.corner).toBeUndefined();
  const was = room.over;
  show({ words: 'now', height: 286, limits: '46%' });
  expect(room.corner).toEqual({ reach: 150, bottom: 92 });
  expect(room.over).toBe(was);
  const corner = room.corner;
  show({ words: 'now', height: 286, limits: '47%' });
  expect(room.corner).toBe(corner);
  show({ words: 'now', height: 286 });
  expect(room.corner).toBeUndefined();
});
