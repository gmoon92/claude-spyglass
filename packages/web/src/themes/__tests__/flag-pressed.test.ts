/**
 * flag-pressed.test.ts — 풍경의 붉은 깃발은 천의 어디를 눌러도 깃대가 선 것을 연다.
 * 천의 자리는 그림이 칠한 세모에서 읽는다. 시험이 따로 셈하지 않으므로 깃발의 크기가 바뀌어도 그대로 본다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { drawings, wordsIn, type Point } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { Hit, PictureOptions, ThemePictures, ThemeValues } from '../types';

/** 「대화」는 요청 예순 개의 사이가 천의 너비보다 좁아지는 너비다. 천이 다음 요청의 깃대를 넘는다. */
const WIDTH = { day: 1200, talk: 640 };
const HEIGHT = 600;
const PATH = Object.keys(folders.pictures).find((path) => path.includes('/landscape/'))!;

interface Flag { top: Point; tip: Point; fold: Point }

let triangles: Point[][];
beforeEach(() => { triangles = []; openRoom([], triangles); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** 깃발의 천은 깃대에 붙은 두 점이 위아래로 서고 나머지 한 점이 오른쪽에 있다. 그린 차례대로, 같은 자리는 하나로 준다. */
function flagsDrawn(): Flag[] {
  const cloths = triangles.filter(([a, b, c]) => a.x === c.x && a.y < c.y && b.x > a.x);
  return [...new Map(cloths.map(([top, tip, fold]) => [`${top.x}|${top.y}`, { top, tip, fold }])).values()];
}

/** 천의 가운데, 위아래 모서리 쪽, 오른쪽 끝. */
const pointsOn = ({ top, tip, fold }: Flag): Point[] => [[.1, .5], [.5, .1], [.5, .5], [.5, .9], [.8, .5], [1, .5]].map(([far, down]) => {
  const upper = top.y + (tip.y - top.y) * far, lower = fold.y + (tip.y - fold.y) * far;
  return { x: top.x + (tip.x - top.x) * far, y: upper + (lower - upper) * down };
});

async function drawn(kind: 'day' | 'talk', values: unknown): Promise<(at: Point) => Hit | null> {
  await folders.pictures[PATH]();
  const options: PictureOptions = { width: WIDTH[kind], height: HEIGHT, dark: false, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, null) };
  const box = document.body.appendChild(document.createElement('div'));
  const picture = (window.SpyTheme!.landscape as ThemePictures)[kind](box, values as never, options);
  return ({ x, y }) => picture.hit(x, y);
}

describe('「대화」의 오류 깃발', () => {
  type Talk = ThemeValues['talk'];
  const long = drawings('ko', ko).find((d) => d.name === '끝난 긴 대화')!.values as Talk;
  const failing = (...at: number[]): Talk => ({ ...long, cells: long.cells.map((cell, i) => ({ ...cell, failed: at.includes(i) ? 1 : 0 })) });

  it('천의 오른쪽 끝을 눌러도 깃대의 요청이 열린다', async () => {
    const hit = await drawn('talk', failing(7));
    const [flag, ...others] = flagsDrawn();
    expect(others).toEqual([]);
    expect(pointsOn(flag).map((at) => hit(at)?.id)).toEqual(pointsOn(flag).map(() => 't7'));
    expect(hit(flag.tip)?.x).toBeCloseTo(flag.top.x);
  });

  it('잇단 오류의 천이 겹치면 위에 보이는 깃발의 요청이 열린다', async () => {
    const level = failing(7, 8);
    const hit = await drawn('talk', { ...level, cells: level.cells.map((cell) => ({ ...cell, weight: 40 })) });
    const [under, over] = flagsDrawn();
    expect(under.tip.x).toBeGreaterThan(over.top.x);
    expect(pointsOn(over).map((at) => hit(at)?.id)).toEqual(pointsOn(over).map(() => 't8'));
    expect(hit(under.tip)?.id).toBe('t8');
    expect(hit({ x: (under.top.x + over.top.x) / 2, y: under.tip.y })?.id).toBe('t7');
  });

  it('맨 끝 요청의 깃발은 그림 안에 있고, 천의 끝까지 그 요청이 열린다', async () => {
    const hit = await drawn('talk', failing(59));
    const [flag] = flagsDrawn();
    expect(flag.tip.x).toBeLessThan(WIDTH.talk);
    expect(pointsOn(flag).map((at) => hit(at)?.id)).toEqual(pointsOn(flag).map(() => 't59'));
  });

  it('깃발이 없는 자리는 가장 가까운 요청이 열린다', async () => {
    const hit = await drawn('talk', failing(7));
    const [flag] = flagsDrawn();
    expect(hit({ x: flag.tip.x, y: HEIGHT - 60 })?.id).toBe('t8');
  });
});

describe('「오늘」의 거듭 막힘 깃발', () => {
  it('천의 오른쪽 끝을 눌러도 막힌 대화가 열린다', async () => {
    const hit = await drawn('day', drawings('ko', ko).find((d) => d.name === '하루')!.values);
    const [flag, ...others] = flagsDrawn();
    expect(others).toEqual([]);
    expect(pointsOn(flag).map((at) => hit(at)?.id)).toEqual(pointsOn(flag).map(() => 'cstuck'));
  });

  it('막힌 대화가 아직 돌면 깃발 위의 불은 도는 대화를, 천은 막힘을 연다', async () => {
    const day = drawings('ko', ko).find((d) => d.name === '하루')!.values as ThemeValues['day'] & { view: 'day' };
    const hit = await drawn('day', { ...day, marks: [{ kind: 'running', at: day.now, talkId: 'b', text: '' }, { kind: 'stuck', at: day.now, talkId: 'b', text: '없는 파일' }] });
    const [flag] = flagsDrawn();
    expect(hit(flag.fold)?.id).toBe('brunning');
    expect(hit(flag.tip)?.id).toBe('bstuck');
  });
});
