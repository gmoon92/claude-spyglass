/**
 * 요청 기록 — 기간 안의 도구 호출과 그 끝. 응답의 모양은 @spyglass/types tool-calls.ts.
 *
 * 실패한 호출은 끝난 행이 없고 실패 이벤트로만 남는다(request/tool-failure.ts 와 같은 규칙. 사용자가 끊은 것은 실패가 아니다).
 * 끝도 실패도 없는 호출은 허락을 기다리거나, 대화가 살아 있고 그 에이전트가 아직 다른 일로 넘어가지 않았을 때만 준다.
 * 나머지(거절, 끊음)는 어떻게 끝났는지 기록에 없다.
 * 호출자: server routes/usage-today.ts (GET /api/usage/tool-calls)
 */
import type { Database } from 'bun:sqlite';
import type { ToolCall, ToolCallsResponse } from '@spyglass/types';
import { getEventsByTypesInRange, parsePayload } from '../event';
import { TOOL_FAILURE_SCAN_LIMIT } from '../request/tool-failure';
import { listSessionStates, movedOnReader } from '../session-state';

interface FailurePayload { tool_use_id?: string; is_interrupt?: boolean }
interface CallRow { id: string; sessionId: string; turnId: string | null; at: number; tool: string; detail: string | null; useId: string | null; agent: string; open: number }

export function getToolCalls(db: Database, { fromTs, toTs, limit, failedOnly }: { fromTs: number; toTs: number; limit: number; failedOnly: boolean }): ToolCallsResponse {
  const ended = getEventsByTypesInRange(db, { eventTypes: ['PostToolUseFailure'], fromTs, toTs, limit: TOOL_FAILURE_SCAN_LIMIT })
    .map((e) => parsePayload(e.payload) as FailurePayload)
    .filter((p) => typeof p.tool_use_id === 'string');
  const failures = ended.filter((p) => p.is_interrupt !== true).map((p) => p.tool_use_id!);
  const stopped = new Set(ended.filter((p) => p.is_interrupt === true).map((p) => p.tool_use_id!));
  const failed = new Set(failures);
  const read = (where: string, ...params: Array<string | number>): CallRow[] => db.query(`
    SELECT id, session_id AS sessionId, turn_id AS turnId, timestamp AS at, tool_name AS tool, tool_detail AS detail,
           tool_use_id AS useId, COALESCE(agent_id, '') AS agent, event_type = 'pre_tool' AS open
      FROM requests WHERE type = 'tool_call' AND tool_name IS NOT NULL AND timestamp >= ? AND timestamp <= ? ${where}
     ORDER BY timestamp DESC, id DESC LIMIT ?
  `).all(fromTs, toTs, ...params) as CallRow[];
  const failedRows = (n: number): CallRow[] => read('AND tool_use_id IN (SELECT value FROM json_each(?))', JSON.stringify(failures), n);

  // 끝을 모르는 호출을 걸러도 모자라지 않게 넉넉히 읽는다.
  const rows = failedOnly ? failedRows(limit) : read('', limit * 2);
  const openIn = [...new Set(rows.filter((r) => r.open && !failed.has(r.useId ?? '')).map((r) => r.sessionId))];
  const states = new Map(openIn.length === 0 ? [] : listSessionStates(db, { now: toTs, activeSince: fromTs, sessionIds: openIn }).map((s) => [s.id, s]));
  const movedOn = movedOnReader(db);
  const stateOf = (r: CallRow): ToolCall['state'] | null => {
    if (failed.has(r.useId ?? '')) return 'failed';
    if (!r.open) return 'done';
    const session = states.get(r.sessionId);
    if (!session || (session.state !== 'waiting' && session.state !== 'running') || stopped.has(r.useId ?? '')) return null;
    if (session.asks.some((a) => a.callId === r.id)) return 'asking';
    return movedOn({ sessionId: r.sessionId, agent: r.agent, at: r.at, now: toTs }) ? null : 'running';
  };
  const shape = (r: CallRow): ToolCall[] => {
    const state = stateOf(r);
    return state ? [{ id: r.id, sessionId: r.sessionId, turnId: r.turnId, at: r.at, tool: r.tool, detail: r.detail, state }] : [];
  };
  const { n } = db.query("SELECT COUNT(*) AS n FROM requests WHERE type = 'tool_call' AND tool_name IS NOT NULL AND timestamp >= ? AND timestamp <= ?").get(fromTs, toTs) as { n: number };
  return { total: n, failed: failed.size, lastFailed: failedRows(1).flatMap(shape)[0] ?? null, rows: rows.flatMap(shape).slice(0, limit) };
}
