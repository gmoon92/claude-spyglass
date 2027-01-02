/**
 * 대화의 한살이와 목록의 작은 그림.
 *
 * 한살이는 대화 하나를 처음부터 지금까지 본다 — 어디서 커지고 어디서 꼬였나. 작은 그림은 여러 대화를 한 번에 읽어 호출과 도구의 합만 본다. 응답의 모양은 @spyglass/types picture.ts.
 *
 * 호출, 도구, 실패, 압축은 시각으로 차례에 붙인다. 앞선 차례가 없으면 첫 차례의 것이다.
 * 본체 호출인지는 행마다 디스크를 읽어야 알므로 칸마다 큰 것부터 묻고 첫 본체에서 멈춘다.
 * 호출자: server routes/picture.ts
 */
import type { Database } from 'bun:sqlite';
import type { ContextBasis, TalkCell, TalkMini, TalkOneTurn, TalkShape } from '@spyglass/types';
import { LEAST_WINDOW } from '../domain/context-basis';
import { usageWeight } from '../domain/usage-weight';
import { getSessionCompactions } from './compaction';
import { FIND_TEXTS_COVERED_KEY } from './find-texts';
import { getMetadata } from './metadata';
import { scaleOf, talkNow } from './picture-day';
import { round } from './request/token-usage';
import { toolCallSource } from './request/tool-calls';
import { getToolFailures } from './request/tool-failure';
import { readTalkTools } from './request/tool-hours';
import { turnStarts } from './request/turn';
import { lastAtOrBefore } from './usage/asks';
import { talkBasis } from './usage/context-basis';
import { contextOf, mainCallReader, talkCalls, type TalkCall } from './usage/talk-calls';

const CELLS_MAX = 160;
const MINI_CELLS_MAX = 24;
const TAIL = 50;
/** 이보다 차례가 많으면 덜 읽는 길로 센다. */
const MANY_TURNS = 1000;
const MINUTE_MS = 60_000;
const REST_MS = 30 * MINUTE_MS;
/** 이보다 차 본 적이 없는 대화는 물을 그리지 않는다. */
const FILLED = 0.2;
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'NotebookEdit', 'Write']);

interface ToolRun { at: number; tool: string; ms: number }
interface Turn {
  id: string;
  timestamp: number;
  /** 이 차례 앞에 쉰 시간. */
  rest: number;
  human: boolean;
  calls: TalkCall[];
  tools: ToolRun[];
  failed: number;
  compacted: number;
}

/** 모르는 대화면 null. */
export function getTalkShape(db: Database, talkId: string, now: number): TalkShape | null {
  if (!db.query('SELECT 1 FROM sessions WHERE id = ?').get(talkId)) return null;
  const compactions = getSessionCompactions(db, talkId).filter((c) => c.completed_at !== null);
  const turns = turnsOf(db, talkId, compactions.map((c) => c.at));
  const fullest = fullestReader(db, talkId);
  const cells = split(turns, CELLS_MAX).map((own): TalkCell => {
    const calls = own.flatMap((t) => t.calls);
    const { weight, model } = spentBy(calls);
    const tools: Record<string, number> = {};
    for (const { tool } of own.flatMap((t) => t.tools)) tools[tool] = (tools[tool] ?? 0) + 1;
    return {
      at: own[0]!.timestamp, turnId: own[0]!.id, turns: own.length, human: own.filter((t) => t.human).length, weight, model, ...fullest(calls), tools,
      edits: own.reduce((n, t) => n + t.tools.filter((r) => EDIT_TOOLS.has(r.tool)).length, 0),
      failed: own.reduce((n, t) => n + t.failed, 0), compacted: own.reduce((n, t) => n + t.compacted, 0),
      rest_before_min: own[0]!.rest >= REST_MS ? Math.round(own[0]!.rest / MINUTE_MS) : 0,
    };
  });
  const filled = cells.some((c) => c.peak !== null && c.peak / c.window_max! > FILLED);
  return {
    talkId, cells, tail: turns.slice(-TAIL).map((t) => t.id), compactions: compactions.map(({ at, trigger, pre_tokens, post_tokens }) => ({ at, trigger, pre_tokens, post_tokens })),
    one: turns.length === 1 || !filled ? biggestTurn(db, talkId, turns, fullest) : null,
    scale: scaleOf(Math.max(0, ...cells.map((c) => c.weight))), typical: null, ...talkNow(db, talkId, now),
  };
}

function turnsOf(db: Database, talkId: string, compactedAt: number[]): Turn[] {
  const starts = turnStarts(db, talkId);
  if (starts.length === 0) return [];
  const mine = myTurns(db, talkId, starts.length);
  const turns = starts.map(({ turn_id: id, at }): Turn => ({ id, timestamp: at, rest: 0, human: mine.has(id), calls: [], tools: [], failed: 0, compacted: 0 }));
  const at = (ts: number): Turn => lastAtOrBefore(turns, ts) ?? turns[0]!;
  for (const c of talkCalls(db, talkId)) at(c.ts).calls.push(c);
  for (const r of toolRuns(db, talkId)) at(r.at).tools.push(r);
  for (const f of getToolFailures(db, { sessionId: talkId })) at(f.at).failed++;
  for (const ts of compactedAt) at(ts).compacted++;

  let busyUntil = turns[0]!.timestamp;
  for (const t of turns) {
    t.rest = Math.max(0, t.timestamp - busyUntil);
    busyUntil = Math.max(busyUntil, t.timestamp, t.calls.at(-1)?.ts ?? 0, ...t.tools.map((r) => r.at + r.ms));
  }
  return turns;
}

/**
 * 내가 친 말이 든 차례. 차례가 많은 대화는 찾기 표의 색인과 아직 담지 못한 것만 읽는다 — 원본은 행마다 디스크를 읽어
 * 가장 긴 대화에서 0.5초가 든다.
 */
function myTurns(db: Database, talkId: string, turns: number): Set<string> {
  const mine = "r.session_id = ?1 AND r.type = 'prompt' AND r.turn_id IS NOT NULL AND r.prompt_origin = 'human'";
  const rows = db.query(turns > MANY_TURNS && getMetadata(db, FIND_TEXTS_COVERED_KEY) === '0'
    ? `SELECT turn_id FROM find_texts WHERE session_id = ?1 AND kind = 'mine' AND turn_id IS NOT NULL
       UNION SELECT r.turn_id FROM recount_queue q CROSS JOIN requests r ON r.id = q.item WHERE q.kind IN ('find', 'find-locked') AND ${mine}`
    : `SELECT DISTINCT r.turn_id FROM requests r WHERE ${mine}`).values(talkId);
  return new Set((rows as Array<[string]>).map(([id]) => id));
}

/** 이 대화가 끝낸 도구, 앞선 것부터. 사본에는 대화 색인이 없어 그 대화의 기간만 훑는다. */
function toolRuns(db: Database, talkId: string): ToolRun[] {
  const edge = (fn: 'MIN' | 'MAX'): number | null =>
    (db.query(`SELECT ${fn}(timestamp) AS at FROM requests WHERE session_id = ? AND type = 'tool_call'`).get(talkId) as { at: number | null }).at;
  const [from, to] = [edge('MIN'), edge('MAX')];
  if (from === null || to === null) return [];
  const { table, where } = toolCallSource(db, from);
  return db.query(`SELECT timestamp AS at, tool_name AS tool, COALESCE(duration_ms, 0) AS ms FROM ${table}
    WHERE timestamp >= ? AND timestamp <= ? AND session_id = ? AND tool_name IS NOT NULL AND ${where} ORDER BY timestamp, id`).all(from, to, talkId) as ToolRun[];
}

/** 이어진 차례를 많아야 max 칸으로 나눈다. 쉰 곳에서 먼저 자르고, 남은 칸은 차례가 많이 든 토막부터 나눠 준다. */
function split(turns: Turn[], max: number): Turn[][] {
  const cuts = turns.filter((t) => t.rest >= REST_MS).sort((a, b) => b.rest - a.rest).slice(0, max - 1);
  const isCut = new Set(cuts);
  const parts: Array<{ turns: Turn[]; cells: number }> = [];
  for (const t of turns) {
    if (parts.length === 0 || isCut.has(t)) parts.push({ turns: [t], cells: 1 });
    else parts.at(-1)!.turns.push(t);
  }
  for (let left = Math.min(max, turns.length) - parts.length; left > 0; left--) {
    parts.reduce((a, b) => (b.turns.length / b.cells > a.turns.length / a.cells ? b : a)).cells++;
  }
  return parts.flatMap(({ turns: own, cells }) => evenly(own, cells));
}

/** 이어진 것을 n 묶음으로 고르게 나눈다. */
const evenly = <T>(rows: T[], n: number): T[][] =>
  Array.from({ length: n }, (_, i) => rows.slice(Math.floor((i * rows.length) / n), Math.floor(((i + 1) * rows.length) / n)));

/** 목록에 보이는 대화들의 작은 그림. 모르는 대화는 뺀다. */
export function getTalkMinis(db: Database, talkIds: string[]): Record<string, TalkMini> {
  const known = db.query('SELECT id FROM sessions WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(talkIds)) as Array<{ id: string }>;
  const firstTool = db.query("SELECT MIN(timestamp) AS at FROM requests WHERE session_id = ? AND type = 'tool_call'");
  const talks = known.map(({ id }) => ({ id, calls: talkCalls(db, id), toolAt: (firstTool.get(id) as { at: number | null }).at ?? Infinity }));
  const tools = readTalkTools(db, talks.map((t) => t.id), Math.min(Date.now(), ...talks.map((t) => t.toolAt)));
  const last = db.query('SELECT MAX(timestamp) AS at FROM requests WHERE session_id = ?');
  return Object.fromEntries(talks.map(({ id, calls }): [string, TalkMini] => {
    const at = calls.length > 0 ? null : (last.get(id) as { at: number | null }).at;
    const cells = at !== null ? [{ at, calls: 0, weight: 0 }] : evenly(calls, Math.min(MINI_CELLS_MAX, calls.length))
      .map((own) => ({ at: own[0]!.ts, calls: own.length, weight: round(own.reduce((n, c) => n + weightOf(c), 0), 2) }));
    const { runs, failed } = tools.get(id)!;
    return [id, {
      scale: scaleOf(Math.max(0, ...cells.map((c) => c.weight))), cells, tools: Object.fromEntries(runs),
      edits: [...runs].reduce((n, [tool, count]) => n + (EDIT_TOOLS.has(tool) ? count : 0), 0), failed,
    }];
  }));
}

const weightOf = (c: TalkCall): number => usageWeight({ input: c.i, output: c.o, cacheCreation: c.cc, cacheRead: c.cr });

/** 쓴 양과 가장 많이 쓴 모델. */
export function spentBy(calls: TalkCall[]): { weight: number; model: string | null } {
  const models = new Map<string, number>();
  let weight = 0;
  for (const c of calls) {
    const w = weightOf(c);
    weight += w;
    models.set(c.model, (models.get(c.model) ?? 0) + w);
  }
  return { weight: round(weight, 2), model: [...models].sort((a, b) => b[1] - a[1])[0]?.[0] || null };
}

type Filled = Pick<TalkCell, 'peak' | 'window_max' | 'window_why'>;

/** 이 호출들 가운데 대화가 가장 찼을 때. 나누는 값이 모델과 압축 사이마다 달라 토큰이 아니라 몫으로 견준다. */
export function fullestReader(db: Database, talkId: string): (calls: TalkCall[]) => Filled {
  const main = mainCallReader(db);
  const basis = talkBasis(db, talkId);
  return (calls) => {
    let best: Filled = { peak: null, window_max: null, window_why: null };
    let share = 0;
    const seen = new Set<string>();
    for (const c of calls.filter((c) => contextOf(c) > 0).sort((a, b) => contextOf(b) - contextOf(a))) {
      // 가장 작은 기준으로 나눠도 못 넘으면 그 뒤는 디스크를 읽지 않는다.
      if (contextOf(c) / LEAST_WINDOW <= share) break;
      const same = `${c.model}|${basis.partOf(c.ts)}`;
      const request = seen.has(same) ? null : main(c);
      if (!request) continue;
      seen.add(same);
      const { max, why } = basis.of({ at: c.ts, model: c.model, ...request, tokens: contextOf(c) });
      if (contextOf(c) / max <= share) continue;
      share = contextOf(c) / max;
      best = { peak: contextOf(c), window_max: max, window_why: why };
    }
    return best;
  };
}

export interface TalkFull { full: number; basis: ContextBasis }

/** 대화가 지금 찬 몫. 마지막 본체 호출까지만 읽는다. 기록에 없으면 null. */
export function talkFullReader(db: Database): (talkId: string) => TalkFull | null {
  const main = mainCallReader(db);
  return (talkId) => {
    for (const c of talkCalls(db, talkId).reverse()) {
      const request = contextOf(c) > 0 ? main(c) : null;
      if (!request) continue;
      const basis = talkBasis(db, talkId).of({ at: c.ts, model: c.model, ...request, tokens: contextOf(c) });
      return { full: contextOf(c) / basis.max, basis };
    }
    return null;
  };
}

function biggestTurn(db: Database, talkId: string, turns: Turn[], fullest: (calls: TalkCall[]) => Filled): TalkOneTurn | null {
  const weights = turns.map((t) => spentBy(t.calls).weight);
  const i = weights.indexOf(Math.max(...weights));
  const turn = turns[i];
  if (!turn) return null;
  const { peak, window_max, window_why } = fullest(turn.calls);
  const { end } = db.query(`SELECT MAX(timestamp + COALESCE(duration_ms, 0)) AS end FROM requests
    WHERE session_id = ? AND turn_id = ? AND type IN ('tool_call', 'response')`).get(talkId, turn.id) as { end: number | null };
  return {
    turnId: turn.id, turn_index: i + 1, started_at: turn.timestamp, origin: turn.human ? 'human' : 'auto', weight: weights[i]!,
    context_tokens: peak, window_max, window_why, tools: turn.tools.map((r) => r.tool), duration_ms: end === null ? null : end - turn.timestamp,
  };
}
