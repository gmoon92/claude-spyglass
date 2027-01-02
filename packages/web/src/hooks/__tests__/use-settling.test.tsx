/** 누른 뒤 제자리를 찾아가는 모습 — 남는 것은 보이던 자리에서 미끄러지고, 빠지는 것은 눌리지 않는 채 옅어지고, 잇달아 누르면 마지막이 이긴다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, useRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useFadeShut, useFoldSlide, usePanelSlide, useRowsSlide } from '../use-settling';

interface Move { el: HTMLElement; name: string; frames: Keyframe[]; cancelled: boolean; onfinish: (() => void) | null; cancel: () => void }

let root: Root;
let host: HTMLElement;
let calm: boolean;
let moves: Move[];
/** 움직이는 도중에 누른 것처럼, 지금 보이는 자리를 제자리에서 이만큼 벗어나게 한다. */
let drift: Record<string, number>;
let scrolled: number;

const show = (node: ReactElement) => act(async () => { root.render(node); });
const ghosts = () => [...document.querySelectorAll<HTMLElement>('[data-fading]')];
const since = async (run: () => Promise<unknown>): Promise<Move[]> => { moves = []; await run(); return moves.filter((m) => !m.cancelled); };
const slid = (of: Move[]) => of.flatMap((m) => (m.frames[0].transform ? [[m.name, m.frames[0].transform]] : []));
const cameIn = (of: Move[]) => of.flatMap((m) => (m.frames[0].opacity === 0 ? [m.name] : []));
const wentOut = (of: Move[]) => of.flatMap((m) => (m.frames.at(-1)!.opacity === 0 ? [m.name] : []));

/** 줄의 높이는 10 이고 차례대로 놓인다. 칸은 0~100 만 보인다. */
function boxOf(el: Element): DOMRect {
  const row = el as HTMLElement;
  if (row.dataset.fading !== undefined) return new DOMRect(0, parseFloat(row.style.top) || 0, 50, 10);
  const name = row.dataset.slides ?? row.dataset.panel ?? row.dataset.at;
  if (name === undefined) return new DOMRect(0, 0, 100, 100);
  const all = [...document.querySelectorAll('[data-slides], [data-panel], [data-at]')].filter((n) => !n.closest('[data-fading]'));
  return new DOMRect(0, all.indexOf(row) * 10 - scrolled + (drift[name] ?? 0), 50, 10);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  [moves, calm, drift, scrolled] = [[], false, {}, 0];
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('motion') && calm, addEventListener: () => undefined, removeEventListener: () => undefined }));
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value(this: HTMLElement, frames: Keyframe[]) {
    const move: Move = { el: this, name: this.textContent ?? '', frames, cancelled: false, onfinish: null, cancel() { move.cancelled = true; drift = {}; } };
    moves.push(move);
    return move;
  } });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { return boxOf(this); });
  const styleOf = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const [style, y] = [styleOf(el, pseudo), drift[(el as HTMLElement).dataset.slides ?? '']];
    return y ? Object.assign(Object.create(style) as CSSStyleDeclaration, { transform: `matrix(1, 0, 0, 1, 0, ${y})` }) : style;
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

function Rows({ rows, by }: { rows: string[]; by: string }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  useRowsSlide(box, by);
  return <div ref={box} style={{ background: 'rgb(1, 2, 3)', overflowY: 'auto' }}>{rows.map((r) => <p key={r} data-slides={r} id={r}>{r}</p>)}</div>;
}

/** 떠날 때의 자리. 모두 같은 곡선으로 가므로 여기서 겹치지 않으면 가는 동안에도 겹치지 않는다. */
const startsOf = (of: Move[], rows: string[]): number[] => rows.map((name, i) => i * 10 + Number(/, (-?\d+)px/.exec(String(of.find((m) => m.name === name && m.frames[0].transform)?.frames[0].transform))?.[1] ?? 0));

it('남는 줄은 옛 자리에서 미끄러지고, 새 줄은 바로 위의 줄과 같은 만큼 밀려 있다가 함께 온다. 어느 둘도 겹치지 않는다', async () => {
  await show(<Rows by="1" rows={['b', 'a', 'c']} />);
  const now = await since(() => show(<Rows by="2" rows={['a', 'c', 'd']} />));
  expect(slid(now)).toEqual([['a', 'translate(0px, 10px)'], ['c', 'translate(0px, 10px)'], ['d', 'translate(0px, 10px)']]);
  expect(cameIn(now)).toEqual(['d']);
  expect(startsOf(now, ['a', 'c', 'd'])).toEqual([10, 20, 30]);
  expect(ghosts(), '다른 줄이 지나가는 자리의 줄은 바로 없어진다').toEqual([]);
});
it('남는 줄 사이에 끼는 줄이 들어갈 자리가 없으면 겹치므로 바로 바뀐다', async () => {
  await show(<Rows by="1" rows={['a', 'b', 'c']} />);
  expect(await since(() => show(<Rows by="2" rows={['a', 'x', 'b', 'c']} />))).toEqual([]);
  const fits = await since(() => show(<Rows by="3" rows={['x', 'y', 'c']} />));
  expect(startsOf(fits, ['x', 'y', 'c'])).toEqual([10, 20, 30]);
});
it('아무도 지나가지 않는 줄은 그 자리에서 옅어진다. 눌리지도 읽히지도 않고, 맨 밑 겹에 있고, 다 옅어지면 사라진다', async () => {
  await show(<Rows by="1" rows={['b', 'a']} />);
  const now = await since(() => show(<Rows by="2" rows={['b']} />));
  const [ghost] = ghosts();
  expect(wentOut(now)).toEqual(['a']);
  expect([ghost.textContent, ghost.style.pointerEvents, ghost.getAttribute('aria-hidden'), ghost.hasAttribute('inert'), ghost.id === 'a', ghost.previousSibling]).toEqual(['a', 'none', 'true', true, false, null]);
  now.find((m) => m.el === ghost)!.onfinish!();
  expect(ghosts()).toEqual([]);
});
it('빠지는 줄 안의 그림이 저를 가리키던 자르기는 그대로 저를 가리킨다', async () => {
  const Cut = ({ by }: { by: string }): ReactElement => {
    const box = useRef<HTMLDivElement>(null);
    useRowsSlide(box, by);
    return <div ref={box}><p data-slides="b" />{by === '1' && <div data-slides="a"><svg><defs><clipPath id=":r1:"><rect /></clipPath></defs><g clipPath="url(#:r1:)" /><use href="#:r1:" /><g style={{ fill: 'url("#:r1:")' }} /></svg></div>}</div>;
  };
  await show(<Cut by="1" />);
  await show(<Cut by="2" />);
  const [ghost] = ghosts();
  const { id } = ghost.querySelector('clipPath')!;
  expect(id).not.toBe(':r1:');
  const [cut, filled] = ghost.querySelectorAll('g');
  expect([cut.getAttribute('clip-path'), ghost.querySelector('use')!.getAttribute('href')]).toEqual([`url(#${id})`, `#${id}`]);
  expect(filled.getAttribute('style')).toContain(`#${id}`);
});
it('긴 목록에서는 화면 안의 줄만 들여다본다', async () => {
  const many = Array.from({ length: 200 }, (_, i) => `r${i}`);
  await show(<Rows by="1" rows={many} />);
  const inner = vi.spyOn(Element.prototype, 'querySelectorAll');
  await show(<Rows by="2" rows={many.slice(1)} />);
  expect(inner.mock.contexts.filter((el) => (el as HTMLElement).dataset?.slides !== undefined).length, '보이는 열 줄과, 베끼는 떠나는 한 줄').toBeLessThanOrEqual(11);
});
it('빠지는 것은 이름표를 떼어도 보이던 바탕 그대로 옅어진다', async () => {
  const sheet = document.head.appendChild(document.createElement('style'));
  sheet.textContent = '[data-slides=a] { background-color: rgb(9, 8, 7); box-shadow: 0 0 1px red; }';
  await show(<Rows by="1" rows={['b', 'a']} />);
  await show(<Rows by="2" rows={['b']} />);
  sheet.remove();
  expect([ghosts()[0].style.backgroundColor, ghosts()[0].style.boxShadow]).toEqual(['rgb(9, 8, 7)', '0 0 1px red']);
});
it('빠진 줄의 바로 그 자리에 서는 줄은 반쯤 짙은 데서 나타나고 빠진 줄은 바로 없어진다. 빈 자리에 서는 줄은 옅은 데서 나타난다', async () => {
  await show(<Rows by="1" rows={['a', 'b', 'c']} />);
  const now = await since(() => show(<Rows by="2" rows={['x', 'b', 'c', 'y']} />));
  expect(now.map((m) => [m.name, m.frames[0].opacity, m.frames.at(-1)!.opacity])).toEqual([['x', .5, 1], ['y', 0, 1]]);
  expect(ghosts()).toEqual([]);
});
it('새 기록이 들어와 밀린 줄은 움직이지 않는다', async () => {
  await show(<Rows by="1" rows={['a', 'b']} />);
  expect(await since(() => show(<Rows by="1" rows={['new', 'a', 'b']} />))).toEqual([]);
});
it('움직이는 도중에 또 누르면 앞의 것을 버리고 지금 보이는 자리에서 간다', async () => {
  await show(<Rows by="1" rows={['x', 'a', 'b']} />);
  const first = (await since(() => show(<Rows by="2" rows={['a', 'b']} />))).filter((m) => m.name !== 'x');
  expect(first).toHaveLength(2);
  drift = { a: -4 };
  const second = await since(() => show(<Rows by="3" rows={['a', 'b']} />));
  expect(first.every((m) => m.cancelled)).toBe(true);
  expect(slid(second)).toEqual([['a', 'translate(0px, -4px)']]);
});
it('옅어지던 줄이 돌아오면 사라지던 모습은 없어지고 그 짙기에서 잇는다', async () => {
  await show(<Rows by="1" rows={['b', 'a']} />);
  await show(<Rows by="2" rows={['b']} />);
  ghosts()[0].style.opacity = '0.4';
  const now = await since(() => show(<Rows by="3" rows={['b', 'a']} />));
  expect(ghosts()).toEqual([]);
  expect(now.find((m) => m.name === 'a' && 'opacity' in m.frames[0])!.frames[0].opacity).toBe(0.4);
});
it('목록이 짧아져 굴린 자리가 당겨지면 화면에서 보이던 자리로 견준다', async () => {
  const many = Array.from({ length: 20 }, (_, i) => `r${i}`);
  scrolled = 100;
  await show(<Rows by="1" rows={many} />);
  // 앞의 열 줄이 빠지고 굴린 자리도 그만큼 당겨진다. 보이던 줄은 화면에서 그대로다.
  const box = vi.mocked(Element.prototype.getBoundingClientRect);
  const before = box.getMockImplementation()!;
  box.mockImplementation(function (this: Element) { scrolled = document.querySelectorAll('[data-slides="r0"]').length ? 100 : 0; return before.call(this); });
  expect(slid(await since(() => show(<Rows by="2" rows={many.slice(10)} />)))).toEqual([]);
});
it('목록이 짧아져 줄을 담은 칸째 내려오면 줄이 칸 위의 제목을 덮으므로 바로 바뀐다', async () => {
  // 줄 위에 높이 30 의 제목이 있다. 마지막 줄이 빠지면 20 만큼 굴려 둔 칸이 제자리로 내려온다.
  const many = ['a', 'b', 'c', 'd', 'e'];
  const box = vi.mocked(Element.prototype.getBoundingClientRect);
  const before = box.getMockImplementation()!;
  box.mockImplementation(function (this: Element) {
    const pulled = document.querySelector('[data-slides="e"]') ? 20 : 0;
    scrolled = pulled - 30;
    return this.querySelector('[data-slides]') ? new DOMRect(0, -pulled, 100, 100) : before.call(this);
  });
  await show(<Rows by="1" rows={many} />);
  expect(await since(() => show(<Rows by="2" rows={many.slice(0, 4)} />))).toEqual([]);
  expect(ghosts()).toEqual([]);
});
it('위의 제목 줄이 한 줄 더 접혀 첫 줄이 내려가면, 옛 자리에서 떠난 줄이 늘어난 제목을 덮으므로 바로 바뀐다', async () => {
  const box = vi.mocked(Element.prototype.getBoundingClientRect);
  const before = box.getMockImplementation()!;
  box.mockImplementation(function (this: Element) { scrolled = document.querySelector('[data-slides="d"]') ? 0 : -10; return before.call(this); });
  await show(<Rows by="1" rows={['a', 'b', 'c', 'd']} />);
  expect(await since(() => show(<Rows by="2" rows={['a', 'b', 'c']} />))).toEqual([]);
  expect(ghosts()).toEqual([]);
});
it('첫 줄이 미끄러지는 도중에 또 거르면 바로 바뀌지 않고 지금 보이는 자리에서 간다', async () => {
  await show(<Rows by="1" rows={['x', 'a', 'b', 'c']} />);
  await show(<Rows by="2" rows={['a', 'b', 'c']} />);
  drift = { a: 6, b: 6, c: 6 };
  expect(slid(await since(() => show(<Rows by="3" rows={['a', 'b']} />)))).toEqual([['a', 'translate(0px, 6px)'], ['b', 'translate(0px, 6px)']]);
});
it('화면 밖에서 오는 줄은 먼 데서 오지 않고 바로 위의 줄과 같은 만큼만 온다', async () => {
  const many = Array.from({ length: 20 }, (_, i) => `r${i}`);
  await show(<Rows by="1" rows={many} />);
  const now = await since(() => show(<Rows by="2" rows={many.filter((r) => r !== 'r1')} />));
  expect(slid(now)).toEqual(many.slice(2, 11).map((name) => [name, 'translate(0px, 10px)']));
  expect(cameIn(now)).toEqual(['r10']);
});
it('보이는 줄이 절반 넘게 바뀌면 바로 바뀌고, 사라지던 줄도 남지 않는다', async () => {
  await show(<Rows by="1" rows={['a', 'b', 'c']} />);
  await show(<Rows by="2" rows={['a', 'b']} />);
  expect(ghosts()).toHaveLength(1);
  expect(await since(() => show(<Rows by="3" rows={['x', 'y', 'b']} />))).toEqual([]);
  expect(ghosts()).toEqual([]);
});
it('남은 줄끼리 차례가 바뀌면 줄이 엇갈리며 포개지므로 바로 바뀐다', async () => {
  await show(<Rows by="1" rows={['a', 'b', 'c']} />);
  expect(await since(() => show(<Rows by="2" rows={['c', 'a']} />))).toEqual([]);
  expect(ghosts()).toEqual([]);
});
it('「동작 줄이기」면 바로 바뀐다', async () => {
  calm = true;
  await show(<Rows by="1" rows={['a', 'b']} />);
  expect(await since(() => show(<Rows by="2" rows={['b']} />))).toEqual([]);
  expect(ghosts()).toEqual([]);
});

function Menu({ open }: { open: boolean }): ReactElement {
  const menu = useRef<HTMLDivElement>(null);
  useFadeShut(menu, open);
  return <div>{open && <div ref={menu} data-at="menu" role="menu">고르기</div>}</div>;
}
it('떠 있는 고르기는 닫으면 그 자리에서 옅어지고, 다시 열면 사라지던 것은 바로 없어진다', async () => {
  await show(<Menu open={false} />);
  expect(await since(() => show(<Menu open />))).toEqual([]);
  const now = await since(() => show(<Menu open={false} />));
  expect(wentOut(now)).toEqual(['고르기']);
  expect(ghosts()[0].style.pointerEvents).toBe('none');
  await show(<Menu open />);
  expect(ghosts()).toEqual([]);
});
it('옅어지는 동안 그 부품이 떼이면 함께 없어진다', async () => {
  await show(<Menu open />);
  await show(<Menu open={false} />);
  await show(<p />);
  expect(ghosts()).toEqual([]);
});

function Fold({ open }: { open: boolean }): ReactElement {
  const fold = useRef<HTMLDivElement>(null);
  useFoldSlide(fold, open, '.scroll');
  return <div className="scroll"><p data-at="up">위</p><div><div ref={fold}><button type="button" data-at="head">누른 줄</button>{open && <div data-at="in">속</div>}</div><p data-at="next">다음</p></div><p data-at="last">끝</p></div>;
}
const cutOf = (of: Move[]) => of.flatMap((m) => (m.frames[0].clipPath ? [[m.name, m.frames[0].clipPath, m.frames.at(-1)!.clipPath]] : []));
it('펴면 속은 열린 만큼만 잘려 보이며 나타나고 밑의 것이 미끄러진다. 접으면 거꾸로다. 줄은 바탕을 입지 않는다', async () => {
  await show(<Fold open={false} />);
  const opened = await since(() => show(<Fold open />));
  expect(cameIn(opened)).toEqual(['속']);
  expect(cutOf(opened)).toEqual([['속', 'inset(0 0 10px)', 'inset(0 0 0px)']]);
  expect(slid(opened)).toEqual([['다음', 'translate(0px, -10px)'], ['끝', 'translate(0px, -10px)']]);
  const shut = await since(() => show(<Fold open={false} />));
  expect(wentOut(shut)).toEqual(['속']);
  expect(cutOf(shut)).toEqual([['속', 'inset(0 0 0px)', 'inset(0 0 10px)']]);
  expect(slid(shut)).toEqual([['다음', 'translate(0px, 10px)'], ['끝', 'translate(0px, 10px)']]);
  expect([...opened, ...shut].filter((m) => m.frames[0].backgroundColor)).toEqual([]);
});
it('펴는 도중에 접으면 그때 열린 높이에서 닫힌다', async () => {
  await show(<Fold open={false} />);
  await show(<Fold open />);
  document.querySelector<HTMLElement>('[data-at=in]')!.style.clipPath = 'inset(0px 0px 4px)';
  expect(cutOf(await since(() => show(<Fold open={false} />)))).toEqual([['속', 'inset(0 0 4px)', 'inset(0 0 10px)']]);
});

/** 패널의 높이는 20 이고, 속이 열려 있으면 10 만큼 더 높다. */
function Card({ name, open }: { name: string; open: boolean }): ReactElement {
  const fold = useRef<HTMLDivElement>(null);
  useFoldSlide(fold, open, '.panels');
  return <section data-panel={name} style={{ paddingBottom: '5px' }}><div ref={fold}><button type="button">줄</button>{open && <p data-at={name}>속</p>}</div></section>;
}
const cards = (up: boolean, down: boolean) => show(<div className="panels"><Card name="up" open={up} /><Card name="down" open={down} /></div>);
const tallCards = () => vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
  const at = boxOf(this);
  return this.matches('section') ? new DOMRect(0, at.top, 50, this.querySelector('p:not([data-fading])') ? 30 : 20) : at;
});
it('접는 동안 패널의 테두리도 글과 함께 줄고, 늘린 만큼 바깥에서 빼서 아래를 밀지 않는다', async () => {
  tallCards();
  await cards(true, true);
  const shrinks = (await since(() => cards(false, true))).filter((m) => m.frames[0].paddingBottom);
  expect(shrinks.map((m) => [m.el.dataset.panel, ...m.frames.map((f) => [f.paddingBottom, f.marginBottom])])).toEqual([['up', ['15px', '-10px'], ['5px', '0px']]]);
  const again = await since(() => cards(true, true));
  expect([shrinks[0].cancelled, again.some((m) => m.frames[0].paddingBottom)], '다시 펴면 줄던 것을 멈춘다').toEqual([true, false]);
});
it('위를 접어 미끄러지는 패널을 잇달아 접어도 미끄러지던 것이 멈추지 않는다', async () => {
  tallCards();
  await cards(true, true);
  const now = await since(async () => { await cards(false, true); await cards(false, false); });
  expect(now.filter((m) => m.el.dataset.panel === 'down' && m.frames[0].transform)).toHaveLength(1);
});

function Side({ scene, on }: { scene: string; on: string[] }): ReactElement | null {
  usePanelSlide(scene, on);
  return on.length === 0 ? null : <div className="panels" style={{ overflowY: 'auto' }}>{on.map((id) => <p key={id} data-panel={id}><b>{id}</b></p>)}</div>;
}
it('끈 패널의 속은 처음부터 또렷하다. 새로 놓인 것이라고 옅은 데서 다시 나타나지 않는다', async () => {
  await show(<div className="panels"><Side scene="today" on={['a', 'b']} /></div>);
  await show(<div className="panels"><Side scene="today" on={['b']} /></div>);
  const [ghost] = ghosts();
  expect([ghost, ...ghost.querySelectorAll<HTMLElement>('*')].map((n) => n.style.transition)).toEqual(['none', 'none']);
});
it('켠 패널만 오른쪽에서 들어오고, 장면을 옮기면 밀지 않는다', async () => {
  await show(<Side scene="today" on={['a']} />);
  const now = await since(() => show(<Side scene="today" on={['a', 'b']} />));
  expect(slid(now)).toEqual([['b', 'translateX(100%)']]);
  expect(await since(() => show(<Side scene="talk" on={['c']} />))).toEqual([]);
});
it('끈 패널은 옅어지고 남은 패널은 미끄러진다', async () => {
  await show(<Side scene="today" on={['a', 'b']} />);
  const now = await since(() => show(<Side scene="today" on={['b']} />));
  expect(wentOut(now)).toEqual(['a']);
  expect(slid(now)).toEqual([['b', 'translate(0px, 10px)']]);
});
it('화면 밖에 있던 패널은 이웃이 꺼지면 새로 켠 것처럼 옆에서 오지 않고 밑에서 함께 올라온다', async () => {
  const many = Array.from({ length: 12 }, (_, i) => `p${i}`);
  await show(<Side scene="today" on={many} />);
  const now = await since(() => show(<Side scene="today" on={many.slice(1)} />));
  expect(slid(now).find(([name]) => name === 'p10')).toEqual(['p10', 'translate(0px, 10px)']);
});
it('마지막 패널을 끄면 본문을 밀지 않는 칸에서 옅어지고, 다 옅어지면 칸도 없어진다', async () => {
  await show(<Side scene="today" on={['a']} />);
  const now = await since(() => show(<Side scene="today" on={[]} />));
  expect(document.querySelectorAll('.panels:not([data-over])')).toHaveLength(0);
  expect(wentOut(now)).toEqual(['a']);
  now[0].onfinish!();
  expect(document.querySelectorAll('.panels')).toHaveLength(0);
});
