/**
 * 반복되던 문제가 「최근 14일 재발 없음」이 된 날. 하루 그림의 표시가 된다.
 *
 * 그날까지의 30일로 가린다. 오늘의 30일로 가리면 날이 가면서 서 있던 표시가 사라진다. 뒤에 다시 나와도 그날의 것은 남는다.
 * 해결됐다는 뜻이 아니다. 규칙 문구를 넣었는지는 보지 않는다.
 * 호출자: queries/picture-day.ts
 */
import type { Database } from 'bun:sqlite';
import type { ClearMark } from '@spyglass/types';
import { dayBounds, localDay } from '../find';
import { inScope, type ProjectScope } from '../project-scope';
import { awayIds, CELLS, dayNumber, isRepeated, kindsOf, openName, QUIET_DAYS, readUnits } from './read';

/** 그 14일 가운데 Claude 를 이만큼은 썼어야 한다. 쉬어서 안 나온 것일 수 있다. */
const USED_DAYS = 7;
const HOUR_MS = 3_600_000;

/** from 부터 now 까지의 것, 앞선 것부터. */
export function clearMarks(db: Database, from: number, now: number, project: ProjectScope | null = null): ClearMark[] {
  const starts = new Map<number, number>(); // 날의 번호 → 그날 0시
  for (let ago = 0; ; ago--) {
    const [start] = dayBounds(now, ago);
    if (start < from) break;
    starts.set(dayNumber(localDay(start)), start);
  }
  if (starts.size === 0) return [];
  const today = Math.max(...starts.keys());
  const usedDays = usedDaysFrom(db, dayBounds(now, 1 - starts.size - QUIET_DAYS)[0], now);
  const away = awayIds(db);

  return readUnits(db).filter((u) => !away.has(u.id)).flatMap((unit): ClearMark[] => {
    const problem = unit.kind === 'wall' ? 'stuck' : 'said';
    const days = [...new Set(unit.counts.map((c) => dayNumber(c.day)))];
    return days.flatMap((last, i): ClearMark[] => {
      const clear = last + QUIET_DAYS;
      const at = starts.get(clear);
      if (at === undefined || (days[i + 1] ?? today + 1) <= clear) return [];
      const seen = unit.counts.filter((c) => dayNumber(c.day) <= last && dayNumber(c.day) > clear - CELLS);
      const talks = new Set(seen.map((c) => c.sessionId));
      const count = { times: seen.reduce((n, c) => n + c.n, 0), days: new Set(seen.map((c) => c.day)).size, talks: talks.size };
      if (!isRepeated(problem, count)) return [];
      if (usedDays.filter((d) => d > last && d <= clear).length < USED_DAYS) return [];
      if (![...talks].some((id) => inScope(project, id))) return [];
      const named = kindsOf(unit, seen[0]!.day)[0]!.group;
      return [{ kind: 'clear', at, problem, id: unit.id, name: openName(db, named), tool: named.tool, explain: unit.explain }];
    });
  }).sort((a, b) => a.at - b.at);
}

/** Claude 를 쓴 날의 번호. 원본보다 오래 남는 시간 합계에서 읽는다. */
function usedDaysFrom(db: Database, from: number, now: number): number[] {
  const hours = db.query('SELECT DISTINCT hour FROM usage_by_session_hour WHERE hour > ? AND hour <= ?').all(from - HOUR_MS, now) as Array<{ hour: number }>;
  return [...new Set(hours.map((h) => dayNumber(localDay(Math.max(h.hour, from)))))];
}
