/**
 * 하루 되감기 — 「지금」 표를 끌면 화면이 이 값만으로 그 시각의 그림을 만든다. 끄는 동안에는 서버에 묻지 않는다.
 *
 * 하루 그림(getDayHours)과 같은 셈이지만 한 시간이 아니라 5분씩 준다. 그래야 어느 시각에 서도 쓴 양이 그때까지의 호출을 더한 것과 같다.
 * 어제 쪽으로 되감으면 어제 자정부터의 합을 말하므로 어제 자정부터 준다.
 * 호출자: server routes/picture.ts
 */
import type { Database } from 'bun:sqlite';
import { hideAndCut, type DayRewind, type RewindAsk, type RewindStep } from '@spyglass/types';
import { usageWeight } from '../domain/usage-weight';
import { readable } from './now';
import { inScope, scopeSql, type ProjectScope } from './project-scope';
import { localDayStart, median, round, USAGE_TODAY_MIN_DAYS, usageReader, USUAL_DAYS, withGoneSessions } from './request/token-usage';
import { HOUR_MS, hourOf } from './usage/api-calls';
import { callRows, rawKeptFrom } from './usage/usage-rows';

const STEP_MS = 5 * 60_000;
const STEPS_IN_HOUR = HOUR_MS / STEP_MS;
const STEPS = 24 * STEPS_IN_HOUR;
const ASK_TEXT_MAX = 200;

/** @param talks 하루 그림의 다섯 대화. 나머지는 rest 에 모은다. */
export function getDayRewind(db: Database, { now, talks, project = null }: { now: number; talks: string[]; project?: ProjectScope | null }): DayRewind {
  const from = daysBefore(now, 1);
  return { step_ms: STEP_MS, from, steps: stepsOf(db, from, now, talks, project), usual: usualOf(db, now, project), asks: asksIn(db, from, now, project) };
}

function daysBefore(now: number, days: number): number {
  const d = new Date(localDayStart(now));
  return d.setDate(d.getDate() - days);
}

function stepsOf(db: Database, from: number, now: number, talks: string[], project: ProjectScope | null): RewindStep[] {
  const layer = new Set(talks);
  const steps = new Map<number, Record<string, number>>();
  for (const c of callRows(db, from, now)) {
    if (project && (c.sessionId === null || !inScope(project, c.sessionId))) continue;
    const at = from + Math.floor((c.timestamp - from) / STEP_MS) * STEP_MS;
    const key = c.sessionId !== null && layer.has(c.sessionId) ? c.sessionId : 'rest';
    const step = steps.get(at) ?? steps.set(at, { rest: 0 }).get(at)!;
    step[key] = (step[key] ?? 0) + usageWeight(c);
  }
  return [...steps].sort(([a], [b]) => a - b).map(([at, used]) => ({ ...Object.fromEntries(Object.entries(used).map(([k, v]) => [k, round(v, 2)])), at }) as RewindStep);
}

/** 어제와 오늘의 평소. 보는 날 자신은 들지 않아야 같은 시각이 언제 보아도 같은 값이다. */
function usualOf(db: Database, now: number, project: ProjectScope | null): DayRewind['usual'] {
  const starts = Array.from({ length: USUAL_DAYS + 2 }, (_, i) => daysBefore(now, USUAL_DAYS + 1 - i));
  const days = sumsByStep(db, starts, project);
  return { yesterday: middleOf(days.slice(0, -1)), today: middleOf(days.slice(1)) };
}

/** 쓴 날들의 가운뎃값. 쓴 날이 이레가 안 되면 null. */
function middleOf(days: number[][]): number[] | null {
  const used = days.filter((d) => d[STEPS]! > 0);
  return used.length < USAGE_TODAY_MIN_DAYS ? null : Array.from({ length: STEPS + 1 }, (_, i) => round(median(used.map((d) => d[i]!)), 1));
}

/** 날마다 자정부터 더해 간 양. starts 의 마지막은 세지 않는 날의 자정이다. */
function sumsByStep(db: Database, starts: number[], project: ProjectScope | null): number[][] {
  const first = starts[0]!;
  const end = starts.at(-1)! - 1;
  const scope = withGoneSessions(db, project, first);
  const days = starts.slice(0, -1).map(() => new Array<number>(STEPS + 1).fill(0));
  const add = (at: number, weight: number): void => {
    const day = starts.findLastIndex((s) => s <= at);
    days[day]![Math.min(STEPS - 1, Math.floor((at - starts[day]!) / STEP_MS)) + 1]! += weight;
  };
  // 원본이 정리된 시간은 합계만 남아 고르게 나눈다. 「오늘 쓴 양」(getUsageToday)의 마지막 한 시간과 같은 어림이다.
  const kept = Math.min(end + 1, Math.max(first, Math.ceil(rawKeptFrom(db) / HOUR_MS) * HOUR_MS));
  for (const c of callRows(db, kept, end)) if (!scope || inScope(scope, c.sessionId)) add(c.timestamp, usageWeight(c));
  for (const c of kept > first ? usageReader(db, first, kept - 1, scope)(first, kept - 1) : []) {
    for (let i = 0; i < STEPS_IN_HOUR; i++) add(Math.max(first, hourOf(c.timestamp) + i * STEP_MS), usageWeight(c) / STEPS_IN_HOUR);
  }
  return days.map((steps) => { let sum = 0; return steps.map((w) => (sum += w)); });
}

/** 내가 한 부탁, 앞선 것부터. 세는 금은 countMyAsks(my-asks.ts)와 같다. */
function asksIn(db: Database, from: number, now: number, project: ProjectScope | null): RewindAsk[] {
  const scope = project ? scopeSql(project, 'r.session_id') : null;
  const rows = db.query(`
    SELECT r.session_id AS talkId, r.turn_id AS turnId, r.timestamp AS at, r.preview, r.preview_algo FROM requests r
     WHERE r.type = 'prompt' AND r.prompt_origin = 'human' AND r.timestamp >= ? AND r.timestamp <= ?
       AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = r.session_id AND s.hub_role = 'worker') ${scope ? `AND ${scope.sql}` : ''}
     ORDER BY r.timestamp, r.id
  `).all(from, now, ...(scope?.params ?? [])) as Array<{ talkId: string; turnId: string | null; at: number; preview: string | null; preview_algo: string | null }>;
  return rows.map(({ preview, preview_algo, ...ask }) => {
    const text = readable(preview, preview_algo);
    return { ...ask, text: text === null ? null : hideAndCut(text, ASK_TEXT_MAX) };
  });
}
