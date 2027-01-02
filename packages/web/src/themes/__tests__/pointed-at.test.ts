/**
 * pointed-at.test.ts — 모든 테마의 하루 그림에서 마우스로도 읽히는 것. 키보드는 값에서 차례를 내므로 테마와 상관없이 읽힌다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { madeOf } from '../../components/picture/alive';
import { seatLabels } from '../../components/picture/seats';
import { drawings, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { Hit, PictureOptions, ThemePictures, ThemeValues } from '../types';

type Today = ThemeValues['day'] & { view: 'day' };

const SIZE = { width: 1200, height: 760 };
const STEP_PX = 3;

beforeEach(() => openRoom());
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe.each(Object.keys(folders.pictures).map((path) => [path.split('/')[1], path]))('%s', (theme, path) => {
  const day = drawings('ko', ko).find((d) => d.name === '하루')!.values as Today;

  async function hitsIn(values: Today): Promise<Hit[]> {
    await folders.pictures[path]();
    const options: PictureOptions = { ...SIZE, dark: false, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, null) };
    const box = document.body.appendChild(document.createElement('div'));
    const picture = (window.SpyTheme![theme] as ThemePictures).day(box, values, options);
    const hits: Hit[] = [];
    for (let x = 0; x < SIZE.width; x += STEP_PX) {
      for (let y = 0; y < SIZE.height; y += STEP_PX) {
        const hit = picture.hit(x, y);
        if (hit) hits.push(hit);
      }
    }
    picture.destroy();
    box.remove();
    return hits;
  }

  it('도는 대화가 읽히고, 그 대화가 쓴 양도 그대로 읽힌다', async () => {
    const hits = await hitsIn(day);
    expect(hits.some((h) => h.kind === 'mark' && h.id === 'brunning')).toBe(true);
    expect(hits.some((h) => h.kind === 'talk' && h.id === 'b')).toBe(true);
  });

  it('도는 대화가 없으면 답하지 않는다', async () => {
    const hits = await hitsIn({ ...day, marks: day.marks.filter((m) => m.kind !== 'running'), live: [] });
    expect(hits.some((h) => h.kind === 'mark' && h.id === 'brunning')).toBe(false);
  });

  it('파일을 남긴 표시는 그 시각과 남긴 수를 함께 준다', async () => {
    const left = (await hitsIn(day)).filter((h) => h.kind === 'talk' && h.made);
    expect(left.length).toBeGreaterThan(0);
    for (const { id, at, made } of left) {
      expect(made).toBeGreaterThanOrEqual(1);
      expect(madeOf(day.hours.find((h) => h.hour_ts === at), String(id))).toBeGreaterThanOrEqual(1);
    }
  });
});
