/**
 * StableFrame — 값이 오기 전후로 바깥 틀이 줄지 않고, 자리를 모르는 뒤 칸을 먼저 그리지 않는다.
 * jsdom 은 배치를 하지 않아 높이는 offsetHeight 를 정해 두고 본다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../test-support/ensure-dom';
import { HOLD_MAX_MS, StableFrame, readFrameHeight, saveFrameHeight } from '../StableFrame';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let height = 0;

beforeEach(() => {
  localStorage.clear();
  height = 0;
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height);
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(() => [{}] as unknown as DOMRectList);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const frame = (): HTMLElement => container.querySelector<HTMLElement>('.stable-frame')!;
const draw = (props: { id?: string; pending: boolean; guess?: number }): void => {
  act(() => root.render(<StableFrame id={props.id ?? 'a'} pending={props.pending} guess={props.guess}>내용</StableFrame>));
};

describe('StableFrame', () => {
  it('높이를 모르는 첫 그림은 화면 높이로 잡고 뒤 칸을 붙들었다가, 값이 오면 놓는다', () => {
    draw({ pending: true });
    expect(frame().hasAttribute('data-hold')).toBe(true);
    expect(frame().style.minHeight).toBe('100vh');
    draw({ pending: false });
    expect(frame().hasAttribute('data-hold')).toBe(false);
    expect(frame().style.minHeight).toBe('');
  });

  it('답이 너무 늦으면 뒤 칸을 더 붙들지 않는다', () => {
    vi.useFakeTimers();
    draw({ pending: true });
    act(() => { vi.advanceTimersByTime(HOLD_MAX_MS); });
    expect(frame().hasAttribute('data-hold')).toBe(false);
  });

  it('값이 온 높이를 기억해, 다음 첫 그림은 그 높이로 잡고 값이 와도 줄이지 않는다', () => {
    height = 320;
    draw({ pending: false });
    expect(readFrameHeight('a')).toBe(320);
    act(() => root.unmount());
    root = createRoot(container);
    draw({ pending: true });
    expect(frame().style.height).toBe('320px');
    expect(frame().hasAttribute('data-hold')).toBe(false);
    height = 200;
    draw({ pending: false });
    expect(frame().style.minHeight).toBe('320px');
  });

  it('보던 칸의 조건이 바뀌면 지금 높이를 둔 채 기다린다', () => {
    height = 260;
    draw({ id: '7d', pending: false });
    draw({ id: '24h', pending: true });
    expect(frame().style.height).toBe('260px');
    expect(frame().hasAttribute('data-hold')).toBe(false);
  });

  it('guess 를 주면 뒤 칸을 붙들지 않고, 기다리던 높이보다 줄지 않는다', () => {
    height = 90;
    draw({ pending: true, guess: 40 });
    expect(frame().hasAttribute('data-hold')).toBe(false);
    expect(frame().style.minHeight).toBe('40px');
    height = 30;
    draw({ pending: false, guess: 40 });
    expect(frame().style.minHeight).toBe('90px');
  });

  it('저장이 깨져 있어도 처음처럼 그린다', () => {
    localStorage.setItem('spyglass:frame-heights', '{깨짐');
    draw({ pending: true });
    expect(frame().style.minHeight).toBe('100vh');
    saveFrameHeight('b', 10);
    expect(readFrameHeight('b')).toBe(10);
  });
});
