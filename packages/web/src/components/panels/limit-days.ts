/** components/panels/limit-days.ts — 7일 한도가 차 온 길을 날마다의 높이로(순수). */
import type { LimitWeek, WeekLimit } from '@spyglass/types';

const WEEK_MS = 7 * 86_400_000;
const HOUR_MS = 3_600_000;

export interface LimitDay {
  /** 그 지역의 0시. */
  at: number;
  /** 그날까지 찬 %. 아직 안 왔거나 처음 본 날보다 앞이면 null(0 이라고 말하지 않는다). */
  used: number | null;
  today: boolean;
}

const midnight = (at: number): number => new Date(at).setHours(0, 0, 0, 0);

/** 안 쓴 날은 앞의 높이로 잇는다. 오늘은 지금 값이다. */
export function limitDays(path: LimitWeek | null, now7: WeekLimit, now: number): LimitDay[] {
  const from = startOf(now7);
  if (from === null) return [];
  const points = pointsOf(path, from);
  const today = midnight(now);
  const last = (now7.resets_at ?? from + WEEK_MS) - 1;
  const days: LimitDay[] = [];
  for (let at = midnight(from); at <= last; at = new Date(at).setDate(new Date(at).getDate() + 1)) {
    const next = new Date(at).setDate(new Date(at).getDate() + 1);
    const seen = points.findLast((p) => p.at < next)?.used ?? null;
    days.push({ at, used: at > today ? null : at === today ? now7.used_percentage ?? 0 : seen, today: at === today });
  }
  return days;
}

/** 창을 막 다시 시작했으면 앞 창의 길이 온다. 그때는 아직 본 것이 없다. */
const pointsOf = (path: LimitWeek | null, from: number): LimitWeek['points'] => (path?.since != null && Math.abs(path.since - from) < HOUR_MS ? path.points : []);

/** 날들의 너비(ms). 시계를 바꾸는 날이 들어도 맞게 날짜로 센다. */
const widthOf = (days: readonly LimitDay[]): number => { const final = new Date(days.at(-1)!.at); return final.setDate(final.getDate() + 1) - days[0]!.at; };

/** 길과 그 아래의 면. 가로세로 모두 0~100 이고 아래가 100 이다. 안 쓴 동안은 평평하다. */
export interface Road { path: string; area: string; points: readonly Step[] }
/** 계단의 모서리. x 는 가로 0~100, used 는 그때부터의 %. */
export interface Step { x: number; used: number }

function road(points: readonly Step[]): Road {
  const [first, ...rest] = points;
  const path = `M${first!.x} ${100 - first!.used}${rest.map((p) => `H${p.x}V${100 - p.used}`).join('')}`;
  return { path, area: `${path}V100H${first!.x}Z`, points };
}

const place = (ms: number, width: number): number => Math.round((ms / width) * 10_000) / 100;

export interface ThisTime {
  /** 이 창에서 본 것이 없으면 null. 지금 값만 알 때 0 부터 차 온 것처럼 그리지 않는다. */
  road: Road | null;
  /** 지금의 자리. */
  here: { x: number; used: number };
}

/** 이번 창이 지금까지 차 온 길. */
export function thisTime(path: LimitWeek | null, days: readonly LimitDay[], from: number, used: number, now: number): ThisTime | null {
  if (days.length === 0) return null;
  const width = widthOf(days);
  const here = { x: place(now - days[0]!.at, width), used };
  const seen = pointsOf(path, from).filter((p) => p.at <= now).map((p) => ({ x: place(p.at - days[0]!.at, width), used: p.used }));
  return { here, road: seen.length > 0 ? road([...seen, here]) : null };
}

export interface LastTime extends Road {
  /** 길이 끝난 자리와 그때의 %. */
  end: { x: number; used: number };
  /** 앞 창의 이맘때. 그때를 본 적이 없으면 null. */
  then: number | null;
  /** 그림의 가로 자리(0~100)가 앞 창의 언제인가. */
  at: (x: number) => number;
}

/** 앞 창을 시작한 때에 맞춰 지금 창의 날들 위에 놓는다(T25). 본 값만 잇고 앞날은 어림하지 않는다. */
export function lastTime(path: LimitWeek | null, days: readonly LimitDay[], from: number, now: number): LastTime | null {
  const last = path?.last;
  const first = days[0];
  if (!last || !first || path.since === null || Math.abs(path.since - from) >= HOUR_MS) return null;
  const shift = from - last.since;
  const width = widthOf(days);
  const xOf = (at: number): number => place(at + shift - first.at, width);
  const end = last.points.at(-1)!;
  return {
    ...road(last.points.map((p) => ({ x: xOf(p.at), used: p.used }))),
    end: { x: xOf(end.at), used: end.used },
    then: last.points.findLast((p) => p.at + shift <= now)?.used ?? null,
    at: (x) => first.at + (x / 100) * width - shift,
  };
}

/** 지금 창이 0 에서 시작한 때. */
export const startOf = ({ resets_at, refilled_at }: WeekLimit): number | null => (resets_at === null ? refilled_at : resets_at - WEEK_MS);
