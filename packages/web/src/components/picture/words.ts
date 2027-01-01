/**
 * components/picture/words.ts — 그림과 표에 적을 시각, 날, 쓴 양의 글. 테마에는 글이 없고 여기서 만들어 준다. 때를 적는 법은 lib/when.ts 하나이고, 여기서 지금 언어를 넣는다.
 */
import { getLocale } from '../../lib/i18n-utils';
import * as when from '../../lib/when';
import type { PictureText } from '../../themes/types';

export { whenName } from '../../lib/when';

const english = (): boolean => when.isEnglish(getLocale());
export const clockName = (at: number): string => when.clockName(at, getLocale());
export const spanName = (from: string, to: string): string => when.spanName(from, to, getLocale());
export const hourName = (at: number): string => when.hourName(at, getLocale());
export const weekdayName = (at: number): string => when.weekdayName(at, getLocale());
export const weekdayShort = (at: number): string => when.weekdayName(at, getLocale(), 'short');

const format = (options: Intl.DateTimeFormatOptions) => (at: number): string => new Intl.DateTimeFormat(getLocale(), options).format(at);
export const dayName = format({ month: 'short', day: 'numeric' });
const moment24 = format({ month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const moment12 = format({ month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h12' });
export const momentName = (at: number): string => (english() ? moment12 : moment24)(at);

/** 쓴 양. 「3,240만」과 「1.2억」처럼 큰 단위이거나 수가 작을 때만 소수 한 자리를 적는다. */
export function usedName(value: number): string {
  const short = (digits: number): string => new Intl.NumberFormat(getLocale(), { notation: 'compact', useGrouping: 'always', maximumFractionDigits: digits }).format(value);
  const unit = english() ? [1e9, 1e6, 1e3] : [1e8, 1e4];
  const inUnit = value / (unit.find((u) => value >= u) ?? 1);
  return short(value >= unit[0] || inUnit < 10 ? 1 : 0);
}

/** 내가 한 말을 따옴표로 싼다. 모양은 언어를 따른다. */
export const quoted = (text: string): string => (/^(ko|ja)/.test(getLocale()) ? `「${text}」` : `“${text}”`);

/** useTranslation 의 t. i18next 의 TFunction 은 설치본이 두 벌일 때 서로 맞지 않는다(i18next-type-import-guard). */
export type T = (key: string, vars?: Record<string, unknown>) => string;

/** 그림 안에 적는 글. days 는 날 그림의 칸 수이고 하루 그림이면 null. */
export function pictureText(t: T, days: number | null): PictureText {
  return {
    now: t('ui:picture.now'), today: t('ui:picture.today'), yesterday: t('ui:picture.yesterday'), typical: t('ui:picture.typical'), first: t('ui:picture.first'), last: t('ui:picture.last'),
    full: t('ui:picture.full'), filled: t('ui:picture.filled'), fill: t('ui:picture.fill', { n: '{n}' }),
    used: t('ui:picture.used-today'),
    span: days === null ? undefined : t('ui:picture.span', { n: days, count: days }),
    hour: (at) => ({ 0: t('ui:picture.midnight'), 12: t('ui:picture.noon') })[new Date(at).getHours()] ?? hourName(at),
    clock: clockName,
    day: days !== null && days <= 7 ? weekdayShort : dayName,
  };
}
