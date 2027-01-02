/** 센 지 10초가 넘은 값에만 시각을 적는다 — 값이 바뀌지 않고 시간이 흘러도 나타나고, 새 값이 오면 사라진다(5.3.2). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AsOf, OLD_AFTER_MS } from '../AsOf';
import { putView } from '../../stores/view-store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 28, 4, 32) });
  globalThis.__setTestT?.((key, vars) => `${key} ${String(vars?.time ?? '')}`);
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); });

it('10초가 지나면 센 시각이 나타나고, 새 값이 오면 사라진다', () => {
  act(() => root.render(<AsOf view="a|1" />));
  expect(box.textContent).toBe('');
  act(() => putView('a|1', 1));
  act(() => { vi.advanceTimersByTime(OLD_AFTER_MS - 1); });
  expect(box.textContent).toBe('');
  act(() => { vi.advanceTimersByTime(1); });
  expect(box.textContent).toBe('ui:as-of 4:32\u00a0AM');
  act(() => putView('a|1', 2));
  expect(box.textContent).toBe('');
});

it('어제 센 값이면 날짜도 적는다', () => {
  putView('a|1', 1, new Date(2026, 11, 27, 23, 5).getTime());
  act(() => root.render(<AsOf view="a|1" />));
  expect(box.textContent).toMatch(/12.*27.*11:05\u00a0PM/);
});
