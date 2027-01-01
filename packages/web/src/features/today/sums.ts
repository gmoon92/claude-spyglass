/**
 * features/today/sums.ts — 「오늘」의 큰 값과 그 밑의 셋(순수)
 *
 * 하루는 자정부터 지금까지를 평소 이 시각까지와, 한 주와 30일은 하루 평균을 평소 하루와 견준다.
 * 하루의 사용량과 몇 배는 /api/usage/today 의 것이다. 메뉴 막대가 같은 답을 읽어 두 곳의 수가 같다.
 */
import type { DayPicture, DayUsed } from '@spyglass/types';
import { LOW_FROM } from '../../../../types/src/weather';
import { sharesOf } from '../../components/frame/shares';
import { getLocale } from '../../lib/i18n-utils';
import type { UsageToday } from '../../lib/usage-insights-api';
import { STALE_MS, type QuotaInput } from '../topbar/quota-view';

/** 쓴 날이 이만큼 쌓여야 평소를 말한다. 서버(token-usage.ts USAGE_TODAY_MIN_DAYS)와 같다. */
const COMPARE_DAYS = 7;
/** 평소 이 시각까지가 평소 하루의 이만큼이 안 되면 거의 안 쓰는 시각이다. 그때의 몇 배는 아무것도 말해 주지 않는다. */
const QUIET_SHARE = 0.05;

export interface Sum {
  used: number;
  /** 하루면 평소 이 시각까지, 아니면 평소 하루. 견줄 수 없으면 null. */
  usual: number | null;
  /** 평소의 몇 배. 견줄 수 없으면 null. */
  ratio: number | null;
  asks: number | null;
  tokens: DayUsed['tokens'];
  /** 견주려면 더 쌓여야 하는 날의 수. */
  daysLeft: number;
  /** 오늘이 첫날인가. */
  first: boolean;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 평소 이 시각에 거의 안 쓰나. */
function isQuiet({ typicalWeight, days }: UsageToday): boolean {
  const past = days.slice(0, -1).map((d) => d.weight).filter((w) => w > 0);
  return typicalWeight !== null && past.length > 0 && typicalWeight < median(past) * QUIET_SHARE;
}

export function sumOf(day: DayPicture, today: UsageToday): Sum {
  const { asks, tokens } = day.used;
  const common = { asks, tokens, daysLeft: Math.max(0, COMPARE_DAYS - today.daysOfHistory), first: today.daysOfHistory === 0 };
  if (day.range === 'day') {
    const quiet = isQuiet(today);
    return { ...common, used: today.weight, usual: quiet ? null : today.typicalWeight, ratio: quiet ? null : today.ratio };
  }
  const since = day.days.findIndex((d) => d.weight > 0);
  const used = day.days.reduce((n, d) => n + d.weight, 0);
  // 처음 쓴 날보다 앞은 안 쓴 날이 아니라 모르는 날이다.
  const ratio = day.typical && since >= 0 ? used / (day.days.length - since) / day.typical : null;
  return { ...common, used, usual: day.typical, ratio };
}

/** 「1.6」, 「12」. 메뉴 막대와 같은 자리까지 적는다. */
export const timesName = (ratio: number): string => new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 2 }).format(ratio);

/** 큰 값 밑의 한 문장: 하루는 가장 많이 쓴 대화의 몫, 한 주와 30일은 가장 많이 쓴 날의 몫. */
export type Said = { kind: 'talk'; id: string; percent: number } | { kind: 'day'; at: number; percent: number };

export function saidOf(day: DayPicture): Said | null {
  if (day.range === 'day') {
    const top = sharesOf(day)[0];
    return top?.id ? { kind: 'talk', id: top.id, percent: top.percent } : null;
  }
  const used = day.days.reduce((n, d) => n + d.weight, 0);
  if (used === 0) return null;
  const most = day.days.reduce((a, d) => (d.weight > a.weight ? d : a));
  return { kind: 'day', at: most.day_start, percent: Math.round((most.weight / used) * 100) };
}

/** 한 문장에 넣을 이름의 길이. 한글과 한자는 로마자 둘만큼 넓다. */
const NAME_WIDTH = 36;

/** 붙여 넣은 긴 글이 첫 요청이면 그것이 대화의 이름이다. 첫 줄에서 한 줄에 들어갈 만큼만 쓴다. */
export function shortName(name: string): string {
  const line = name.trim().split('\n', 1)[0].trim();
  let width = 0;
  let end = 0;
  for (const letter of line) {
    width += letter.codePointAt(0)! > 0x2e80 ? 2 : 1;
    if (width > NAME_WIDTH) return `${line.slice(0, end).trimEnd()}…`;
    end += letter.length;
  }
  return line;
}

export interface NearLimit { percent: number; old: boolean; resetsAt: number }

/** 7일 한도가 거의 찼는가. 그림에 구름이 내려오는 금과 같다. 다시 0 이 된 뒤의 지난 값은 말하지 않는다. */
export function nearLimit(limits: QuotaInput | null, now: number): NearLimit | null {
  const week = limits?.week;
  if (!week || week.resetsAt <= now || week.pct < LOW_FROM) return null;
  return { percent: Math.round(week.pct), old: limits.observedAt !== null && now - limits.observedAt > STALE_MS, resetsAt: week.resetsAt };
}
