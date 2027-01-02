/**
 * drawn-colors.test.ts — 그림이 이름으로 읽는 색이 그 테마의 값 파일에 있다.
 *
 * 없는 이름은 오류 없이 빈 값이 되고, 캔버스는 바로 앞에 쓴 색으로 칠한다. 그래서 그려 보기 전에는 모른다.
 * 그리는 동안 읽은 이름과, 어떤 값에서만 읽어 글로만 보이는 이름을 함께 본다.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { drawings, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { ThemePictures } from '../types';

const read = new Set<string>();
beforeEach(() => {
  openRoom();
  read.clear();
  const styleOf = getComputedStyle;
  vi.stubGlobal('getComputedStyle', (el: Element) => {
    const style = styleOf(el);
    return { ...style, getPropertyValue: (name: string) => { read.add(name); return style.getPropertyValue(name); } };
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(Object.keys(folders.pictures).map((path) => [path.split('/')[1], path]))('%s: 그림이 읽는 색 이름이 값 파일에 있다', async (theme, path) => {
  await folders.pictures[path]();
  for (const { kind, days, values } of drawings('ko', ko)) {
    const box = document.body.appendChild(document.createElement('div'));
    (window.SpyTheme![theme][kind] as ThemePictures['day'])(box, values as never, {
      width: 900, height: 600, dark: true, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, days),
    }).destroy();
    box.remove();
  }
  expect(read.size, '읽은 색').toBeGreaterThan(10);
  const textOf = (...path: string[]): string => readFileSync(join(__dirname, '..', ...path), 'utf8');
  const source = textOf(theme, 'pictures.js'), tokens = textOf(theme, 'tokens.css') + textOf('base.css'); // 길이(--move)는 모든 테마가 함께 쓴다
  for (const [, name] of source.matchAll(/['"`](--[a-z][\w-]*[a-z\d])['"`]/g)) read.add(name);
  const has = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  expect([...read].filter((name) => !has.has(name))).toEqual([]);
});
