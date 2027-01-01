/** 열리고 닫히는 모습 — 누른 자리로 접히고, 빠르게 누르면 마지막이 이긴다. 메뉴와 패널은 바뀐 것만 미끄러진다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, useRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useMenuSlide, useOpenFromPress, usePanelSlide } from '../opening';

let root: Root;
let host: HTMLElement;
let calm = false;
let moves: { el: Element; frames: Keyframe[]; end: () => void }[];
const show = (node: ReactElement) => act(async () => { root.render(node); });
const ghosts = () => [...document.querySelectorAll<HTMLElement>('[data-closing]')];
const press = () => { const e = new MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 200 }); document.body.dispatchEvent(e); };

function Today({ opened }: { opened: string | null }): ReactElement {
  const place = useRef<HTMLDivElement>(null);
  useOpenFromPress(place, '.detail', opened, '.band');
  return <div ref={place} className="today"><div className="band" />{opened && <div key={opened} className="detail">{opened}</div>}</div>;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  [moves, calm] = [[], false];
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('motion') && calm, addEventListener: () => undefined, removeEventListener: () => undefined }));
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value(this: Element, frames: Keyframe[]) {
    const animation = { onfinish: null as (() => void) | null };
    moves.push({ el: this, frames, end: () => animation.onfinish?.() });
    return animation;
  } });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.className === 'band' ? new DOMRect(0, 0, 1000, 120) : this.className === 'detail' ? new DOMRect(0, 80, 1000, 700) : new DOMRect(0, 0, 1000, 600);
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('닫으면 보이던 만큼만 누른 자리로 접히고, 다 접히면 사라진다', async () => {
  await show(<Today opened={null} />);
  press();
  await show(<Today opened="a" />);
  await show(<Today opened={null} />);
  expect(host.querySelector('.detail')).toBeNull();
  expect(ghosts().map((g) => [g.textContent, g.style.top, g.style.height, g.getAttribute('aria-hidden')])).toEqual([['a', '120px', '480px', 'true']]);
  expect(moves.at(-1)!.frames.at(-1)!.clipPath).toBe('inset(56px 676px 376px 276px round 14px)');
  moves.at(-1)!.end();
  expect(ghosts()).toEqual([]);
});
it('접히는 동안 다른 것을 열면 접히던 것은 바로 사라진다', async () => {
  await show(<Today opened={null} />);
  press();
  await show(<Today opened="a" />);
  await show(<Today opened={null} />);
  press();
  await show(<Today opened="b" />);
  expect(ghosts()).toEqual([]);
  expect(host.querySelector('.detail')!.textContent).toBe('b');
});
it('다른 것으로 바꿔 열거나, 자판으로 열었거나, 「동작 줄이기」면 접지 않는다', async () => {
  await show(<Today opened="key" />);
  await show(<Today opened={null} />);
  expect(ghosts()).toEqual([]);
  press();
  await show(<Today opened="a" />);
  await show(<Today opened="b" />);
  expect(ghosts()).toEqual([]);
  calm = true;
  press();
  await show(<Today opened="c" />);
  await show(<Today opened={null} />);
  expect(ghosts()).toEqual([]);
});
it('메뉴가 접히면 본문이 옛 자리에서 미끄러져 온다. 처음에는 움직이지 않는다', async () => {
  const Win = ({ left }: { left: number }): ReactElement => { useMenuSlide(left); return <div className="win" data-spread><nav className="win-side"><i /></nav><div className="today-lead" /></div>; };
  await show(<Win left={200} />);
  expect(moves).toEqual([]);
  await show(<Win left={84} />);
  expect(moves.map((m) => [m.el.className || m.el.tagName, m.frames[0].transform])).toEqual([['today-lead', 'translateX(116px)'], ['I', 'translateX(12px)']]);
});
it('켠 패널만 오른쪽에서 들어오고, 장면을 옮기면 밀지 않는다', async () => {
  const Side = ({ scene, on }: { scene: string; on: string[] }): ReactElement => { usePanelSlide(scene, on); return <div className="panels">{on.map((id) => <p key={id} data-panel={id} />)}</div>; };
  await show(<Side scene="today" on={['a']} />);
  await show(<Side scene="today" on={['a', 'b']} />);
  expect(moves.map((m) => (m.el as HTMLElement).dataset.panel)).toEqual(['b']);
  await show(<Side scene="talk" on={['c']} />);
  expect(moves).toHaveLength(1);
});
