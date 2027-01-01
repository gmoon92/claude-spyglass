/** themes/thumb-day.ts — 테마를 고르는 작은 그림 셋이 함께 쓰는 하루. 지어낸 값이다. 글자가 안 들어갈 크기라 적을 글은 비운다. */
import type { PictureText, ThemeValues } from './types';

const HOUR = 3_600_000;
const NOON = new Date(2026, 3, 15, 12).getTime();
const at = (hour: number): number => NOON + (hour - 12) * HOUR;

/** 시각(어제는 0보다 작다)마다 다섯 대화와 나머지의 양. */
const USED: [hour: number, a: number, b: number, c: number, d: number, e: number, rest: number][] = [
  [-8, 3, 2, 0, 0, 0, 1], [-7, 4, 0, 1, 0, 0, 0], [-6, 0, 0, 2, 0, 0, 1], [-4, 0, 0, 0, 2, 0, 0], [-3, 0, 1, 0, 3, 0, 1], [-2, 0, 0, 0, 1, 0, 0],
  [8, 1, 0, 0, 0, 0, 0], [9, 4, 2, 0, 0, 0, 1], [10, 6, 3, 0, 0, 0, 1], [11, 0, 5, 0, 0, 2, 0], [13, 0, 0, 3, 0, 1, 0], [14, 2, 0, 6, 0, 1, 1], [15, 0, 0, 4, 0, 0, 0],
];

// 빈 글('')이면 그림이 제 말을 적는다. 그래서 빈칸 하나를 준다.
const BLANK = ' ';
const blank = (): string => BLANK;
export const THUMB_TEXT: PictureText = { now: BLANK, today: BLANK, yesterday: BLANK, typical: BLANK, first: BLANK, last: BLANK, full: BLANK, filled: BLANK, fill: BLANK, used: BLANK, hour: blank, clock: blank, day: blank };

export const THUMB_DAY: ThemeValues['day'] = {
  view: 'day', now: at(15.5), typical: 5, marks: [],
  talks: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: BLANK })),
  scale: { max: 12, ticks: [], format: blank },
  hours: USED.map(([hour, a, b, c, d, e, rest]) => ({ hour_ts: at(hour), a, b, c, d, e, rest })),
};
