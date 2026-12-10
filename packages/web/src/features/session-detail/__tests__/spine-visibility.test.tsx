/**
 * 턴 줄기에서 고른 턴이 보이게(개발 대장 97f90056 메모 — 근거 턴 ?turn=·홈 비싼 세션 '가장 큰 턴').
 *
 * .turn-spine 은 높이 상한 안에서 스스로 스크롤한다(turn-view.css). 턴이 수십 개인 세션에서 오래된 턴을 고르면
 * 그 턴 줄이 줄기 아래쪽(보이지 않는 곳)에 있을 수 있다 → 고른 턴이 바뀌면 줄기 상자만 스크롤해 보이게 한다.
 * 페이지 전체는 움직이지 않는다(scrollIntoView 를 쓰지 않는다). 이미 보이면 그대로 둔다.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { keepInView, useKeepActiveTurnVisible } from '../spine-visibility';

function rect(top: number, bottom: number): DOMRect {
  return { top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
}
function fakeBox(top: number, bottom: number): HTMLElement {
  const el = document.createElement('div');
  el.getBoundingClientRect = () => rect(top, bottom);
  return el;
}

describe('keepInView', () => {
  it('아래로 벗어나면 그만큼(여백 포함) 내린다', () => {
    const box = fakeBox(100, 300);
    box.scrollTop = 0;
    keepInView(box, fakeBox(380, 400), 8);
    expect(box.scrollTop).toBe(108);
  });
  it('위로 벗어나면 올린다', () => {
    const box = fakeBox(100, 300);
    box.scrollTop = 200;
    keepInView(box, fakeBox(60, 80), 8);
    expect(box.scrollTop).toBe(152);
  });
  it('이미 보이면 그대로', () => {
    const box = fakeBox(100, 300);
    box.scrollTop = 50;
    keepInView(box, fakeBox(150, 170), 8);
    expect(box.scrollTop).toBe(50);
  });
});

describe('useKeepActiveTurnVisible', () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  function Spine({ active }: { active: string | null }) {
    const ref = useRef<HTMLDivElement | null>(null);
    useKeepActiveTurnVisible(ref, active);
    return (
      <div ref={(el) => {
        ref.current = el;
        if (el) el.getBoundingClientRect = () => rect(0, 100);
      }}>
        {['t1', 't2', 't3'].map((id, i) => (
          <span key={id} data-turn={id} ref={(el) => { if (el) el.getBoundingClientRect = () => rect(i * 150, i * 150 + 20); }} />
        ))}
      </div>
    );
  }

  it('고른 턴이 바뀌면 줄기 상자를 그 턴이 보이게 스크롤한다', () => {
    act(() => root.render(<Spine active="t1" />));
    const box = host.firstElementChild as HTMLElement;
    expect(box.scrollTop).toBe(0);
    act(() => root.render(<Spine active="t3" />)); // t3 는 300~320 — 상자(0~100) 밖
    expect(box.scrollTop).toBe(228);
  });
});
