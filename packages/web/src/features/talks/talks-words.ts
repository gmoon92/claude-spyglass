/**
 * features/talks/talks-words.ts — 대화 장면의 때, 길이, 배수, 찾은 줄의 글(순수)
 *
 * 기록이 말하지 않는 것은 쓰지 않는다. 호출 흐름: TalksScreen · TalkBody · TalkTurnView → 여기.
 */
import type { FindKind, FindRow, TalkCell } from '@spyglass/types';
import { autoLine, basisOf, contextText } from '../../components/picture/context-words';
import { clockName, dayName, spanName } from '../../components/picture/words';
import { timeText, type TimeUnit } from '../../lib/duration';
import { getLocale } from '../../lib/i18n-utils';
import { dateName } from '../../lib/when';

export type T = (key: string, vars?: Record<string, unknown>) => string;

/** 찾은 것의 갈래, 보이는 차례. */
export const FIND_KINDS = ['mine', 'answer', 'decision', 'file'] as const satisfies readonly FindKind[];

export const fileName = (path: string): string => path.split('/').at(-1) || path;
export const daysAgo = (at: number, now: number): number => {
  const day = (ms: number): number => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000; };
  return day(now) - day(at);
};

/** 「오늘」 「어제」 「12월 8일」. 언제부터의 기록인가를 말하는 문장에만 쓴다. 일어난 때는 whenName 이다. */
export function dayText(at: number, now: number, lang: string): string {
  const ago = daysAgo(at, now);
  if (ago >= 0 && ago <= 2) return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-ago, 'day');
  return dateName(at, now, lang, 'long');
}

/** 「9초」 「1분 14초」 「2시간 5분」. 1초가 안 되면 소수 한 자리. */
export function tookText(ms: number): string {
  const lang = getLocale();
  const of = (n: number, unit: TimeUnit, digits = 0): string => timeText(n, unit, lang.startsWith('en') ? 'narrow' : 'short', digits);
  if (ms < 1000) return of(ms / 1000, 'second', 1);
  const s = Math.round(ms / 1000);
  if (s < 60) return of(s, 'second');
  const m = Math.floor(s / 60);
  const parts = m < 60 ? [of(m, 'minute'), s % 60 > 0 ? of(s % 60, 'second') : ''] : [of(Math.floor(m / 60), 'hour'), m % 60 > 0 ? of(m % 60, 'minute') : ''];
  return parts.filter(Boolean).join(' ');
}

/** 「11:25~13:45」. 같은 분이면 하나만, 날이 다르면 「12월 30일~1월 2일」. to 는 이미 글로 바꾼 「지금」일 수 있다. */
export function spanText(from: number, to: number, now: number, running: string | null): string {
  if (daysAgo(from, to) === 0) {
    const [start, end] = [clockName(from), running ?? clockName(to)];
    return `${daysAgo(from, now) === 0 ? '' : `${dayName(from)} `}${spanName(start, end)}`;
  }
  return spanName(dayName(from), running ?? dayName(to));
}

/** 평소 대화의 몇 배인가. 1.5배가 안 되면 말하지 않는다. */
export function timesOf(t: T, used: number, usual: number | null): string {
  const times = usual ? used / usual : 0;
  if (times < 1.5) return t('ui:talks.fact.used');
  if (times >= 100) return t('ui:talks.fact.used-most');
  return t('ui:talks.fact.used-times', { n: new Intl.NumberFormat(getLocale(), { maximumFractionDigits: times < 10 ? 1 : 0 }).format(times) });
}

export { modelName } from '../../components/render/model-classify';
const pctOf = (peak: number, max: number): number => Math.min(100, Math.round((peak / max) * 100));
export const percent = (peak: number, max: number): string => `${pctOf(peak, max)}%`;

/** 그림의 칸 하나가 얼마나 찼고 무엇으로 나눴는지. 한 대화에서도 칸마다 기준이 다를 수 있다. */
export function fullLines(t: T, { peak, window_max: max, window_why: why }: Pick<TalkCell, 'peak' | 'window_max' | 'window_why'>): string[] {
  const basis = basisOf(max, why);
  if (peak === null || !max) return [];
  return [contextText(t, pctOf(peak, max), basis), autoLine(t, basis)].filter((line) => line !== null);
}

/** 제목 표시나 문장 끝에서 남은 부호. 「.env」나 「-v」처럼 글에 붙은 것은 이름의 일부다. */
const LOOSE_MARKS = /^(?:[^\p{L}\p{N}\s]+\s+)+(?=\S)/u;
/** 찾은 말 앞에 남기는 글자 수. 줄은 둘이라 이보다 길면 찾은 말이 안 보인다. */
const LEAD = 14;

/** 찾은 줄에 보일 글. 찾은 말이 앞쪽에 오게 자른다. */
export function foundText(row: FindRow): string {
  if (row.kind === 'file') return fileName(row.path ?? row.text);
  const start = Math.max(0, row.mark[0] - LEAD);
  const text = row.text.slice(start).replace(/\s+/g, ' ').trimStart();
  return start > 0 ? `…${text}` : text.replace(LOOSE_MARKS, '');
}

/** 찾는 말이 든 자리에서 글을 나눈다. 홀수 번째가 찾은 말이다. */
export function splitFound(text: string, words: readonly string[]): string[] {
  const all = words.filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return all.length === 0 ? [text] : text.split(new RegExp(`(${all.join('|')})`, 'giu'));
}
