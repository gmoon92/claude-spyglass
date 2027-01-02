/**
 * 대화가 쓴 도구 — 무엇을 많이 했고, 무엇이 오래 걸렸고, 몇 번째 차례에서 썼나. 응답의 모양은 @spyglass/types talk-asks.ts TalkTools.
 *
 * 차례의 단계(talk-turn.ts)와 같은 것을 센다: 막힌 것은 들고, 하위 에이전트가 한 일과 사람이 멈춘 것은 뺀다.
 * 어느 차례의 것인지도 단계와 같이 시각으로 정한다. 앞선 차례가 없으면 첫 차례의 것이다.
 * 호출자: server routes/talk-asks.ts
 */
import type { Database } from 'bun:sqlite';
import type { TalkTool, TalkToolTurn, TalkToolTurns, TalkTools } from '@spyglass/types';
import { iterateRows } from '../runtime/iterate-rows';
import { getEventsByTypesInRange } from './event';
import { parse } from './now';
import { turnStarts } from './request/turn';
import { kindOf, nameOfCall, nameOfInput } from './talk-turn';
import { lastAtOrBefore } from './usage/asks';

/** 막힌 것은 한 대화에 보통 몇십이다. */
const FAILURES_MAX = 1_000;
/** 스킬과 맡긴 일은 부른 순간까지만 적히고, 물음은 내가 답할 때까지다. 도구가 걸린 시간이 아니다. */
const UNTIMED = new Set<TalkTool['kind']>(['skill', 'agent', 'question']);
/** 차례 하나에서 적는 이름의 수와, 그것을 찾으려고 읽는 일의 수. 명령의 이름은 본문을 풀어야 안다. */
const NAMES = 3;
const LOOKED = 12;

const DONE = `session_id = ? AND type = 'tool_call' AND agent_id IS NULL AND tool_name IS NOT NULL AND (event_type IS NULL OR event_type = 'tool')`;

interface Done { id: string; tool: string; at: number; ms: number | null; turn: string | null }
interface Failure { at: number; tool: string; input: Record<string, unknown>; ms: number }
interface Place { timestamp: number; turnId: string; place: number }

const placesOf = (db: Database, talkId: string): Place[] => turnStarts(db, talkId).map((t, i) => ({ timestamp: t.at, turnId: t.turn_id, place: i + 1 }));
const placeAt = (places: Place[], at: number): Place | undefined => lastAtOrBefore(places, at) ?? places[0];
const keyOf = (kind: TalkTool['kind'], name: string | null): string => (name === null ? kind : `${kind} ${name}`);
const nameOfTool = (tool: string): string | null => (kindOf(tool) === 'use' ? nameOfCall(tool, {}, null) : null);
/** 기록에 적힌 도구의 이름 → TalkTool.key. 고치는 도구 셋이 「수정」 하나이듯 여럿이 한 key 일 수 있다. */
export const talkToolKey = (tool: string): string => keyOf(kindOf(tool), nameOfTool(tool));

function failuresOf(db: Database, talkId: string, range: { fromTs?: number; toTs?: number } = {}): Failure[] {
  return getEventsByTypesInRange(db, { eventTypes: ['PostToolUseFailure'], sessionId: talkId, ...range, rareInSession: true, limit: FAILURES_MAX }).flatMap((e): Failure[] => {
    const { tool_name: tool, tool_input: input = {}, is_interrupt, duration_ms: ms = 0 } = parse(e.payload) as { tool_name?: string; tool_input?: Record<string, unknown>; is_interrupt?: boolean; duration_ms?: number };
    return e.agent_id || is_interrupt || !tool ? [] : [{ at: e.timestamp, tool, input, ms }];
  });
}

export function getTalkTools(db: Database, talkId: string): TalkTools {
  const places = placesOf(db, talkId);
  const tools = new Map<string, TalkTool & { in: Set<number> }>();
  const byName = new Map<string, TalkTool & { in: Set<number> }>();
  const toolOf = (name: string): TalkTool & { in: Set<number> } => {
    const known = byName.get(name);
    if (known) return known;
    const kind = kindOf(name);
    const shown = nameOfTool(name);
    const key = keyOf(kind, shown);
    const tool = tools.get(key) ?? { key, kind, name: shown, calls: 0, failed: 0, ms: UNTIMED.has(kind) ? null : 0, turns: [], ...(name.startsWith('mcp__') && { linked: true as const }), in: new Set<number>() };
    tools.set(key, tool);
    byName.set(name, tool);
    return tool;
  };
  const add = (name: string, at: number, ms: number): TalkTool => {
    const tool = toolOf(name);
    tool.calls++;
    if (tool.ms !== null) tool.ms += ms;
    const place = placeAt(places, at)?.place;
    if (place !== undefined) tool.in.add(place);
    return tool;
  };

  let slow: Done | null = null;
  for (const d of iterateRows<Done>(db, `SELECT id, tool_name AS tool, timestamp AS at, duration_ms AS ms, turn_id AS turn FROM requests WHERE ${DONE}`, talkId)) {
    const tool = add(d.tool, d.at, d.ms ?? 0);
    if (tool.ms !== null && d.turn && d.ms && d.ms > (slow?.ms ?? 0)) slow = d;
  }
  for (const f of failuresOf(db, talkId)) add(f.tool, f.at, f.ms).failed++;

  return {
    tools: [...tools.values()].map(({ in: used, ...tool }) => ({ ...tool, turns: [...used].sort((a, b) => a - b) })).sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0) || b.calls - a.calls),
    slowest: slow ? { turnId: slow.turn!, kind: kindOf(slow.tool), name: callName(db, slow), ms: slow.ms! } : null,
    of: places.length,
  };
}

/** from 번째부터 to 번째까지의 차례 가운데 이 도구들(TalkTool.key)을 쓴 것. */
export function getTalkToolTurns(db: Database, talkId: string, keys: readonly string[], from: number, to: number): TalkToolTurns {
  const places = placesOf(db, talkId);
  const first = places[from - 1];
  if (!first) return { rows: [] };
  const fromTs = from === 1 ? 0 : first.timestamp;
  const toTs = (places[to]?.timestamp ?? Number.MAX_SAFE_INTEGER) - 1;
  const wanted = new Set(keys);
  const fits = (tool: string): boolean => wanted.has(talkToolKey(tool));

  const done = db.query(`SELECT id, tool_name AS tool, timestamp AS at FROM requests WHERE ${DONE} AND timestamp >= ? AND timestamp <= ?`).all(talkId, fromTs, toTs) as Array<Pick<Done, 'id' | 'tool' | 'at'>>;
  const used = [
    ...done.filter((d) => fits(d.tool)).map((d) => ({ at: d.at, tool: d.tool, name: () => callName(db, d) })),
    ...failuresOf(db, talkId, { fromTs, toTs }).filter((f) => fits(f.tool)).map((f) => ({ at: f.at, tool: f.tool, name: () => nameOfInput(f.tool, f.input) })),
  ].sort((a, b) => a.at - b.at);

  const rows = new Map<number, TalkToolTurn & { looked: number }>();
  for (const { at, tool, name } of used) {
    const { place, turnId, timestamp } = placeAt(places, at)!;
    const row = rows.get(place) ?? { place, turnId, at: timestamp, did: [], looked: 0 };
    rows.set(place, row);
    if (row.did.length >= NAMES || row.looked++ >= LOOKED) continue;
    const one = { kind: kindOf(tool), name: name() };
    if (!row.did.some((d) => d.kind === one.kind && d.name === one.name)) row.did.push(one);
  }
  return { rows: [...rows.values()].map(({ looked: _, ...row }) => row) };
}

function callName(db: Database, { id, tool }: Pick<Done, 'id' | 'tool'>): string {
  const row = db.query(`SELECT r.tool_detail AS detail, p.payload, p.payload_algo FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id WHERE r.id = ?`)
    .get(id) as { detail: string | null; payload: string | null; payload_algo: string | null };
  return nameOfCall(tool, row, row.detail);
}
