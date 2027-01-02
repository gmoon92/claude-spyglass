/** sun-aside.test.ts — 풍경의 해와 달은 그림 위에 놓인 글(Inset 의 over)과 한도 줄(corner)을 비킨다. 안 닿으면 제자리다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ko from '../../../locales/ko/ui.json';
import { seatLabels } from '../../components/picture/seats';
import { drawings, wordsIn } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { Box, Corner, Inset, PictureHandle, PictureOptions, ThemePictures } from '../types';

const SIZE = { width: 1200, height: 760 };
/** 이 높이에서의 해의 반지름. */
const SUN = 23;
let arcs: { x: number; y: number; r: number }[];
let texts: string[];

beforeEach(() => {
  openRoom();
  arcs = [];
  const canvas = vi.mocked(HTMLCanvasElement.prototype.getContext);
  const plain = canvas.getMockImplementation()!;
  canvas.mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    const page = plain.call(this, kind as never) as unknown as { arc: unknown; fillText: unknown } | null;
    if (page) {
      page.arc = (x: number, y: number, r: number) => { arcs.push({ x, y, r }); };
      page.fillText = (text: string) => { texts.push(text); };
    }
    return page as never;
  } as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const INSET: Inset = { left: 220, right: 20, top: 120, bottom: 110 };
/** 그 시각의 하루를 그린다. 시각을 주지 않으면 그 그림의 지금이다. */
async function draw(name: string, inset: Inset, hour?: number, more: Partial<PictureOptions> = {}, given?: object): Promise<PictureHandle<never>> {
  await folders.pictures['./landscape/pictures.js']();
  const values = given ?? drawings('ko', ko).find((d) => d.name === name)!.values;
  const at = hour === undefined ? values : { ...(values as object), now: new Date((values as { now: number }).now).setHours(hour, 0, 0, 0) };
  const options: PictureOptions = { ...SIZE, inset, dark: false, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, null), ...more };
  arcs = [];
  texts = [];
  return (window.SpyTheme!.landscape as ThemePictures).day(document.body.appendChild(document.createElement('div')), at as never, options) as never;
}
const suns = (): { x: number; y: number }[] => arcs.filter((a) => a.r === SUN).map(({ x, y }) => ({ x, y }));

async function sunIn(name: string, over?: Box, corner?: Corner, hour?: number): Promise<{ x: number; y: number }> {
  const picture = await draw(name, { ...INSET, over, corner }, hour);
  picture.destroy();
  document.body.replaceChildren();
  expect(suns()[0], '해를 그렸다').toBeDefined();
  return suns()[0];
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

/** 그 자리를 덮는 한도 줄. */
const lineOver = ({ x, y }: { x: number; y: number }): Corner => ({ reach: SIZE.width - x + 40, bottom: y + 10 });

it.each([['낮의 해', 13], ['밤의 달', 23]])('%s: 한도 줄의 너비 안이면 같은 시각의 자리에서 줄의 밑으로 내려간다', async (_, hour) => {
  const plain = await sunIn('물음이 없는 하루', undefined, undefined, hour);
  const line = lineOver(plain);
  expect(await sunIn('물음이 없는 하루', undefined, line, hour)).toEqual({ x: plain.x, y: line.bottom + SUN + 12 });
});

it.each([[8, 344.58], [13, 232.4], [23, 288.24]])('비킬 것이 없는 보통 창에서 %i시의 자리는 정해져 있다', async (hour, y) => {
  const sun = await sunIn('물음이 없는 하루', undefined, undefined, hour);
  expect(sun.x).toBe(1066.5);
  expect(sun.y).toBeCloseTo(y, 1);
});

it('한도 줄이 옆이나 위로 떨어져 있으면 제자리다', async () => {
  const plain = await sunIn('물음이 없는 하루');
  for (const line of [{ reach: SIZE.width - plain.x - SUN, bottom: plain.y + 10 }, { reach: SIZE.width - plain.x + 40, bottom: plain.y - SUN - 12 }]) {
    expect(await sunIn('물음이 없는 하루', undefined, line)).toEqual(plain);
  }
});

it('다른 글을 비키다가 한도 줄로 올라가지 않는다', async () => {
  const plain = await sunIn('물음이 없는 하루', undefined, undefined, 13);
  const words = { left: 220, top: plain.y - 10, right: SIZE.width, bottom: plain.y + 100 };
  const line = { reach: SIZE.width, bottom: plain.y - SUN - 12 };
  expect((await sunIn('물음이 없는 하루', words, undefined, 13)).y).toBeLessThan(plain.y);
  expect((await sunIn('물음이 없는 하루', words, line, 13)).y).toBeGreaterThan(words.bottom + SUN);
});

it('솟는 동안 온 한도 줄은 다 솟은 뒤에 비킨다', async () => {
  const plain = await sunIn('물음이 없는 하루', undefined, undefined, 13);
  const line = lineOver(plain);
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', (go: FrameRequestCallback) => frames.push(go));
  vi.stubGlobal('cancelAnimationFrame', () => { frames.length = 0; });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  try {
    const picture = await draw('물음이 없는 하루', INSET, 13, { motion: true, pace: 'full' as never });
    const drawn = suns().length;
    picture.set({ inset: { ...INSET, corner: line } });
    expect(frames, '솟는 것을 끊지 않는다').toHaveLength(1);
    expect(suns()).toHaveLength(drawn);
    vi.advanceTimersByTime(700);
    frames.shift()!(performance.now());
    expect(suns().slice(drawn)).toEqual([plain, { x: plain.x, y: line.bottom + SUN + 12 }]);
    picture.destroy();
  } finally { vi.useRealTimers(); document.body.replaceChildren(); }
});

it('기간을 바꿔 산이 이어지는 동안 온 한도 줄은 다 이어진 뒤에 비킨다', async () => {
  const week = drawings('ko', ko).find((d) => (d.values as { view: string }).view === 'week')!;
  const plain = await sunIn(week.name);
  const line = lineOver(plain);
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (go: FrameRequestCallback) => frames.push(go));
  vi.stubGlobal('cancelAnimationFrame', () => { frames.length = 0; });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  try {
    const picture = await draw('물음이 없는 하루', INSET, 13);
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    picture.set({ motion: true, pace: 'full' } as never);
    picture.update(week.values as never);
    const drawn = suns().length;
    picture.set({ inset: { ...INSET, corner: line } });
    expect(frames, '이어지는 것을 끊지 않는다').toHaveLength(1);
    expect(suns()).toHaveLength(drawn);
    vi.advanceTimersByTime(700);
    frames.shift()!(performance.now());
    expect(suns().slice(drawn)).toEqual([plain, { x: plain.x, y: line.bottom + SUN + 12 }]);
    picture.destroy();
  } finally { vi.useRealTimers(); document.body.replaceChildren(); }
});

it('다 선 뒤에 온 한도 줄은 앞의 해를 겹치지 않고 새 자리의 해 하나만 그린다', async () => {
  const plain = await sunIn('물음이 없는 하루', undefined, undefined, 13);
  const picture = await draw('물음이 없는 하루', INSET, 13);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const drawn = suns().length;
  picture.set({ motion: true, pace: 'slow' } as never);
  const before = suns().length;
  let laid = 0;
  const page = document.querySelector('canvas')!.getContext('2d')! as unknown as Record<string, unknown>;
  page.drawImage = () => { laid++; };
  picture.set({ inset: { ...INSET, corner: lineOver(plain) } });
  expect(before).toBeGreaterThanOrEqual(drawn);
  expect(suns().slice(before)).toEqual([{ x: plain.x, y: lineOver(plain).bottom + SUN + 12 }]);
  expect(laid, '화면에 까는 장은 새것 하나다').toBe(1);
  picture.destroy();
  document.body.replaceChildren();
});

/** 메뉴 막대의 작은 창. 낮은 그림의 해는 반지름이 9 다. */
it.each([[168, 23], [168, 0], [168, 13], [112, 23], [112, 0]])('높이 %i 의 작은 그림, %i시: 오른쪽을 비운 만큼 해와 달이 안으로 들어온다', async (height, hour) => {
  const at = async (right: number): Promise<number> => {
    (await draw('물음이 없는 하루', { left: 0, right, top: 0, bottom: 0 }, hour, { width: 380, height })).destroy();
    return arcs.find((a) => a.r === 9)!.x;
  };
  const [edge, inside] = [await at(8), await at(48)];
  expect(edge + 9).toBeGreaterThan(380 - 16);
  expect(inside + 9).toBeLessThan(380 - 30);
  document.body.replaceChildren();
});

it.each([10, 11, 12, 13, 14])('%i시: 한도 줄 밑으로 내려온 해가 등불에 붙는 대화 이름을 밀어내지 않는다', async (hour) => {
  const { values } = drawings('ko', ko).find((d) => d.name === '하루')! as { values: { now: number; marks: { kind: string; at: number }[]; hours: { hour_ts: number; a: number }[] } };
  const earlier = (new Date(values.now).getHours() - hour) * 3_600_000;
  const high = {
    ...values, now: values.now - earlier, low: 0, sky: [], talks: ['a', 'b', 'c'].map((id) => ({ id, name: id === 'a' ? '검색 화면 정리하기' : id })),
    // 봉우리가 높아야 이름이 등의 아래쪽에 못 앉고, 해가 온 왼쪽 자리만 남는다
    hours: values.hours.map((h) => ({ ...h, hour_ts: h.hour_ts - earlier, a: h.a * 2.2 })),
    marks: values.marks.filter((m) => m.kind === 'waiting').map((m) => ({ ...m, at: m.at - earlier })),
  };
  const narrow = { left: 92, right: 12, top: 210, bottom: 210, textEnd: 400 };
  const named = async (corner?: Corner): Promise<boolean> => {
    const picture = await draw('하루', { ...narrow, corner }, undefined, { width: 720, height: 608 }, high);
    picture.destroy();
    document.body.replaceChildren();
    return texts.includes('검색 화면 정리하기');
  };
  expect(await named(), '한도 줄이 없을 때').toBe(true);
  expect(await named({ reach: 104, bottom: 98 }), '한도 줄이 있을 때').toBe(true);
});
