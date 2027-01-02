/** talk-grows-on.test.ts — 열어 둔 대화에 새 기록이 오면 그림이 바닥에서 다시 자라지 않고 보던 높이에서 이어진다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { drawings, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { PictureOptions, ThemePictures, ThemeValues } from '../types';

type Talk = ThemeValues['talk'];

let drawn: string[];
let frames: FrameRequestCallback[];
let clock: number;
beforeEach(() => {
  openRoom();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  drawn = [];
  frames = [];
  clock = 1_000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { if (id > 0) frames[id - 1] = () => undefined; });
  const canvas = vi.mocked(HTMLCanvasElement.prototype.getContext);
  const plain = canvas.getMockImplementation()!;
  canvas.mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    const page = plain.call(this, kind as never) as unknown as Record<string, unknown> | null;
    if (page) {
      const at: unknown[] = [];
      for (const move of ['moveTo', 'lineTo', 'arc', 'rect', 'roundRect']) page[move] = (...args: unknown[]) => { at.push(args.map((n) => (typeof n === 'number' ? n.toFixed(3) : String(n))).join()); };
      page.beginPath = () => { at.length = 0; };
      page.fill = () => { drawn.push([page.globalAlpha, String(page.fillStyle), ...at].join(' ')); };
    }
    return page as never;
  } as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

const frameAt = (ms: number): string[] => {
  clock = ms;
  drawn = [];
  const due = frames;
  frames = [];
  due.forEach((run) => run(ms));
  return [...drawn];
};
const settle = (): string[] => {
  let last: string[] = [];
  for (let n = 0; n < 60; n++) { const now = frameAt(clock + 40); if (now.length) last = now; }
  return last;
};

const talk = drawings('ko', ko).find((d) => d.kind === 'talk' && (d.values as Talk).cells.length > 3)!.values as Talk;
const options: PictureOptions = { width: 720, height: 300, dark: false, pick: null, motion: true, pace: 'full', seat: seatLabels, text: wordsIn('ko', ko, null) };
const copy = (): Talk => ({ ...talk, cells: talk.cells.map((c) => ({ ...c })) });
const higher = (): Talk => { const to = copy(); to.cells[1].weight = (to.cells[1].weight + to.scale.max) / 2; return to; };

/** 돌은 이 시험의 것이 아니다. 값이 오면 다시 자라지 않고 바로 바뀐다. */
const themes = Object.keys(folders.pictures).filter((path) => /\/(landscape|clock)\//.test(path)).map((path) => [path.split('/')[1]!, path]);
const open = async (theme: string, path: string, values: Talk, more: Partial<PictureOptions> = {}) => {
  await folders.pictures[path]();
  const box = document.body.appendChild(document.createElement('div'));
  return (window.SpyTheme![theme] as ThemePictures).talk(box, values, { ...options, ...more });
};

it.each(themes)('%s: 같은 값이 다시 오면 그리지 않는다', async (theme, path) => {
  const picture = await open(theme, path, talk);
  settle();
  drawn = [];
  picture.update(copy());
  expect([...drawn, ...settle()]).toEqual([]);
});

it.each(themes)('%s: 새 값은 보던 높이에서 시작해 새 높이에 선다', async (theme, path) => {
  const picture = await open(theme, path, talk);
  const before = settle();
  picture.update(higher());
  expect(frameAt(clock), '첫 장은 보던 것과 같다').toEqual(before);
  const after = settle();
  const fresh = await open(theme, path, higher());
  expect(after, '마지막 장은 새로 연 것과 같다').toEqual(settle());
  expect(after).not.toEqual(before);
  fresh.destroy();
});

it.each(themes)('%s: 이어지는 도중에 고른 것이 바뀌면 새 값으로 바로 선다', async (theme, path) => {
  const picture = await open(theme, path, talk);
  settle();
  picture.update(higher());
  frameAt(clock + 100);
  drawn = [];
  picture.set({ pick: { kind: 'turn', id: talk.cells[2].turnId ?? 2 } as never });
  const now = drawn.length ? [...drawn] : settle();
  await open(theme, path, higher(), { pick: { kind: 'turn', id: talk.cells[2].turnId ?? 2 } as never });
  expect(now).toEqual(settle());
});

it.each(themes)('%s: 움직임을 줄였으면 한 장으로 바뀐다', async (theme, path) => {
  const picture = await open(theme, path, talk, { motion: false, pace: 'still' });
  drawn = [];
  picture.update(higher());
  expect(drawn.length).toBeGreaterThan(0);
  expect(frames).toEqual([]);
});
