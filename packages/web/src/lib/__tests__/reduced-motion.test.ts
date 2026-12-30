import { afterEach, expect, it, vi } from 'vitest';
import { scrollBehavior } from '../reduced-motion';

afterEach(() => vi.unstubAllGlobals());

it('움직임 줄이기를 켜면 스크롤도 바로 옮긴다', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  expect(scrollBehavior()).toBe('auto');
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  expect(scrollBehavior()).toBe('smooth');
});
