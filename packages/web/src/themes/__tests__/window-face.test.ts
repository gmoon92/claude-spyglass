/** window-face.test.ts — 테마의 바탕색을 남기고 다음 첫 그림에 쓰기. 값은 지어낸 것이다 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ThemePictures } from '../types';
import { useThemeStore } from '../theme-store';
import { FACE_KEY, keepWindowFace } from '../window-face';

const SEA = { light: '#e0f0ff', dark: '#001020' };
const PAGE = { light: { face: '#fff', ink: '#111', sub: '#555', line: 'rgba(0, 0, 0, .1)', brand: '#06c', 'brand-ink': '#fff' }, dark: { face: '#123', ink: '#eee', sub: '#aaa', line: 'rgba(255, 255, 255, .1)', brand: '#6cf', 'brand-ink': '#001' } };
const css = (bg: string, page: Record<string, string>): string => Object.entries({ bg, ...page }).map(([name, value]) => `--${name}: ${value};`).join(' ');
const set = vi.fn();
let stop = (): void => undefined;

beforeEach(() => {
  document.head.innerHTML = `<style>[data-theme=sea] { ${css(SEA.light, PAGE.light)} } [data-theme=sea][data-mode=dark] { ${css(SEA.dark, PAGE.dark)} }</style>`;
  Object.assign(window, { electronAPI: { windowFace: { set } } });
  stop = keepWindowFace();
});
afterEach(() => {
  stop();
  useThemeStore.setState({ shown: null });
  localStorage.clear();
  document.head.innerHTML = '';
  document.documentElement.removeAttribute('style');
  delete (window as { electronAPI?: unknown }).electronAPI;
});

/** index.html 의 첫 스크립트를 돌리고, 첫 그림의 바탕을 준다. */
const firstPaint = (): string => {
  const scripts = [...readFileSync(join(__dirname, '../../../index.html'), 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const html = document.createElement('html');
  new Function('window', 'document', scripts.find((s) => s.includes('electronAPI'))!)({ addEventListener() {} }, { documentElement: html });
  return html.style.getPropertyValue('--first-bg');
};

it('테마를 읽으면 두 밝기의 바탕을 남기고, 앱에는 한 장의 색까지 알린다. 다음 첫 그림이 그 색이다', () => {
  expect(firstPaint()).toBe('');
  useThemeStore.setState({ shown: { name: 'sea', pictures: {} as ThemePictures } });
  expect(JSON.parse(localStorage.getItem(FACE_KEY)!)).toEqual(SEA);
  expect(set).toHaveBeenCalledWith({ ...SEA, page: PAGE });
  expect(document.body.querySelector('[data-theme]')).toBeNull();
  expect(firstPaint()).toBe(`light-dark(${SEA.light}, ${SEA.dark})`);
});

it('남은 값이 색이 아니면 쓰지 않는다', () => {
  localStorage.setItem(FACE_KEY, JSON.stringify({ light: 'red;x', dark: SEA.dark }));
  expect(firstPaint()).toBe('');
});
