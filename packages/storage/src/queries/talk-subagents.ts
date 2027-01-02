/**
 * 대화가 서브에이전트에게 맡긴 일 — 얼마나 썼고, 얼마나 걸렸고, 어느 요청이 맡겼나. 응답의 모양은 @spyglass/types talk-asks.ts TalkSubagents.
 *
 * 쓴 양은 대화 전체(picture-talk.ts)와 같은 호출을 같은 무게로 더한다. 그래서 몫이 대화를 넘지 않는다.
 * 맡긴 호출은 그 답에 적힌 실행 번호(agentId)로 잇는다. 답을 아직 모르면 수집이 적은 부모를 쓰되, 다른 실행의 것으로 밝혀졌거나 둘이 함께 가리키는 호출이면 잇지 않는다.
 * 모델을 정하는 규칙은 stats/subagent-usage.ts 에만 있다.
 * 호출자: server routes/talk-asks.ts, routes/session-summary.ts
 */
import type { Database } from 'bun:sqlite';
import type { TalkSubagentRun, TalkSubagents } from '@spyglass/types';
import { usageWeight } from '../domain/usage-weight';
import { parse, readable } from './now';
import { round } from './request/token-usage';
import { turnStarts } from './request/turn';
import { getSessionSubagentRuns, type SessionSubagentRun } from './stats/subagent-usage';
import { nameOfCall } from './talk-turn';
import { lastAtOrBefore } from './usage/asks';
import { talkCalls } from './usage/talk-calls';

interface Handed { id: string; at: number; by: string | null; name: string; /** 이 호출로 시작한 실행. 답이 아직 없으면 null. */ run: string | null }
interface Mark { type: string; run: string; at: number }

export function getTalkSubagents(db: Database, talkId: string): TalkSubagents {
  let of = 0;
  const used = new Map<string, number>();
  for (const c of talkCalls(db, talkId)) {
    const w = usageWeight({ input: c.i, output: c.o, cacheCreation: c.cc, cacheRead: c.cr });
    of += w;
    if (c.agent_id !== '') used.set(c.agent_id, (used.get(c.agent_id) ?? 0) + w);
  }
  const known = new Map(getSessionSubagentRuns(db, talkId).map((r) => [r.agent_id, r]));
  const ids = new Set([...known.keys(), ...used.keys()]);
  if (ids.size === 0) return { used: 0, of: round(of, 2), runs: [] };

  const callOf = handedBy(db, talkId, known);
  const turnOf = turnFinder(db, talkId, callOf);
  const marks = marksOf(db, talkId);
  const runs = [...ids].map((id): TalkSubagentRun => {
    const run = known.get(id);
    return {
      id, name: callOf.get(id)?.name ?? null, type: run && run.agent_type !== 'unknown' ? run.agent_type : null, turnId: turnOf(id), weight: round(used.get(id) ?? 0, 2),
      ms: run ? tookOf(run, marks.get(id) ?? []) : null, model: run && run.model !== 'unknown' ? run.model : null, guessed: run?.model_source !== 'proxy',
    };
  });
  return { used: round([...used.values()].reduce((a, b) => a + b, 0), 2), of: round(of, 2), runs: runs.sort((a, b) => b.weight - a.weight) };
}

/** 맡긴 일이 하나라도 있나. 쓴 양은 조금 늦게 적히므로 도구 기록도 본다. */
export const hasSubagents = (db: Database, talkId: string): boolean =>
  (db.query(`SELECT EXISTS(SELECT 1 FROM api_calls WHERE session_id = ?1 AND agent_id <> '')
    OR EXISTS(SELECT 1 FROM requests WHERE session_id = ?1 AND type = 'tool_call' AND agent_id IS NOT NULL) AS found`).get(talkId) as { found: number }).found === 1;

/** 실행마다 그것을 시작한 호출. */
function handedBy(db: Database, talkId: string, known: ReadonlyMap<string, SessionSubagentRun>): Map<string, Handed> {
  const rows = db.query(`SELECT r.tool_use_id AS id, r.timestamp AS at, r.agent_id AS by, r.tool_detail AS detail, p.payload, p.payload_algo
    FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id
    WHERE r.session_id = ? AND r.type = 'tool_call' AND r.tool_name = 'Agent' AND r.tool_use_id IS NOT NULL`).all(talkId) as Array<{ id: string; at: number; by: string | null; detail: string | null; payload: string | null; payload_algo: string | null }>;
  const calls = new Map(rows.map(({ id, at, by, detail, payload, payload_algo: algo }): [string, Handed] => {
    const { tool_response: answer } = parse(readable(payload, algo) ?? '') as { tool_response?: { agentId?: unknown } | null };
    return [id, { id, at, by, name: nameOfCall('Agent', { payload, payload_algo: algo }, detail), run: typeof answer?.agentId === 'string' ? answer.agentId : null }];
  }));
  const found = new Map<string, Handed>();
  for (const call of calls.values()) if (call.run !== null) found.set(call.run, call);
  // 호출 하나는 실행 하나만 시작한다. 둘이 같은 호출을 가리키면 적어도 하나는 틀렸다.
  const guessed = new Map<string, string[]>();
  for (const [id, { agent_tool_use_id: parent }] of known) {
    if (parent !== null && calls.get(parent)?.run === null && !found.has(id)) guessed.set(parent, [...(guessed.get(parent) ?? []), id]);
  }
  for (const [parent, [id, ...others]] of guessed) if (others.length === 0) found.set(id!, calls.get(parent)!);
  return found;
}

/** 어느 차례인지는 단계(talk-turn.ts)와 같이 호출의 시각으로 정한다. 서브에이전트가 또 맡긴 일이면 처음 맡긴 호출까지 거슬러 오른다. */
function turnFinder(db: Database, talkId: string, callOf: ReadonlyMap<string, Handed>): (run: string) => string | null {
  const turns = turnStarts(db, talkId).map((t) => ({ timestamp: t.at, id: t.turn_id }));
  return (run) => {
    const seen = new Set<string>();
    for (let at = run; !seen.has(at);) {
      seen.add(at);
      const call = callOf.get(at);
      if (!call) return null;
      if (call.by === null) return (lastAtOrBefore(turns, call.at) ?? turns[0])?.id ?? null;
      at = call.by;
    }
    return null;
  };
}

function marksOf(db: Database, talkId: string): Map<string, Mark[]> {
  const rows = db.query(`SELECT event_type AS type, agent_id AS run, timestamp AS at FROM claude_events
    WHERE session_id = ? AND event_type IN ('SubagentStart', 'SubagentStop') AND agent_id IS NOT NULL ORDER BY timestamp, id`).all(talkId) as Mark[];
  const marks = new Map<string, Mark[]>();
  for (const m of rows) marks.set(m.run, [...(marks.get(m.run) ?? []), m]);
  return marks;
}

/** 이어서 시킨 실행은 쉰 동안을 빼고 더한다. 시작이 기록에 없으면 첫 일부터 마지막 일까지다. */
function tookOf({ first_at: first, last_at: last }: SessionSubagentRun, marks: readonly Mark[]): number | null {
  if (!marks.some((m) => m.type === 'SubagentStart')) return last - first || null;
  let ms = 0;
  let open: number | null = null;
  for (const { type, at } of marks) {
    if (type === 'SubagentStart') open ??= at;
    else if (open !== null) { ms += at - open; open = null; }
  }
  return ms + (open === null ? 0 : Math.max(0, last - open)) || null;
}
