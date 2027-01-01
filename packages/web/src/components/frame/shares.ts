/** components/frame/shares.ts — 「많이 쓴 대화」의 몫. 다섯과 「그 밖」을 더하면 늘 100 이다(순수). */
import type { DayPicture } from '@spyglass/types';

export interface Share {
  /** null 은 「그 밖」. */
  id: string | null;
  percent: number;
}

export const FEW = 3;
/** 한 줄로 설 때의 몇과 「그 밖」. 넷뿐이면 하나만 접어도 자리가 거의 줄지 않으므로 좁을 때에만 접는다. */
export function fewOf(shares: Share[], count = FEW): Share[] {
  const more = shares.slice(count);
  const isAll = more.every((s) => s.id === null) || (count === FEW && more.length < 2);
  return isAll ? shares : [...shares.slice(0, count), { id: null, percent: more.reduce((a, s) => a + s.percent, 0) }];
}

/** 많이 쓴 것부터. 쓴 것이 없으면 빈 목록. */
export function sharesOf(day: DayPicture): Share[] {
  const columns: Record<string, number>[] = day.range === 'day' ? day.hours : day.days;
  const sum = (key: string): number => columns.reduce((a, c) => a + (c[key] ?? 0), 0);
  const talks = day.talks.map((id) => ({ id, used: sum(id) })).filter((x) => x.used > 0).sort((a, b) => b.used - a.used);
  const rest = sum('rest');
  const all = talks.reduce((a, x) => a + x.used, rest);
  if (all === 0) return [];
  // 내린 뒤 남은 것을 많이 깎인 것부터 하나씩 준다. 어느 것도 제 몫에서 1 넘게 벗어나지 않는다.
  const exact = [...talks.map(({ id, used }) => ({ id: id as string | null, part: (used / all) * 100 })), ...(rest > 0 ? [{ id: null, part: (rest / all) * 100 }] : [])];
  const shares: Share[] = exact.map(({ id, part }) => ({ id, percent: Math.floor(part) }));
  const left = 100 - shares.reduce((a, s) => a + s.percent, 0);
  const cut = exact.map(({ part }, i) => ({ i, lost: part - Math.floor(part) })).sort((a, b) => b.lost - a.lost);
  for (const { i } of cut.slice(0, left)) shares[i].percent += 1;
  return shares;
}

/** 이전 시각의 몫을 지금의 줄과 차례로(T24). 그때 아직 안 쓴 대화는 0 이다. 끄는 동안 줄이 뒤바뀌거나 사라지지 않는다. */
export function sharesThen(then: DayPicture, now: DayPicture): Share[] {
  const percents = new Map(sharesOf(then).map((s) => [s.id, s.percent]));
  return sharesOf(now).map(({ id }) => ({ id, percent: percents.get(id) ?? 0 }));
}
