/**
 * components/picture/alive.ts — 하루 그림을 움직이는 값. 서버가 준 기록을 테마가 받는 모양과 글로 바꾼다.
 *
 * 금은 @spyglass/types weather.ts 에 있다. 시각(at) 하나로 정하므로 되감은 하루도 같은 길을 지난다.
 * 안개, 비, 구름이라는 말은 글에 쓰지 않는다. 테마마다 다른 모습이기 때문이다.
 */
import type { DayAlive, DayHour, PictureMark, Season, Sky } from '@spyglass/types';
import { LOW_FROM, lowOf, seasonOf, skyAt } from '../../../../types/src/weather';
import { toolWords } from '../../lib/wall-words';
import type { QuotaInput } from '../../features/topbar/quota-view';
import type { ThemeAlive, ThemeSky } from '../../themes/types';
import { clockName, type T } from './words';

/** 이 컴퓨터가 있는 곳의 철. */
export const seasonHere = (at: number): Season => seasonOf(at, Intl.DateTimeFormat().resolvedOptions().timeZone);

const HOUR_MS = 3_600_000;
/** 한도를 본 지 이보다 오래되면 지금 것이 아니다. */
const LIMIT_OLD_MS = 15 * 60_000;
/** 일어난 지 이보다 지났으면 방금이 아니다. */
const JUST_MS = 2 * 60_000;
/** 평소와 견준 배수가 이 사이면 평소만큼이다. */
const SAME = [.8, 1.25] as const;

/** 찬 정도를 아는 한도. 낡았으면 없는 것으로 본다. */
function limitsNow(quota: QuotaInput | null, now: number): { five: number | null; week: number | null } {
  if (!quota || quota.observedAt === null || now - quota.observedAt > LIMIT_OLD_MS) return { five: null, week: null };
  return { five: quota.five?.pct ?? null, week: quota.week?.pct ?? null };
}

export function skyText(t: T, { from, to, count, open, solved }: Sky): string {
  const stuck = t('ui:living.stuck', { when: clockName(from), n: count });
  if (open) return stuck;
  return `${stuck} · ${solved ? t('ui:living.cleared', { when: clockName(to) }) : t('ui:living.no-more')}`;
}

/** 값이 없으면 {} 이고 그림은 움직이지 않는다. 기록이 끊겼으면 부르는 쪽이 alive 를 주지 않는다. */
export function aliveOf(alive: DayAlive | undefined, { at, quota, t }: { at: number; quota: QuotaInput | null; t: T }): Partial<ThemeAlive> {
  if (!alive) return {};
  const going = new Set(alive.live.map((l) => l.talkId));
  const { five, week } = limitsNow(quota, at);
  return {
    live: alive.live.map(({ talkId, rate }) => ({ talkId, rate })),
    sky: alive.stuck.flatMap((run): ThemeSky[] => {
      const sky = skyAt(run, at, going.has(run.talkId) || (run.solved_at ?? run.fails.at(-1)!) > at);
      return sky ? [{ ...sky, talkId: run.talkId, tool: toolWords(t, run.tool), text: skyText(t, sky), turnId: run.turnId }] : [];
    }),
    low: lowOf([five, week]),
    season: seasonHere(at),
  };
}

/** 시각마다 대화마다 끝난 부탁의 수(done)와 그 가운데 파일을 남긴 것(made), 그 마지막 요청(left)을 얹는다. 약속의 자리가 hours[i] 라 대화의 쓴 양 옆에 놓인다. */
export function withDone(hours: DayHour[], alive: DayAlive | undefined, at: number): DayHour[] {
  if (!alive) return hours;
  const byHour = Map.groupBy(alive.done.filter((d) => d.at <= at), (d) => Math.floor(d.at / HOUR_MS));
  return hours.map((h) => {
    const done: Record<string, number> = {};
    const made: Record<string, number> = {};
    const left: Record<string, string> = {};
    for (const { talkId, files, turnId } of byHour.get(Math.floor(h.hour_ts / HOUR_MS)) ?? []) {
      done[talkId] = (done[talkId] ?? 0) + 1;
      if (files === 0) continue;
      made[talkId] = (made[talkId] ?? 0) + 1;
      if (turnId !== null) left[talkId] = turnId;
    }
    return { ...h, done, made, left } as unknown as DayHour;
  });
}

/** 방금 일어난 것만. 되감은 그림에는 없다. */
export function justOf(hours: DayHour[], marks: PictureMark[], alive: DayAlive | undefined, at: number): ThemeAlive['just'] {
  const fresh = (then: number): boolean => then <= at && at - then < JUST_MS;
  const made = (alive?.done ?? []).filter((d) => d.files > 0 && fresh(d.at)).flatMap(({ talkId, at: then }) => {
    const hour = hours.find((h) => Math.floor(h.hour_ts / HOUR_MS) === Math.floor(then / HOUR_MS));
    return hour ? [{ id: talkId, at: hour.hour_ts }] : [];
  });
  return [...made, ...marks.flatMap((m) => (m.kind === 'clear' && fresh(m.at) ? [{ id: m.id, at: m.at }] : []))];
}

type Counts = Partial<Record<'done' | 'made', Record<string, number>>>;
const countOf = (of: keyof Counts) => (hour: DayHour | undefined, talkId: string): number => (hour as unknown as Counts | undefined)?.[of]?.[talkId] ?? 0;
/** 그 시각에 그 대화에서 끝난 부탁의 수. */
export const doneOf = countOf('done');
/** 그 가운데 파일을 생성·수정한 것. */
export const madeOf = countOf('made');
/** 그 가운데 마지막으로 파일을 생성·수정한 요청. */
export const leftBy = (hour: DayHour | undefined, talkId: string): string | undefined => (hour as unknown as { left?: Record<string, string> } | undefined)?.left?.[talkId];

/** 지난 5분에 쓴 것이 평소의 몇 배인가의 글. 평소를 모르면 null. */
export function paceText(t: T, times: number | null): string | null {
  if (times === null) return null;
  return times < SAME[0] ? t('ui:living.pace-less') : times <= SAME[1] ? t('ui:living.pace-same') : t('ui:living.pace-more', { ratio: times.toFixed(1) });
}

/** 그림을 못 보는 사람에게 이어 읽어 줄 글: 아직 안 풀린 막힘과 가까운 한도. */
export function aliveText(t: T, sky: readonly ThemeSky[], quota: QuotaInput | null, now: number): string {
  const { five, week } = limitsNow(quota, now);
  return [
    ...sky.filter((s) => s.open).map((s) => `${s.text}, ${s.tool}`),
    ...(week !== null && week >= LOW_FROM ? [t('ui:living.limit-week', { pct: Math.round(week) })] : []),
    ...(five !== null && five >= LOW_FROM ? [t('ui:living.limit-five', { pct: Math.round(five) })] : []),
  ].join('. ');
}
