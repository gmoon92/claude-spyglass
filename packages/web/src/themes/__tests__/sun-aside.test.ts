/** sun-aside.test.ts — 풍경의 해와 달은 그림 위에 놓인 글(Inset 의 over)을 비킨다. 글이 안 닿으면 제자리다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { drawings, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { Box, PictureOptions, ThemePictures } from '../types';

const SIZE = { width: 1200, height: 760 };
/** 이 높이에서의 해의 반지름. */
const SUN = 23;
let arcs: { x: number; y: number; r: number }[];

beforeEach(() => {
  openRoom();
  arcs = [];
  const canvas = vi.mocked(HTMLCanvasElement.prototype.getContext);
  const plain = canvas.getMockImplementation()!;
  canvas.mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    const page = plain.call(this, kind as never) as unknown as { arc: unknown } | null;
    if (page) page.arc = (x: number, y: number, r: number) => { arcs.push({ x, y, r }); };
    return page as never;
  } as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function sunIn(name: string, over?: Box): Promise<{ x: number; y: number }> {
  await folders.pictures['./landscape/pictures.js']();
  const { values } = drawings('ko', ko).find((d) => d.name === name)!;
  const options: PictureOptions = {
    ...SIZE, inset: { left: 220, right: 20, top: 120, bottom: 110, over }, dark: false, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, null),
  };
  arcs = [];
  const box = document.body.appendChild(document.createElement('div'));
  const picture = (window.SpyTheme!.landscape as ThemePictures).day(box, values as never, options);
  const sun = arcs.find((a) => a.r === SUN);
  picture.destroy();
  box.remove();
  expect(sun, '해를 그렸다').toBeDefined();
  return sun!;
}

it.each(['물음이 없는 하루', '기록 없는 하루'])('%s: 해의 자리에 글이 놓이면 비킨다', async (name) => {
  const plain = await sunIn(name);
  const words = { left: plain.x - 200, top: plain.y - 40, right: plain.x + 60, bottom: plain.y + 40 };
  const moved = await sunIn(name, words);
  const [dx, dy] = [Math.max(words.left - moved.x, moved.x - words.right, 0), Math.max(words.top - moved.y, moved.y - words.bottom, 0)];
  expect(Math.max(dx, dy)).toBeGreaterThanOrEqual(SUN);
});

it('글이 멀리 있으면 제자리다', async () => {
  const plain = await sunIn('물음이 없는 하루');
  expect(await sunIn('물음이 없는 하루', { left: 220, top: 20, right: 420, bottom: 100 })).toEqual(plain);
});
