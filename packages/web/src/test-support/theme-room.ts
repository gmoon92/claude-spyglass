/**
 * test-support/theme-room.ts — 진짜 테마의 그림을 jsdom 에서 그릴 방. 캔버스와 테마의 색을 흉내로 바꾼다.
 */
import { vi } from 'vitest';
import { paper, type Point, type Written } from './drawn-pictures';

/** beforeEach 에서 부르고, afterEach 에서 vi.restoreAllMocks 와 vi.unstubAllGlobals 로 되돌린다. 적힌 글은 written 에, 칠한 세모는 triangles 에 모인다. */
export function openRoom(written: Written[] = [], triangles: Point[][] = []): void {
  const papers = new WeakMap<object, unknown>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: object, kind: string) {
    if (kind !== '2d') return null;
    if (!papers.has(this)) papers.set(this, paper(written, triangles));
    return papers.get(this);
  } as never);
  vi.stubGlobal('devicePixelRatio', 2);
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('Path2D', class { constructor() { return paper() as object; } });
  vi.stubGlobal('getComputedStyle', () => ({ fontFamily: 'sans-serif', getPropertyValue: (name: string) => (name === '--sky' || name === '--far' ? '0 #112233, 12 #6699cc, 24 #112233' : '#336699') }));
}
