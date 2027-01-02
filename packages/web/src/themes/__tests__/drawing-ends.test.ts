/**
 * drawing-ends.test.ts — 모든 테마의 모든 그림이 어떤 크기에서도 끝난다.
 *
 * 화면에서 떼어 낸 뒤에는 그리지 않는다. 그때는 테마의 색이 비어 있어 오류가 난다.
 * 끝나지 않는 그림은 창을 멈춘다. 그런 그림은 시험의 시간 제한으로도 못 끊으므로 vm 의 제한 안에서 그린다.
 */
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { drawings, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { Inset, PictureOptions, ThemePictures } from '../types';

/** 그림 한 장을 만들고, 값을 바꾸고, 크기를 바꾸는 데 드는 시간의 끝. 실제로는 훨씬 짧다. */
const LIMIT_MS = 2000;
const SIZES = [[1, 1], [200, 120], [684, 670], [720, 600], [1400, 875]] as const;
/** 위에 놓인 글이 짧을 때, 그림보다 클 때, 그리고 창 전체에 깔지 않을 때. */
const insets = (height: number): (Inset | undefined)[] => [
  undefined,
  ...[.15, .7, .95, 1.5].map((top) => ({ top: height * top, right: 20, bottom: 60, left: 20, text: 300, say: 260 })),
];

beforeEach(() => openRoom());
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** 끝나지 않으면 던진다. */
function within(draw: () => void): void {
  (globalThis as { __draw?: () => void }).__draw = draw;
  vm.runInThisContext('globalThis.__draw()', { timeout: LIMIT_MS });
}

describe.each(Object.keys(folders.pictures).map((path) => [path.split('/')[1], path]))('%s', (theme, path) => {
  it.each(drawings('ko', ko).map((d) => [d.name, d] as const))('%s', async (_name, { kind, days, values }) => {
    await folders.pictures[path]();
    const make = window.SpyTheme![theme][kind] as ThemePictures['day'];
    for (const [width, height] of SIZES) {
      for (const inset of kind === 'day' ? insets(height) : [undefined]) {
        const options: PictureOptions = { width, height, inset, dark: false, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, days) };
        const draw = () => within(() => {
          const box = document.body.appendChild(document.createElement('div'));
          const picture = make(box, values as never, options);
          picture.update(values as never);
          picture.set({ width: height, height: width });
          picture.set({ width, height, dark: true });
          picture.hit(width / 2, height / 2);
          picture.destroy();
          box.remove();
        });
        expect(draw, `${width}x${height}, 위의 글 ${inset?.top ?? '없음'}`).not.toThrow();
      }
    }
  }, 30_000);

  it.each(drawings('ko', ko).map((d) => [d.name, d] as const))('%s: 떼어 낸 뒤에는 색을 읽지 않는다', async (_name, { kind, days, values }) => {
    await folders.pictures[path]();
    const box = document.body.appendChild(document.createElement('div'));
    const options: PictureOptions = { width: 720, height: 600, dark: false, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, days) };
    const picture = (window.SpyTheme![theme][kind] as ThemePictures['day'])(box, values as never, options);
    const read = vi.fn(getComputedStyle);
    vi.stubGlobal('getComputedStyle', read);
    picture.set({ dark: true });
    expect(read).toHaveBeenCalled();
    read.mockClear();
    box.remove();
    picture.set({ dark: false });
    expect(read).not.toHaveBeenCalled();
    picture.destroy();
  });
});
