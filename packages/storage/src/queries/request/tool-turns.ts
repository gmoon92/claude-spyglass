/**
 * 도구 하나를 쓴 요청과 실패한 요청을 새것부터 준다.
 *
 * 도구의 이름은 도구 통계의 행 이름이다(aggregate-tool.ts). 실패는 그 통계와 같은 목록에서 세고(getToolFailures),
 * 실패 기록에는 어느 요청인지가 없어 그 대화에서 바로 앞에 온 요청을 찾는다.
 * 호출: server routes/sessions.ts GET /api/tool-stats/turns · /api/tool-stats/errors
 */
import type { Database } from 'bun:sqlite';
import { iterateRows } from '../../runtime/iterate-rows';
import { toolCallSource } from './tool-calls';
import { getToolFailures, toolLabel, type ToolFailure } from './tool-failure';

/** times: 그 요청에서 실패한 횟수. 쓴 요청의 목록에는 없다. */
export interface ToolTurnRef { session_id: string; turn_id: string | null; at: number; times?: number }

/** 한 요청에서 여러 번 쓴 도구가 많아도 여기까지만 훑는다. */
const MAX_CALLS = 5_000;

const turnKey = (r: ToolTurnRef): string => `${r.session_id}\u0000${r.turn_id ?? r.at}`;

/** 요청마다 하나씩, limit 개까지. */
function byTurn(rows: Iterable<ToolTurnRef>, limit: number): ToolTurnRef[] {
  const turns = new Map<string, ToolTurnRef>();
  for (const r of rows) {
    if (!turns.has(turnKey(r))) turns.set(turnKey(r), r);
    if (turns.size >= limit) break;
  }
  return [...turns.values()];
}

/** 이 이름의 도구가 실패한 횟수와 그 요청들. 잘리지 않았으면 요청마다의 times 를 더한 것이 count 다. */
export function listFailedTurns(db: Database, { fits, fromTs, limit }: { fits: (f: ToolFailure) => boolean; fromTs: number; limit: number }): { count: number; turns: ToolTurnRef[] } {
  const turnAt = db.query(`SELECT turn_id FROM requests WHERE session_id = ? AND timestamp <= ? AND turn_id IS NOT NULL ORDER BY timestamp DESC LIMIT 1`);
  const failures = getToolFailures(db, { fromTs }).filter(fits);
  const turns = new Map<string, ToolTurnRef & { times: number }>();
  const talks = new Set<string>();
  for (const { session_id, at } of failures) {
    // 목록이 찬 뒤에는 든 요청의 횟수만 는다. 다른 대화의 실패는 요청을 찾을 까닭이 없다.
    if (turns.size >= limit && !talks.has(session_id)) continue;
    const one = { session_id, turn_id: (turnAt.get(session_id, at) as { turn_id: string } | null)?.turn_id ?? null, at, times: 1 };
    const seen = turns.get(turnKey(one));
    if (seen) seen.times++;
    else if (turns.size < limit) { turns.set(turnKey(one), one); talks.add(session_id); }
  }
  return { count: failures.length, turns: [...turns.values()] };
}

export function listToolTurns(db: Database, { tool, failed, fromTs, limit }: { tool: string; failed: boolean; fromTs: number; limit: number }): ToolTurnRef[] {
  if (failed) return listFailedTurns(db, { fits: (f) => toolLabel(f.tool_name, f.tool_detail) === tool, fromTs, limit }).turns;
  const [, name = tool, detail = ''] = /^(Agent|Skill)\((.+)\)$/s.exec(tool) ?? [];
  const source = toolCallSource(db, fromTs);
  // 좁은 표에서 고른 뒤 요청의 번호만 본디 표에서 읽는다.
  const rows = iterateRows<ToolTurnRef>(db, `
    SELECT c.session_id, r.turn_id, c.timestamp AS at
    FROM (SELECT id, session_id, timestamp FROM ${source.table}
          WHERE ${source.where} AND timestamp >= ? AND tool_name = ? AND (? = '' OR tool_detail = ?)
          ORDER BY timestamp DESC LIMIT ${MAX_CALLS}) c
    JOIN requests r ON r.id = c.id
    ORDER BY c.timestamp DESC`, fromTs, name, detail, detail);
  return byTurn(rows, limit);
}
