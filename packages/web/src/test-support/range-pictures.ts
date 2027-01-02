/** test-support/range-pictures.ts — 기간을 바꾸는 시험의 값과, 시험이 돌리는 화면의 장. 값은 모두 지어냈다. */
import { vi } from 'vitest';
import ko from '../../locales/ko/ui.json';
import { seatLabels } from '../components/picture/seats';
import { folders } from '../themes/folders';
import type { PictureHandle, PictureOptions, ThemeValues } from '../themes/types';
import { wordsIn } from './drawn-pictures';

export type Day = ThemeValues['day'];

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** --move 의 길이. 시험의 문서에는 CSS 가 없어 그림의 기본값으로 간다. */
export const MOVE = 320;
const NOW = new Date(2027, 0, 5, 16, 30).getTime(), TODAY = new Date(2027, 0, 5).getTime();

const common = { now: NOW, typical: null, marks: [], low: null, season: 'summer', live: [], sky: [], talks: [{ id: 'a', name: '보고서' }, { id: 'b', name: '쇼핑몰' }] };
const scale = (max: number): object => ({ max, ticks: [max / 2], word: '사용량', format: String });
export const days = (view: 'week' | 'month', used: number[]): Day => ({ ...common, view, days: used.map((weight, i) => ({ day_start: TODAY - (used.length - 1 - i) * DAY, weight, rest: weight, sessions: 1 })), scale: scale(Math.max(...used)) }) as unknown as Day;
/** @param used 시각마다 [대화 a 가 쓴 양, 나머지]. */
export const today = (used: Record<number, [number, number]>, more: object = {}): Day => ({ ...common, view: 'day', hours: Object.entries(used).map(([hour, [a, rest]]) => ({ hour_ts: TODAY + Number(hour) * HOUR, a, rest })), scale: scale(90), ...more }) as unknown as Day;
export const at = (hour: number): number => TODAY + hour * HOUR;
export const WEEK = days('week', [40, 80, 60, 0, 90, 30, 70]);
export const MONTH = days('month', Array.from({ length: 30 }, (_, i) => (i % 9 === 4 ? 0 : 20 + (i * 37) % 70)));
export const HOURS = today({ 2: [30, 0], 9: [20, 30], 11: [90, 0], 14: [40, 0] });

/** 화면의 장과 시계를 시험이 돌린다. beforeEach 에서 부르고, 끝나면 모든 mock 을 되돌린다. */
export function runFrames(before: () => void): { frame: (ms: number) => void; settle: () => void; waiting: () => number } {
  let due: FrameRequestCallback[] = [], clock = 1000;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => due.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => { due = []; });
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const frame = (ms: number): void => {
    clock += ms;
    const now = due;
    due = [];
    before();
    now.forEach((run) => run(clock));
  };
  return { frame, settle: () => { for (let i = 0; i < 200 && due.length; i++) frame(16); }, waiting: () => due.length };
}

const STILL = { motion: false, pace: 'still' } as unknown as Partial<PictureOptions>;
/** @param more 'still' 이면 「동작 줄이기」로 연다. */
export async function openDay(theme: string, values: Day, more: Partial<PictureOptions> | 'still' = {}): Promise<PictureHandle<Day>> {
  await folders.pictures[`./${theme}/pictures.js`]();
  const box = document.body.appendChild(document.createElement('div'));
  return window.SpyTheme![theme].day(box, values, { width: 1100, height: 760, inset: { top: 190, right: 24, bottom: 130, left: 100, text: 500, say: 420 }, dark: false, pick: null, motion: true, pace: 'full', seat: seatLabels, text: wordsIn('ko', ko, null), ...(more === 'still' ? STILL : more) } as PictureOptions);
}
