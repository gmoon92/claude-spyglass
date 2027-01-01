/**
 * features/today/detail/spans.ts — 누른 것이 어느 기간의 무엇인가(순수)
 *
 * 대화의 색을 눌렀으면 그림의 기간(지난 24시간)에 그 대화가 쓴 것 모두를 읽고, 누른 시각의 요청만 먼저 보인다.
 * 시각이나 날을 눌렀으면 그 사이의 것만 읽는다.
 */
import type { DayPicture } from '@spyglass/types';
import type { TodayPlace } from '../../../app/today-route';
import type { Picked } from '../../../themes/types';
import { dateOf } from '../../../app/today-route';

export type AskPlace = Extract<TodayPlace, { kind: 'day' | 'hour' }>;
export const talkOf = (place: AskPlace): string | null => (place.kind === 'hour' ? place.talkId : null);

/** to 가 null 이면 지금까지. */
export interface Span { from: number; to: number | null }

/** 그림의 처음과 끝. */
export const pictureSpan = (day: DayPicture): { from: number; to: number } => (day.range === 'day'
  ? { from: day.from, to: day.to }
  : { from: day.days[0]?.day_start ?? 0, to: Number.MAX_SAFE_INTEGER });

/** 그림에 누른 때가 있나. 오래된 주소를 열면 없다. */
export function isInPicture(place: AskPlace, day: DayPicture): boolean {
  const { from, to } = pictureSpan(day);
  return place.to >= from && place.from <= to;
}

export function spanOf(place: AskPlace, day: DayPicture | null, now: number): Span {
  const until = (to: number): number | null => (to >= now ? null : to);
  if (talkOf(place) === null) return { from: place.from, to: until(place.to) };
  if (day?.range === 'day' && isInPicture(place, day)) return { from: day.from, to: null };
  const midnight = new Date(place.from).setHours(0, 0, 0, 0);
  return { from: midnight, to: until(new Date(midnight).setDate(new Date(midnight).getDate() + 1) - 1) };
}

export function asksPath({ from, to }: Span, { talk, project }: { talk: string | null; project: string | null }): string {
  const query = new URLSearchParams({ from: String(from) });
  if (to !== null) query.set('to', String(to));
  if (talk !== null) query.set('talk', talk);
  else if (project !== null) query.set('project', project);
  return `/api/picture/asks?${query}`;
}

/** 그림에 있는 것 모두가 사용량. */
export const totalOf = (day: DayPicture): number => (day.range === 'day'
  ? day.hours.reduce((n, h) => n + day.talks.reduce((m, id) => m + (h[id] ?? 0), h.rest), 0)
  : day.days.reduce((n, d) => n + d.weight, 0));

/** 띠가 된 그림에서 밝힐 것. */
export function bandPick(place: TodayPlace, day: DayPicture | null): Picked | null {
  if (place.kind !== 'day' && place.kind !== 'hour') return null;
  if (day && day.range !== 'day') return { kind: 'day', id: dateOf(place.from) };
  if (place.kind === 'day') return null;
  return place.talkId === null ? { kind: 'rest', id: place.from } : { kind: 'talk', id: place.talkId };
}

/** 「12%」, 「3.4%」. 아주 작으면 「<0.1%」. */
export function shareName(part: number, whole: number): string {
  const percent = whole > 0 ? (part / whole) * 100 : 0;
  if (percent > 0 && percent < 0.1) return '<0.1%';
  return `${percent >= 10 || percent === 0 ? Math.round(percent) : percent.toFixed(1)}%`;
}
