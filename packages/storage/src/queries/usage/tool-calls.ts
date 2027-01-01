/**
 * 요청 기록 — 기간 안의 도구 호출과 그 끝. 응답의 모양은 @spyglass/types tool-calls.ts.
 *
 * 실패한 호출은 끝난 행이 없고 실패 이벤트로만 남는다(request/tool-failure.ts 와 같은 규칙. 사용자가 끊은 것은 실패가 아니다).
 * 끝도 실패도 없는 호출은 그 대화가 지금 도는 중이거나 허락을 기다릴 때만 준다. 나머지는 어떻게 끝났는지 기록에 없다.
 * 호출자: server routes/usage-today.ts (GET /api/usage/tool-calls)
 */
import type { Database } from 'bun:sqlite';
import type { ToolCall, ToolCallsResponse } from '@spyglass/types';
import { getEventsByTypesInRange } from '../event';
import { parse } from '../now';
import { TOOL_FAILURE_SCAN_LIMIT } from '../request/tool-failure';
import { listSessionStates } from '../session-state';

interface FailurePayload { tool_use_id?: string; is_interrupt?: boolean }
interface CallRow { id: string; sessionId: string; turnId: string | null; at: number; tool: string; detail: string | null; useId: string | null; open: number }

export function getToolCalls(db: Database, { fromTs, toTs, limit, failedOnly }: { fromTs: number; toTs: number; limit: number; failedOnly: boolean }): ToolCallsResponse {
  const failures = getEventsByTypesInRange(db, { eventTypes: ['PostToolUseFailure'], fromTs, toTs, limit: TOOL_FAILURE_SCAN_LIMIT })
    .map((e) => parse(e.payload) as FailurePayload)
    .filter((p) => p.is_interrupt !== true && typeof p.tool_use_id === 'string')
    .map((p) => p.tool_use_id!);
  const failed = new Set(failures);
  const read = (where: string, ...params: Array<string | number>): CallRow[] => db.query(`
    SELECT id, session_id AS sessionId, turn_id AS turnId, timestamp AS at, tool_name AS tool, tool_detail AS detail,
           tool_use_id AS useId, event_type = 'pre_tool' AS open
      FROM requests WHERE type = 'tool_call' AND tool_name IS NOT NULL AND timestamp >= ? AND timestamp <= ? ${where}
     ORDER BY timestamp DESC, id DESC LIMIT ?
  `).all(fromTs, toTs, ...params) as CallRow[];
  const failedRows = (n: number): CallRow[] => read('AND tool_use_id IN (SELECT value FROM json_each(?))', JSON.stringify(failures), n);

  // 끝을 모르는 호출을 걸러도 모자라지 않게 넉넉히 읽는다.
  const rows = failedOnly ? failedRows(limit) : read('', limit * 2);
  const openIn = [...new Set(rows.filter((r) => r.open && !failed.has(r.useId ?? '')).map((r) => r.sessionId))];
  const states = new Map(openIn.length === 0 ? [] : listSessionStates(db, { now: toTs, activeSince: fromTs, sessionIds: openIn }).map((s) => [s.id, s.state]));
  const stateOf = (r: CallRow): ToolCall['state'] | null => {
    if (failed.has(r.useId ?? '')) return 'failed';
    if (!r.open) return 'done';
    const state = states.get(r.sessionId);
    return state === 'waiting' ? 'asking' : state === 'running' ? 'running' : null;
  };
  const shape = (r: CallRow): ToolCall[] => {
    const state = stateOf(r);
    return state ? [{ id: r.id, sessionId: r.sessionId, turnId: r.turnId, at: r.at, tool: r.tool, detail: r.detail, state }] : [];
  };
  const { n } = db.query("SELECT COUNT(*) AS n FROM requests WHERE type = 'tool_call' AND tool_name IS NOT NULL AND timestamp >= ? AND timestamp <= ?").get(fromTs, toTs) as { n: number };
  return { total: n, failed: failed.size, lastFailed: failedRows(1).flatMap(shape)[0] ?? null, rows: rows.flatMap(shape).slice(0, limit) };
}
