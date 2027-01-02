/**
 * lib/duration.ts — 걸린 시간의 글(순수)
 *
 * 호출 흐름: AskLead · MenuBar · ToolsPanel · ComputerBoard · hook-words · talks-words → 여기.
 */
import { getLocale } from './i18n-utils';

export type TimeUnit = 'day' | 'hour' | 'minute' | 'second';

/** 「9분」. 일본어의 Intl 은 「9 分」으로 띄워서 붙인다. */
export function timeText(n: number, unit: TimeUnit, unitDisplay: 'long' | 'short' | 'narrow', maximumFractionDigits = 0): string {
  const lang = getLocale();
  const text = new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay, maximumFractionDigits }).format(n);
  return lang.startsWith('ja') ? text.replace(/\s/g, '') : text;
}

/** 「9분」, 「2시간」. 1분이 안 돼도 1분이다. */
export function lastedText(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  if (minutes < 60) return timeText(minutes, 'minute', 'long');
  return minutes < 1440 ? timeText(Math.floor(minutes / 60), 'hour', 'long') : timeText(Math.floor(minutes / 1440), 'day', 'long');
}
