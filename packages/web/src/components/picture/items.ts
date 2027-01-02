/**
 * components/picture/items.ts — 그림에서 고를 수 있는 것과 그 차례. 그림이 아니라 값에서 낸다.
 *
 * 모든 테마가 같은 것을 같은 차례로 고르게 하고, 마우스와 키보드가 같은 기록을 주게 한다.
 * 테마의 hit 은 kind 와 id 만 맞으면 된다:
 *   rest = 그 시각에 쓴 것 모두, hour_ts(테마가 hour 로 답해도 같은 것이다) · day = 그 지역의 2027-01-01(path 는 칸 번호)
 *   talk = 대화 id, 누른 시각은 at, 꽃처럼 파일을 남긴 표시면 made · turn = 그 칸의 turnId · mark = 대화 id + kind(예: s3waiting) · sky = 막히기 시작한 때(from) · clear = 「또」의 번호
 * 하루 그림은 talk, rest, mark, sky, clear 를, 한 주와 30일은 day, mark, clear 만 고른다.
 */
import type { Hit, Picked, PictureKind, ThemeValues } from '../../themes/types';
import { leftBy } from './alive';
import { dayName, hourName, momentName } from './words';

export interface PictureItem extends Picked {
  kind: 'day' | 'talk' | 'rest' | 'turn' | 'mark' | 'sky' | 'clear';
  name: string;
  /** 수(쓴 양, 나온 횟수)이거나 받은 글. talk 은 at 의 한 시간에 쓴 양이다. */
  value: number | string;
  /** talk 은 누른 시각. 키보드로 고르면 그 대화가 가장 많이 쓴 시각이다. */
  at: number;
  /** talk 만. 기간 전체에서 그 대화의 몫(%). 메뉴에 적힌 수와 같다. */
  share?: number;
  /** rest 만. value 가운데 많이 쓴 다섯 밖의 대화가 쓴 양. */
  others?: number;
  /** mark 와 sky 만. */
  talkId?: string;
  /** 누르면 바로 갈 요청. 모르면 없다. talk 은 파일을 남긴 표시를 눌렀을 때만 있다. */
  turnId?: string | null;
}

/** 고른 것. at 이 있으면 그 시각의 것이고, made 면 그때 파일을 남긴 표시다. */
export interface Choice extends Picked { at?: number; made?: true }

export const keyOf = (pick: Picked): string => `${pick.kind} ${pick.id}`;
export const choiceOf = ({ kind, id, at, made }: Hit): Choice => ({ kind: kind === 'hour' ? 'rest' : kind, id, ...(kind === 'talk' && at !== undefined && { at, ...(made && { made: true }) }) });

const two = (n: number): string => String(n).padStart(2, '0');
const dateOf = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

/** 같은 때면 적힌 차례 그대로다. */
const inTime = (items: PictureItem[]): PictureItem[] => items.sort((a, b) => a.at - b.at);

function dayItems(v: ThemeValues['day'], { allName, clearName, shareOf, nameOf }: Say): PictureItem[] {
  const marks = v.marks.map((m): PictureItem => (m.kind === 'clear' ? { kind: 'clear', id: m.id, name: clearName, value: m.name, at: m.at } : {
    kind: 'mark', id: m.talkId + m.kind, name: nameOf(m.talkId) ?? momentName(m.at), value: m.text, at: m.at, talkId: m.talkId, turnId: m.turnId,
  }));
  if (v.view !== 'day') {
    return inTime([...v.days.filter((d) => d.weight > 0).map((d): PictureItem => ({ kind: 'day', id: dateOf(d.day_start), name: dayName(d.day_start), value: d.weight, at: d.day_start })), ...marks]);
  }
  const talks = v.talks.flatMap(({ id, name }): PictureItem[] => {
    const most = v.hours.reduce((a, h) => ((h[id] ?? 0) > (a?.[id] ?? 0) ? h : a), v.hours[0]);
    return most?.[id] > 0 ? [{ kind: 'talk', id, name, value: most[id], at: most.hour_ts, share: shareOf(id) }] : [];
  });
  const rests = v.hours.map((h): PictureItem => ({ kind: 'rest', id: h.hour_ts, name: allName(hourName(h.hour_ts)), value: v.talks.reduce((a, { id }) => a + (h[id] ?? 0), h.rest), at: h.hour_ts, others: h.rest }));
  const skies = (v.sky ?? []).map((s): PictureItem => ({ kind: 'sky', id: s.from, name: s.text, value: s.tool, at: s.from, talkId: s.talkId, turnId: s.turnId }));
  return inTime([...talks, ...rests.filter((r) => Number(r.value) > 0), ...marks, ...skies]);
}

/** 오늘에서 세어 칸 번호의 날 0시. */
function dayOfCell(cell: number, now: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.setDate(day.getDate() + cell - 29);
}

export interface Say {
  now: number;
  /** 그 시각에 쓴 것 모두의 이름. */
  allName: (when: string) => string;
  /** 「재발 없음」이 된 날의 이름. */
  clearName: string;
  /** 기간 전체에서 그 대화의 몫(%). */
  shareOf: (talkId: string) => number;
  /** 표시가 선 대화의 이름. 가리기를 거친 것이고, 이름이 안 왔으면 없다. */
  nameOf: (talkId: string) => string | undefined;
}

const ITEMS: { [K in PictureKind]: (values: ThemeValues[K], say: Say) => PictureItem[] } = {
  day: dayItems,
  talk: (v) => v.cells.map((c, i) => ({ kind: 'turn', id: c.turnId, name: momentName(c.at), value: c.weight, at: c.at })),
  // 작은 그림은 줄 전체가 단추라 그림 안에서 고를 것이 없다.
  talkMini: () => [],
  path: (v, { now }) => Array.from({ length: 30 + v.ahead }, (_, i) => {
    const at = dayOfCell(i, now);
    return { kind: 'day', id: i, name: dayName(at), value: v.hits[i] ?? 0, at };
  }),
};

export const itemsOf = <K extends PictureKind>(kind: K, values: ThemeValues[K], say: Say): PictureItem[] => ITEMS[kind](values, say);

/** 고른 것에 맞는 것. 대화는 누른 시각의 값으로 바꾸고, 파일을 남긴 표시면 그 요청을 붙여 준다. */
export function itemAt<K extends PictureKind>(items: PictureItem[], values: ThemeValues[K] | null, choice: Choice | null): PictureItem | null {
  const item = choice && items.find((one) => keyOf(one) === keyOf(choice));
  if (!item || !values) return null;
  const hour = choice.at !== undefined && 'hours' in values ? values.hours.find((h) => h.hour_ts === choice.at) : undefined;
  if (!hour?.[item.id]) return item;
  return { ...item, at: hour.hour_ts, value: hour[item.id], ...(choice.made && { turnId: leftBy(hour, String(item.id)) }) };
}

/** 그날 그 대화(rest 는 다섯 밖의 대화)가 쓴 양. */
export const usedOn = (v: ThemeValues['day'], at: number, talkId: string): number => ('days' in v && v.days.find((d) => d.day_start === at)?.[talkId]) || 0;
