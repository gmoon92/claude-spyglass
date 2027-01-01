/**
 * 대화가 쓴 도구 — 무엇을 많이 했고 무엇이 오래 걸렸나. 응답의 모양은 @spyglass/types talk-asks.ts TalkTools.
 *
 * 차례의 단계(talk-turn.ts)와 같은 것을 센다: 막힌 것은 들고, 하위 에이전트가 한 일과 사람이 멈춘 것은 뺀다.
 * 호출자: server routes/talk-asks.ts
 */
import type { Database } from 'bun:sqlite';
import type { TalkTool, TalkTools } from '@spyglass/types';
import { getEventsByTypesInRange } from './event';
import { parse } from './now';
import { kindOf, nameOfCall } from './talk-turn';

/** 막힌 것은 한 대화에 보통 몇십이다. */
const FAILURES_MAX = 1_000;
/** 스킬과 맡긴 일은 부른 순간까지만 적히고, 물음은 내가 답할 때까지다. 도구가 걸린 시간이 아니다. */
const UNTIMED = new Set<TalkTool['kind']>(['skill', 'agent', 'question']);

interface Done { tool: string; calls: number; ms: number; id: string; turn: string | null; slow: number | null }
interface Failure { tool_name?: string; is_interrupt?: boolean; duration_ms?: number }

export function getTalkTools(db: Database, talkId: string): TalkTools {
  // MAX 하나와 함께 고른 다른 열은 그 가장 큰 줄의 것이다(sqlite).
  const done = db.query(`SELECT tool_name AS tool, COUNT(*) AS calls, COALESCE(SUM(duration_ms), 0) AS ms, id, turn_id AS turn, MAX(duration_ms) AS slow FROM requests
    WHERE session_id = ? AND type = 'tool_call' AND agent_id IS NULL AND tool_name IS NOT NULL AND (event_type IS NULL OR event_type = 'tool') GROUP BY tool_name`).all(talkId) as Done[];
  const failed = getEventsByTypesInRange(db, { eventTypes: ['PostToolUseFailure'], sessionId: talkId, rareInSession: true, limit: FAILURES_MAX })
    .filter((e) => !e.agent_id).map((e) => parse(e.payload) as Failure).filter((e) => !e.is_interrupt && e.tool_name);

  const tools = new Map<string, TalkTool>();
  const add = (tool: string, calls: number, ms: number, failures: number): void => {
    const kind = kindOf(tool);
    const name = kind === 'use' ? nameOfCall(tool, {}, null) : null;
    const key = `${kind} ${name ?? ''}`;
    const was = tools.get(key) ?? { kind, name, calls: 0, failed: 0, ms: UNTIMED.has(kind) ? null : 0 };
    tools.set(key, { ...was, calls: was.calls + calls, failed: was.failed + failures, ms: was.ms === null ? null : was.ms + ms });
  };
  for (const d of done) add(d.tool, d.calls, d.ms, 0);
  for (const f of failed) add(f.tool_name!, 1, f.duration_ms ?? 0, 1);

  const slow = done.filter((d) => d.slow && d.turn && !UNTIMED.has(kindOf(d.tool))).sort((a, b) => b.slow! - a.slow!)[0];
  return {
    tools: [...tools.values()].sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0) || b.calls - a.calls),
    slowest: slow ? { turnId: slow.turn!, kind: kindOf(slow.tool), name: callName(db, slow), ms: slow.slow! } : null,
  };
}

function callName(db: Database, { id, tool }: Done): string {
  const row = db.query(`SELECT r.tool_detail AS detail, p.payload, p.payload_algo FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id WHERE r.id = ?`)
    .get(id) as { detail: string | null; payload: string | null; payload_algo: string | null };
  return nameOfCall(tool, row, row.detail);
}
