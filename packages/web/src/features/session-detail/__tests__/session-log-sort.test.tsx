/**
 * session-log-sort.test.tsx — 세션 상세 요청 표 머리를 눌러 정렬(AS-13). 상태는 SessionLog 가 들고 턴을 바꿔도 유지한다.
 */
import './_dom-stub'; // bun test 양립: createRoot 마운트용 전역 DOM 보장(vitest 에선 no-op).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SessionLog } from '../SessionLog';

const turnA = {
  prompt: { id: 'pa', timestamp: '1' },
  items: [
    { kind: 'response' as const, request: { id: 'a1', tokens_output: 10 } },
    { kind: 'response' as const, request: { id: 'a2', tokens_output: 90 } },
  ],
};
const turnB = {
  prompt: { id: 'pb', timestamp: '2' },
  items: [
    { kind: 'response' as const, request: { id: 'b1', tokens_output: 5 } },
    { kind: 'response' as const, request: { id: 'b2', tokens_output: 70 } },
    { kind: 'response' as const, request: { id: 'b3', tokens_output: 30 } },
  ],
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const ids = () => [...container.querySelectorAll('#turnLogBody tr[data-request-id]')].map((tr) => tr.getAttribute('data-request-id'));
const outHead = () => container.querySelector<HTMLTableCellElement>('th[data-cell="out"]')!;
const click = () => act(() => { outHead().querySelector('button')!.click(); });

describe('SessionLog 열 정렬', () => {
  it('출력 머리: 내림 → 오름 → 꺼짐, aria-sort 가 따라 바뀐다', () => {
    act(() => root.render(<SessionLog activeTurn={turnA} />));
    expect(ids()).toEqual(['pa', 'a1', 'a2']);
    expect(outHead().getAttribute('aria-sort')).toBe('none');
    click();
    expect(ids()).toEqual(['pa', 'a2', 'a1']);
    expect(outHead().getAttribute('aria-sort')).toBe('descending');
    click();
    expect(ids()).toEqual(['pa', 'a1', 'a2']);
    expect(outHead().getAttribute('aria-sort')).toBe('ascending');
    click();
    expect(outHead().getAttribute('aria-sort')).toBe('none');
  });

  it('턴을 바꿔도 정렬이 유지된다', () => {
    act(() => root.render(<SessionLog activeTurn={turnA} />));
    click();
    act(() => root.render(<SessionLog activeTurn={turnB} />));
    expect(ids()).toEqual(['pb', 'b2', 'b3', 'b1']);
    expect(outHead().getAttribute('aria-sort')).toBe('descending');
  });
});
