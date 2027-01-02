/**
 * layer-placed.test.ts — 그림 위에서 움직이는 것을 그리는 겹은 자리를 정한 뒤에만 보인다.
 * 자리 없이 보이던 겹이 제자리로 가면 화면이 밀린 것으로 세어진다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { drawings, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { PictureOptions, ThemePictures } from '../types';

const SIZE = { width: 1200, height: 760 };

beforeEach(() => {
  openRoom();
  // 움직임을 줄이지 않는 맥. 그림이 솟는 동안에는 겹의 자리가 아직 없다
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe.each(Object.keys(folders.pictures).map((path) => [path.split('/')[1], path]))('%s', (theme, path) => {
  it('막 그리기 시작한 하루에 자리 없이 보이는 겹이 없다', async () => {
    await folders.pictures[path]();
    const { values } = drawings('ko', ko).find((d) => d.name === '하루')!;
    const options: PictureOptions = { ...SIZE, dark: false, pick: null, motion: true, pace: 'full', seat: seatLabels, text: wordsIn('ko', ko, null) };
    const box = document.body.appendChild(document.createElement('div'));
    const picture = (window.SpyTheme![theme] as ThemePictures).day(box, values as never, options);
    const unplaced = [...box.querySelectorAll('canvas')].filter(({ style }) => style.position === 'absolute' && style.display !== 'none' && !(style.left && style.width));
    picture.destroy();
    box.remove();
    expect(unplaced).toHaveLength(0);
  });
  // 시계와 돌은 아직 겹을 밖에 둔다. 고치면 여기서 뺀다
  it.skipIf(['clock', 'stone'].includes(theme))('겹이 모두 첫 자식 안에 있다. 창을 끄는 동안 뼈대는 그것만 늘인다', async () => {
    await folders.pictures[path]();
    for (const { kind, days, values } of drawings('ko', ko)) {
      const box = document.body.appendChild(document.createElement('div'));
      const picture = (window.SpyTheme![theme][kind] as ThemePictures['day'])(box, values as never, { ...SIZE, dark: false, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, days) } as PictureOptions);
      const outside = [...box.querySelectorAll('canvas')].filter((layer) => !box.firstElementChild!.contains(layer));
      picture.destroy();
      box.remove();
      expect(outside, kind).toHaveLength(0);
    }
  });
});
