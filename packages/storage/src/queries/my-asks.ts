/**
 * 기간 안에 내가 한 부탁의 수. 맡긴 대화(워커)가 받은 것과 저절로 들어온 말은 세지 않는다 — 하루의 합계(day-totals.ts)의 asks_mine 과 같은 셈이다.
 *
 * 끝난 날은 하루의 합계에서 읽는다. 원본은 부탁마다 한 줄이라 30일이면 오래 걸리고, 보관 기간이 지나면 지워진다.
 * 아직 합계가 없는 날부터는 원본에서 센다.
 * 호출자: queries/picture-day.ts
 */
import type { Database } from 'bun:sqlite';
import { localDay } from './find';
import { hasIndex } from './first-screen-indexes';
import { projectNameIn } from './project-alias';
import { scopeSql, type ProjectScope } from './project-scope';
import { myTalksBetween } from './session-state';

/** @param from 어느 날의 0시. */
export function countMyAsks(db: Database, from: number, now: number, project: ProjectScope | null = null): number | null {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const { day: last } = db.query('SELECT MAX(day) AS day FROM day_totals WHERE day >= ? AND day < ?').get(localDay(from), localDay(now)) as { day: string | null };
  const name = project ? projectNameIn(db, 'project_name', project.project) : { sql: "project_name = ''", params: [] };
  const ended = last === null ? { asks: 0, unknown: 0 } : db.query(`
    SELECT COALESCE(SUM(asks_mine), 0) AS asks, COUNT(*) FILTER (WHERE asks_mine IS NULL AND weight > 0) AS unknown
      FROM day_totals WHERE day >= ? AND day <= ? AND ${name.sql}
  `).get(localDay(from), last, ...name.params) as { asks: number; unknown: number };
  if (ended.unknown > 0) return null;
  const scope = project ? scopeSql(project, 'r.session_id') : null;
  // 시각으로 바로 찾는 색인이 아직 없으면, 내 대화를 먼저 골라 그 대화의 부탁만 읽는다.
  const ready = hasIndex(db, 'idx_requests_human_prompts');
  const open = last === null ? from : Math.min(nextDay(last), today);
  const { n } = db.query(`
    SELECT COUNT(*) AS n FROM requests r ${ready ? 'INDEXED BY idx_requests_human_prompts' : 'INDEXED BY idx_requests_session_type_ts_asc'}
     WHERE r.type = 'prompt' AND r.prompt_origin = 'human' AND r.timestamp >= ? AND r.timestamp <= ?
       AND ${ready ? "NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = r.session_id AND s.hub_role = 'worker')" : 'r.session_id IN (SELECT value FROM json_each(?))'}
       ${scope ? `AND ${scope.sql}` : ''}
  `).get(open, now, ...(ready ? [] : [JSON.stringify(myTalksBetween(db, open, now))]), ...(scope?.params ?? [])) as { n: number };
  return ended.asks + n;
}

function nextDay(day: string): number {
  const d = new Date(`${day}T00:00:00`);
  return d.setDate(d.getDate() + 1);
}
