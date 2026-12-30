/**
 * 지난주 사용량 — 주간 요약의 쓴 양·그 전주·하루 7개·많이 쓴 프로젝트(GET /api/usage/week).
 *
 * 하루 값은 홈 14일 막대(getUsageToday days)와 같은 함수로 읽고 같은 자리에서 반올림한다. 한 주의 합은 그 하루들의 합이라,
 * 화면의 막대를 더하면 큰 숫자가 된다.
 *
 * 호출 흐름: server routes/usage-today.ts → getUsageWeek → token-usage.ts usageReader·sumDay
 */
import type { Database } from 'bun:sqlite';
import { lastWeekOf } from '@spyglass/types';
import { projectAliasNumbers } from '../alias-numbers';
import { canonicalProjectNameExpr } from '../project-alias';
import { round, sumBySession, sumDay, usageReader, type UsageDay } from './token-usage';

const TOP_PROJECTS = 3;

export interface UsageWeekProject {
  project_name: string;
  /** 가리기 별칭 번호. */
  project_alias_no: number | null;
  weight: number;
}

export interface UsageWeek {
  /** 지난주 월요일 자정과 일요일의 마지막 ms. */
  from: number;
  to: number;
  prev_from: number;
  /** 비용 무게. 기록이 없으면 0. */
  weight: number;
  tokens: number;
  /** 앞서 보낸 내용을 캐시에서 다시 읽은 토큰. */
  cache_read_tokens: number;
  /** 그 전주를 첫날부터 기록하지 않았으면 null — 며칠만 기록한 주와 견주면 늘 「늘었다」가 된다. */
  prev_weight: number | null;
  days: UsageDay[];
  /** 무게 큰 순. 세션이나 프로젝트를 모르는 호출은 뺀다 — 합이 weight 보다 작을 수 있다. */
  projects: UsageWeekProject[];
}

/** 날짜로 옮긴다 — 일광 절약 시간이 바뀌는 날도 자정이 맞게. */
const addDays = (ts: number, days: number): number => new Date(ts).setDate(new Date(ts).getDate() + days);

export function getUsageWeek(db: Database, now: number = Date.now()): UsageWeek {
  const { from, to, prevFrom } = lastWeekOf(now);
  return db.transaction((): UsageWeek => {
    const read = usageReader(db, prevFrom, to);
    const daysFrom = (monday: number) => Array.from({ length: 7 }, (_, i) => {
      const start = addDays(monday, i);
      const calls = read(start, addDays(start, 1) - 1);
      const day = sumDay(start, calls);
      return { calls, day: { ...day, weight: round(day.weight, 1) } };
    });
    const week = daysFrom(from);
    const weightOf = (days: typeof week): number => round(days.reduce((n, d) => n + d.day.weight, 0), 1);
    const calls = week.flatMap((d) => d.calls);
    return {
      from, to, prev_from: prevFrom,
      weight: weightOf(week),
      tokens: week.reduce((n, d) => n + d.day.tokens, 0),
      cache_read_tokens: calls.reduce((n, c) => n + c.cacheRead, 0),
      prev_weight: recordedSince(db, prevFrom) ? weightOf(daysFrom(prevFrom)) : null,
      days: week.map((d) => d.day),
      projects: topProjects(db, sumBySession(calls)),
    };
  })();
}

/** 그날(로컬 자정)이 끝나기 전에 첫 기록이 있는가. */
function recordedSince(db: Database, dayStart: number): boolean {
  return db.query('SELECT 1 FROM usage_by_session_hour WHERE hour < ? LIMIT 1').get(addDays(dayStart, 1)) !== null;
}

function topProjects(db: Database, sessions: ReturnType<typeof sumBySession>): UsageWeekProject[] {
  // 세션 행이 정리로 지워졌으면 합계에 복사해 둔 이름을 쓴다.
  const copied = '(SELECT u.project_name FROM usage_by_session_hour u WHERE u.session_id = j.value AND u.project_name IS NOT NULL LIMIT 1)';
  const rows = db.query(`SELECT j.value AS id, ${canonicalProjectNameExpr(db, `COALESCE(s.project_name, ${copied})`)} AS name
    FROM json_each(?) j LEFT JOIN sessions s ON s.id = j.value`).all(JSON.stringify([...sessions.keys()])) as Array<{ id: string; name: string | null }>;
  const weights = new Map<string, number>();
  for (const { id, name } of rows) if (name) weights.set(name, (weights.get(name) ?? 0) + sessions.get(id)!.weight);
  const top = [...weights].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, TOP_PROJECTS);
  if (top.length === 0) return [];
  const numbers = projectAliasNumbers(db);
  return top.map(([name, w]) => ({ project_name: name, project_alias_no: numbers.get(name) ?? null, weight: round(w, 1) }));
}
