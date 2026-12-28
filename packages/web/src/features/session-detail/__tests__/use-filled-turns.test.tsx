/**
 * use-filled-turns.test.tsx — 흐름 목록을 보이는 턴부터 나눠 그리는 규칙.
 * 줄은 처음부터 모두 있고, 속은 맨 위·고른 턴 → 보이는 턴 → 나머지 차례로 끝까지 채워진다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { FlowPane, MARKS_WAIT_MS } from '../FlowPane';
import { FILL_GAP_MS } from '../use-filled-turns';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const opened: Array<{ root: Root; box: HTMLElement }> = [];
/** 띄우고, 놓침·실패 표시를 기다리는 시간까지 지나 목록이 처음 그려진 상태로 둔다. */
function render(el: ReactElement): { container: HTMLElement; rerender: (next: ReactElement) => void } {
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  opened.push({ root, box });
  act(() => root.render(el));
  act(() => { vi.advanceTimersByTime(MARKS_WAIT_MS); });
  return { container: box, rerender: (next) => act(() => root.render(next)) };
}
const click = (el: Element): void => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

const refs = { logBodyRef: { current: null }, detailRootRef: { current: null } };
const turn = (n: number, chips = 20) => ({
  turn_id: `t${n}`,
  turn_index: n,
  origin: n % 2 ? 'human' : 'auto',
  prompt: { preview: `입력 ${n}` },
  items: Array.from({ length: chips }, (_, i) => ({ kind: 'tool', request: { id: `r${n}-${i}`, type: 'tool_call', tool_name: i % 2 ? 'Bash' : 'Edit' } })),
});
const many = (count: number, from = 1) => Array.from({ length: count }, (_, i) => turn(from + i));
type Props = Partial<Parameters<typeof FlowPane>[0]>;
const pane = (props: Props) => (
  <FlowPane turns={many(200) as never} activeTurnId="t200" sessionTotalTokens={0} chipRefs={refs} sessionId="s1" {...props} />
);
const rows = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('[data-turn]')];
const drawn = (box: HTMLElement) => rows(box).filter((li) => li.querySelector('.turn-body')).map((li) => li.dataset.turn!);
const steps = (n: number) => { for (let i = 0; i < n; i += 1) act(() => { vi.advanceTimersByTime(FILL_GAP_MS); }); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
});
afterEach(() => {
  for (const { root, box } of opened.splice(0)) { act(() => root.unmount()); box.remove(); }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('흐름 목록을 나눠 그리기', () => {
  it('첫 그림에 줄은 모두 있고 속은 맨 위 턴들만 있다', () => {
    const { container } = render(pane({}));
    expect(rows(container).map((li) => li.dataset.turn)).toEqual(many(200).map((t) => t.turn_id).reverse());
    const first = drawn(container);
    expect(first.length).toBeLessThan(30);
    expect(first).toEqual(rows(container).slice(0, first.length).map((li) => li.dataset.turn));
  });

  it('누르지 않아도 끝까지 채워지고, 다 채운 목록은 한 번에 그린 것과 같다', () => {
    const { container } = render(pane({ turns: many(200) as never }));
    steps(60);
    expect(drawn(container)).toHaveLength(200);
    expect(container.querySelector('#turnList [aria-busy]')).toBeNull();
    const small = render(pane({ turns: [turn(200)] as never }));
    expect(rows(container)[0]!.outerHTML).toBe(rows(small.container)[0]!.outerHTML);
  });

  it('아래쪽 턴을 골라 열면 그 턴도 첫 그림에 있다', () => {
    const { container } = render(pane({ activeTurnId: 't7' }));
    expect(drawn(container)).toEqual(expect.arrayContaining(['t200', 't8', 't7', 't6']));
    expect(drawn(container)).not.toContain('t100');
  });

  it('아직 그리지 않은 턴은 높이만 있는 빈 줄이다 — 수천 줄을 한 번에 배치해도 가볍게', () => {
    const { container } = render(pane({}));
    const last = rows(container).at(-1)!;
    expect(last.childNodes).toHaveLength(0);
    expect(parseInt(last.style.height, 10)).toBeGreaterThan(40);
  });

  it('스크롤해 내려간 자리의 턴을 먼저 채운다', () => {
    const { container } = render(pane({}));
    // 줄 하나 100px, 상자 300px — t100 자리까지 내려갔다.
    const all = rows(container);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const at = all.indexOf(this);
      const top = at < 0 ? 0 : at * 100 - 10_000;
      const height = at < 0 ? 300 : 100;
      return { top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => null };
    });
    act(() => { container.querySelector('#turnList')!.dispatchEvent(new Event('scroll')); });
    expect(drawn(container)).toEqual(expect.arrayContaining(['t100', 't99', 't98']));
    expect(drawn(container)).not.toContain('t60');
  });

  it('새 턴이 와도 이미 그린 턴은 비지 않는다', () => {
    const { container, rerender } = render(pane({}));
    steps(1);
    const before = drawn(container);
    rerender(pane({ turns: many(240) as never, activeTurnId: 't240' }));
    expect(drawn(container)).toEqual(expect.arrayContaining([...before, 't240']));
  });

  it('다른 탭에 다녀오면 읽던 턴부터 그린다', () => {
    const { container } = render(pane({ seenTurns: () => ['t50', 't49'] }));
    expect(drawn(container)).toEqual(expect.arrayContaining(['t200', 't50', 't49']));
  });

  it('[사람 입력만] 을 켜면 자동 턴의 줄이 빠지고 보이는 턴은 바로 그려진다', () => {
    const { container } = render(pane({}));
    click(container.querySelector('.flow-pane button[aria-pressed]:not(.turn-no)')!);
    expect(rows(container)).toHaveLength(100);
    expect(rows(container)[0]!.querySelector('.turn-body')).not.toBeNull();
  });
});
