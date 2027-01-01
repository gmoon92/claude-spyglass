/**
 * 도구 하나를 쓴 요청과 실패한 요청을 새것부터 준다.
 *
 * 도구의 이름은 도구 통계의 행 이름이다(aggregate-tool.ts). 실패는 그 통계와 같은 목록에서 세고(getToolFailures),
 * 실패 기록에는 어느 요청인지가 없어 그 대화에서 바로 앞에 온 요청을 찾는다.
 * 호출: server routes/sessions.ts GET /api/tool-stats/turns
 */
import type { Database } from 'bun:sqlite';
import { iterateRows } from '../../runtime/iterate-rows';
import { toolCallSource } from './tool-calls';
import { getToolFailures, toolLabel } from './tool-failure';

export interface ToolTurnRef { session_id: string; turn_id: string | null; at: number }

/** 한 요청에서 여러 번 쓴 도구가 많아도 여기까지만 훑는다. */
const MAX_CALLS = 5_000;

/** 요청마다 하나씩, limit 개까지. */
function byTurn(rows: Iterable<ToolTurnRef>, limit: number): ToolTurnRef[] {
  const turns = new Map<string, ToolTurnRef>();
  for (const r of rows) {
    const key = `${r.session_id}\u0000${r.turn_id ?? r.at}`;
    if (!turns.has(key)) turns.set(key, r);
    if (turns.size >= limit) break;
  }
  return [...turns.values()];
}

export function listToolTurns(db: Database, { tool, failed, fromTs, limit }: { tool: string; failed: boolean; fromTs: number; limit: number }): ToolTurnRef[] {
  if (failed) {
    const turnAt = db.query(`SELECT turn_id FROM requests WHERE session_id = ? AND timestamp <= ? AND turn_id IS NOT NULL ORDER BY timestamp DESC LIMIT 1`);
    const failures = getToolFailures(db, { fromTs }).filter((f) => toolLabel(f.tool_name, f.tool_detail) === tool);
    return byTurn((function* () {
      for (const f of failures) yield { session_id: f.session_id, turn_id: (turnAt.get(f.session_id, f.at) as { turn_id: string } | null)?.turn_id ?? null, at: f.at };
    })(), limit);
  }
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
