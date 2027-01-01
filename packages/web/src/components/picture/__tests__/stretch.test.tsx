/** 창을 끄는 동안의 그림 — 늘이기만 하고, 손이 멈추면 한 번 그린다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DayHours } from '@spyglass/types';
import { useThemeStore } from '../../../themes/theme-store';
import type { Inset, PictureOptions, ThemePictures } from '../../../themes/types';
import { Picture } from '../Picture';
import { WINDOW } from '../stretch';

const NOON = Date.UTC(2027, 0, 1, 12);
const day = { range: 'day', used: { from: NOON, asks: 0 }, from: NOON - 86_400_000, to: NOON, hours: [{ hour_ts: NOON, a: 5, rest: 0 }], talks: ['a'], names: { a: '가입 안내' }, projects: {}, alias_no: {}, project_alias_no: {}, scale: null, typical: null, marks: [] } as unknown as DayHours;
const inset = (top: number): Inset => ({ top, right: 0, bottom: 0, left: 0 });
let root: Root;
let host: HTMLElement;
let size: [number, number];
let seen: () => void;
let sets: Partial<PictureOptions>[];

const show = (top = 0) => act(async () => { root.render(<Picture kind="day" data={day} label="" inset={inset(top)} />); });
const board = () => host.querySelector<HTMLElement>('.board')!;
/** 크기만 바뀐다. 판이나 상세가 밀었을 때다. */
const resize = (w: number, h: number) => act(() => { size = [w, h]; seen(); });
/** 사람이 창을 끈다. */
const drag = (w: number, h: number) => { window.dispatchEvent(new Event('resize')); resize(w, h); };
const settle = () => act(() => { vi.advanceTimersByTime(WINDOW.settle); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  [size, sets] = [[1000, 600], []];
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => size[0]);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => size[1]);
  vi.stubGlobal('ResizeObserver', class { constructor(tell: () => void) { seen = tell; } observe() {} disconnect() {} });
  const theme = { day: (el: HTMLElement) => {
    el.append(Object.assign(document.createElement('div'), { className: 'board' }));
    return { update: () => undefined, set: (o: Partial<PictureOptions>) => { if ('width' in o || 'inset' in o) sets.push(o); }, hit: () => null, destroy: () => undefined };
  } } as unknown as ThemePictures;
  useThemeStore.setState({ chosen: 'landscape', shown: { name: 'landscape', pictures: theme } });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useThemeStore.setState({ chosen: null, shown: null });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('끄는 동안에는 늘이고 줄이기만 하고, 글의 높이가 바뀌어도 그리지 않다가, 멈추면 둘을 한 번에 그린다', async () => {
  await show();
  drag(950, 600);
  drag(900, 660);
  await show(40);
  expect(sets).toEqual([]);
  expect(board().style.transform).toBe('scale(0.9, 1.1)');
  settle();
  expect(sets).toEqual([{ width: 900, height: 660, inset: expect.objectContaining({ top: 40 }) }]);
  expect(board().style.transform).toBe('');
});
it('너무 늘어나면 끄는 중에도 한 번 그리고, 거기서부터 다시 늘인다', async () => {
  await show();
  drag(1160, 600);
  expect(sets).toMatchObject([{ width: 1160 }]);
  drag(1218, 600);
  expect(sets).toHaveLength(1);
  expect(board().style.transform).toBe('scale(1.05, 1)');
});
it('시계는 둥근 모양을 지키고 가운데에 선다', async () => {
  useThemeStore.setState((s) => ({ shown: { ...s.shown!, name: 'clock' } }));
  await show();
  drag(900, 600);
  expect(board().style.transform).toBe('translate(0px, 30px) scale(0.9)');
});
it('창이 아니라 판이 밀어 크기가 바뀌면 바로 그린다', async () => {
  await show();
  resize(720, 600);
  expect(sets).toMatchObject([{ width: 720 }]);
});
