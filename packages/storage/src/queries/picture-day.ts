/**
 * 하루 그림 — 시각마다, 날마다 어느 대화가 얼마나 썼나. 응답의 모양은 @spyglass/types picture.ts.
 *
 * 시간 합계(usage_by_session_hour)에서 읽는다. 쓴 양과 하루의 합은 「오늘 쓴 양」(getUsageToday)과 같은 셈이다.
 * 이름은 첫 말이 사람 것인지 가리는 규칙이 서버에 있어 여기서 주지 않는다.
 * 호출자: server routes/picture.ts
 */
import type { Database } from 'bun:sqlite';
import type { DayDay, DayDays, DayHour, DayHours, DayUsed, PictureMark, PictureScale, TalkMark } from '@spyglass/types';
import { clearMarks } from './again/clear';
import { projectAliasNumbers } from './alias-numbers';
import { FRICTION_MAX_LIMIT, getFrictionSummary, STUCK_STREAK, type FrictionFilter } from './friction';
import { countMyAsks } from './my-asks';
import { doingOf, isHubWorker, shownStates, turnAt, type ShownState } from './now';
import { getDayAlive } from './picture-alive';
import { projectsOf } from './project-alias';
import { inScope, type ProjectScope } from './project-scope';
import { localDayStart, median, round, sumBySession, sumDay, USAGE_TODAY_MIN_DAYS, usageReader, USUAL_DAYS, withGoneSessions } from './request/token-usage';
import { LIVE_STALE_THRESHOLD_MS } from './session';
import { listSessionStates, type SessionStateRow } from './session-state';
import { hourOf, HOUR_MS } from './usage/api-calls';
import type { UsageRow } from './usage/usage-rows';

const HOURS = 24;
const DAYS = { week: 7, month: 30 } as const;
/** 층이 되는 대화의 수. */
const LAYERS = 5;

type Unnamed<T> = Omit<T, 'names'>;

/** 지난 24시간 — 지금이 든 시각까지 스물네 칸. */
export function getDayHours(db: Database, now: number, project: ProjectScope | null = null): Unnamed<DayHours> {
  const from = hourOf(now) - (HOURS - 1) * HOUR_MS;
  const midnight = localDayStart(now);
  const read = usageReader(db, Math.min(from, midnight), now, withGoneSessions(db, project, from));
  const calls = read(from, now);
  const talks = biggestTalks(calls);
  const hours = [...Map.groupBy(calls, (c) => hourOf(c.timestamp))].sort(([a], [b]) => a - b)
    .map(([hour_ts, cs]): DayHour => ({ ...layersOf(cs, talks), hour_ts } as DayHour))
    .filter((h) => talks.some((t) => h[t]! > 0) || h.rest > 0);
  const top = Math.max(0, ...hours.map((h) => talks.reduce((n, t) => n + (h[t] ?? 0), h.rest)));
  const used = { from: midnight, asks: countMyAsks(db, midnight, now, project), tokens: tokensOf(read(midnight, now)) };
  const marks = marksOf(db, from, now, project);
  const running = marks.flatMap((m) => (m.kind === 'running' ? [m.talkId] : []));
  const alive = getDayAlive(db, { from, now, project, running });
  return { range: 'day', used, from, to: now, ...labelsOf(db, talks, marks), hours, scale: scaleOf(top), typical: null, marks, alive };
}

/** 오늘까지 이레나 서른 날. */
export function getDayDays(db: Database, now: number, range: 'week' | 'month', project: ProjectScope | null = null): Unnamed<DayDays> {
  const startOf = (daysAgo: number): number => {
    const d = new Date(localDayStart(now));
    return d.setDate(d.getDate() - daysAgo);
  };
  const oldest = startOf(Math.max(DAYS[range] - 1, USUAL_DAYS));
  const read = usageReader(db, oldest, now, withGoneSessions(db, project, oldest));
  const callsOf = (daysAgo: number): UsageRow[] => read(startOf(daysAgo), daysAgo === 0 ? now : startOf(daysAgo - 1) - 1);

  const shown = Array.from({ length: DAYS[range] }, (_, i) => DAYS[range] - 1 - i).map((ago) => ({ start: startOf(ago), calls: callsOf(ago) }));
  const talks = biggestTalks(shown.flatMap((d) => d.calls));
  const days = shown.map(({ start, calls }): DayDay => {
    const { weight, sessions } = sumDay(start, calls);
    return { ...layersOf(calls, talks), day_start: start, weight: round(weight, 2), sessions } as DayDay;
  });
  // 평소 하루는 getTypicalDay 와 같다 — 오늘을 뺀 지난 날 가운데 쓴 날의 가운뎃값.
  const past = Array.from({ length: USUAL_DAYS }, (_, i) => sumDay(0, callsOf(i + 1)).weight).filter((w) => w > 0);
  const from = startOf(DAYS[range] - 1);
  const used = { from, asks: countMyAsks(db, from, now, project), tokens: tokensOf(shown.flatMap((d) => d.calls)) };
  const marks = marksOf(db, from, now, project);
  return {
    range, used, ...labelsOf(db, talks, marks), days, scale: scaleOf(Math.max(0, ...days.map((d) => d.weight))),
    typical: past.length >= USAGE_TODAY_MIN_DAYS ? round(median(past), 1) : null, marks,
  };
}

export function tokensOf(calls: UsageRow[]): DayUsed['tokens'] {
  const sum = (of: (c: UsageRow) => number): number => calls.reduce((n, c) => n + of(c), 0);
  return { input: sum((c) => c.input), cache_write: sum((c) => c.cacheCreation), cache_read: sum((c) => c.cacheRead), output: sum((c) => c.output) };
}

function biggestTalks(calls: UsageRow[]): string[] {
  return [...sumBySession(calls)].filter(([, s]) => s.weight > 0)
    .sort((a, b) => b[1].weight - a[1].weight || (a[0] < b[0] ? -1 : 1)).slice(0, LAYERS).map(([id]) => id);
}

/** 많이 쓴 대화에 그림에 표시가 선 대화를 더한 것. 표시에 올린 글에도 대화의 이름이 적힌다. */
export const namedTalks = (talks: string[], marks: PictureMark[]): string[] => [...new Set([...talks, ...marks.flatMap((m) => (m.kind === 'clear' ? [] : [m.talkId]))])];

/** 대화와 그 프로젝트, 이름을 가렸을 때 보일 번호, 시작한 때. 번호와 때는 표시가 선 대화의 것도 준다. */
export function labelsOf(db: Database, talks: string[], marks: PictureMark[] = []): Pick<DayHours, 'talks' | 'projects' | 'alias_no' | 'project_alias_no' | 'started'> {
  const projects = projectsOf(db, talks);
  const numbers = projectAliasNumbers(db);
  const session = db.query<{ alias_no: number | null; started_at: number }, [string]>('SELECT alias_no, started_at FROM sessions WHERE id = ?');
  const named = namedTalks(talks, marks).map((id) => ({ id, row: session.get(id) }));
  return {
    talks, projects,
    alias_no: Object.fromEntries(named.map(({ id, row }) => [id, row?.alias_no ?? null])),
    started: Object.fromEntries(named.map(({ id, row }) => [id, row?.started_at ?? null])),
    project_alias_no: Object.fromEntries(talks.map((id) => [id, numbers.get(projects[id] ?? '') ?? null])),
  };
}

function layersOf(calls: UsageRow[], talks: string[]): Record<string, number> {
  const sums = sumBySession(calls);
  const out: Record<string, number> = {};
  let layered = 0;
  for (const id of talks) {
    const weight = sums.get(id)?.weight ?? 0;
    if (weight <= 0) continue;
    out[id] = round(weight, 2);
    layered += weight;
  }
  return { ...out, rest: round(sumDay(0, calls).weight - layered, 2) };
}

const ROUND_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8];

/** 꼭대기와 그 아래 눈금 둘 — 3분의 1과 3분의 2에서 가까운, 읽기 쉬운 수. */
export function scaleOf(max: number): PictureScale | null {
  if (max <= 0) return null;
  const tick = (at: number): number => {
    const unit = 10 ** Math.floor(Math.log10(at));
    return ROUND_STEPS.findLast((s) => s * unit <= at * (1 + 1e-9))! * unit;
  };
  return { max: round(max, 2), ticks: [tick(max / 3), tick((max * 2) / 3)] };
}

/** 지금 나를 기다리는 것과 도는 것, 그 기간에 거듭 막힌 것과 재발 없음이 된 것. 앞선 것부터. */
function marksOf(db: Database, from: number, now: number, project: ProjectScope | null): PictureMark[] {
  const live = listSessionStates(db, { now, activeSince: now - LIVE_STALE_THRESHOLD_MS }).filter((s) => !isHubWorker(s) && inScope(project, s.id));
  return [...stuckMarks(db, { fromTs: from, toTs: now }).filter((m) => inScope(project, m.talkId)), ...clearMarks(db, from, now, project), ...liveMarks(db, live, shownStates(db, now, live), now)].sort((a, b) => a.at - b.at);
}

/** 대화 하나의 표시와, 아직 일하거나 나를 기다리는가. 맡긴 대화가 기다리는 것은 나를 기다리는 것이 아니라 표시를 세우지 않는다. */
export function talkNow(db: Database, talkId: string, now: number): { live: boolean; marks: TalkMark[] } {
  const states = listSessionStates(db, { now, activeSince: now - LIVE_STALE_THRESHOLD_MS, sessionIds: [talkId] });
  const shown = shownStates(db, now, states);
  const marked = states.filter((s) => !(isHubWorker(s) && s.state === 'waiting'));
  return {
    live: shown.get(talkId)?.live ?? false,
    marks: [...stuckMarks(db, { sessionId: talkId, toTs: now }), ...liveMarks(db, marked, shown, now)].sort((a, b) => a.at - b.at),
  };
}

function liveMarks(db: Database, live: SessionStateRow[], shown: Map<string, ShownState>, now: number): TalkMark[] {
  return live.flatMap((s): TalkMark[] => {
    const { state, live: going, asks: [ask] } = shown.get(s.id)!;
    if (state === 'waiting') return ask ? [{ kind: 'waiting', at: ask.at, talkId: s.id, text: ask.text, turnId: ask.turnId }] : [];
    // 계속 실패해도 일하고 있으면 도는 것이다. 막힌 표시는 그 자리에 따로 선다.
    return going ? [{ kind: 'running', at: s.startedAt, talkId: s.id, text: doingOf(db, s.id, now) }] : [];
  });
}

function stuckMarks(db: Database, range: Pick<FrictionFilter, 'fromTs' | 'toTs' | 'sessionId'>): TalkMark[] {
  return getFrictionSummary(db, { ...range, limit: FRICTION_MAX_LIMIT, repeatMin: STUCK_STREAK, causes: true, failuresOnly: true }).repeated_failures
    .map((r): TalkMark => ({ kind: 'stuck', at: r.last_at, talkId: r.session_id, text: r.cause?.line ?? (r.hint?.from === 'error' ? r.hint.text : null), turnId: turnAt(db, r.session_id, r.first_at) }));
}
