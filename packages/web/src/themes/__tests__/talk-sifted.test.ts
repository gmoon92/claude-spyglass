/** talk-sifted.test.ts — 대화를 도구로 거르면 모든 테마의 그림이 남은 요청을 가르고, 풀면 처음 그림으로 돌아온다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { drawings, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { PictureOptions, ThemePictures, ThemeValues } from '../types';

/** 칠할 때마다의 색, 투명도, 자리. */
let drawn: string[];
beforeEach(() => {
  openRoom();
  drawn = [];
  const canvas = vi.mocked(HTMLCanvasElement.prototype.getContext);
  const plain = canvas.getMockImplementation()!;
  canvas.mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    const page = plain.call(this, kind as never) as unknown as Record<string, unknown> | null;
    if (page) {
      const at: unknown[] = [];
      for (const move of ['moveTo', 'lineTo', 'arc', 'rect', 'roundRect']) page[move] = (...args: unknown[]) => { at.push(args.map(String).join()); };
      page.beginPath = () => { at.length = 0; };
      page.fill = () => { drawn.push([page.globalAlpha, String(page.fillStyle), ...at].join(' ')); };
    }
    return page as never;
  } as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const talks = drawings('ko', ko).filter((d) => d.kind === 'talk' && (d.values as ThemeValues['talk']).cells.length > 3);

it.each(Object.keys(folders.pictures).map((path) => [path.split('/')[1]!, path]))('%s', async (theme, path) => {
  await folders.pictures[path]();
  expect(talks).not.toEqual([]);
  for (const { name, values } of talks) {
    const { cells } = values as ThemeValues['talk'];
    const lit = cells.filter((_, i) => i % 3 === 0).map((c, i) => c.turnId ?? i) as string[];
    const options: PictureOptions = { width: 720, height: 200, dark: false, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, null) };
    const make = (window.SpyTheme![theme] as ThemePictures).talk;
    const box = document.body.appendChild(document.createElement('div'));
    const strokes = (draw: () => void): string[] => { drawn = []; draw(); return [...drawn]; };

    // 크기를 바꿨다 돌려 처음부터 다시 그리게 한다.
    const whole = (picture: ReturnType<typeof make>): string[] => { picture.set({ width: 700 }); return strokes(() => picture.set({ width: 720 })); };

    let picture = make(box, values as never, { ...options, lit });
    const sifted = whole(picture);
    picture.destroy();
    picture = make(box, values as never, options);
    const plain = whole(picture);
    const turnedOn = strokes(() => picture.set({ lit }));
    const turnedOff = strokes(() => picture.set({ lit: null }));
    picture.destroy();
    box.remove();

    expect(plain.length, name).toBeGreaterThan(0);
    expect(sifted, `${name}: 거른 것이 보인다`).not.toEqual(plain);
    expect(turnedOn, `${name}: 켠 채 연 것과 나중에 거른 것이 같다`).toEqual(sifted);
    expect(turnedOff, `${name}: 풀면 처음과 같다`).toEqual(plain);
  }
});
