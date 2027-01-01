/** components/panels/limit-words.ts — 한도의 밑에 적는 글. 패널과, 패널을 껐을 때 남는 한 줄이 함께 쓴다. */
import { clockName, dayName, weekdayName, type T } from '../picture/words';

const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();

/** 「월요일 09:00」. */
export const weekReset = (at: number): string => `${weekdayName(at)} ${clockName(at)}`;

/** 「월요일 09:00 초기화」. 오래된 값이면 언제 본 값인지를 앞에 적고, 오늘 본 것이 아니면 날도 적는다. */
export function limitFoot(t: T, { used, reset, seen }: { used: number; reset: string; seen: number | null }, now: number): string {
  const back = t('ui:panels.limit-reset', { when: reset });
  if (seen === null) return back;
  const when = sameDay(seen, now) ? clockName(seen) : `${dayName(seen)} ${clockName(seen)}`;
  return `${t('ui:panels.limit-old', { when, percent: Math.round(used) })} · ${back}`;
}
