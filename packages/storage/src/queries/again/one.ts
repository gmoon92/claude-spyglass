/**
 * 「또」 하나를 열었을 때 — 나온 때마다의 원문과 그다음에 한 일을 원본에서 읽는다. 응답의 모양은 @spyglass/types again.ts AgainOne.
 *
 * 어느 대화의 언제인지는 센 표(again_days)가 알려 주므로 그 줄만 읽는다.
 * 글은 모두 자르기 전에 비밀번호와 키를 가린다 — 먼저 자르면 반만 남은 키를 못 알아본다.
 * 호출자: server routes/again.ts
 */
import type { Database } from 'bun:sqlite';
import { hideAndCut, hideSecrets, type AgainHit, type AgainOne } from '@spyglass/types';
import { getActiveKey } from '../../runtime/encryption';
import { dayBounds, localDay, openText } from '../find';
import { openAsk } from '../repeats';
import { askOf, didOf, type Case } from './ask';
import { ONE_CAUSE } from './explain';
import { marksOf } from './marks';
import { atsOf, kindsOf, openName, readUnits, rowOf, type Unit } from './read';
import { wallsAt, type Wall } from './walls';

const MAX_HITS = 100;
const TEXT_MAX = 2_000;
/** 이 안에 한 것만 그다음에 한 일로 본다. */
const NEXT_MS = 30 * 60_000;

/** 대화의 이름(name)은 서버가 붙인다 — 사람이 한 말을 가르는 일이 거기 있다. */
type Hit = Omit<AgainHit, 'name'>;
export type UnnamedAgainOne = Omit<AgainOne, 'hits'> & { hits: Hit[] };

/** 세어 둔 것이 없는 번호면 null. */
export function getAgainOne(db: Database, id: string, now = Date.now()): UnnamedAgainOne | null {
  const [unit] = readUnits(db, id);
  if (!unit) return null;
  const row = rowOf(db, unit, marksOf(db, id).get(id) ?? [], now);
  const from = localDay(dayBounds(now, 1 - row.hits.length)[0]);
  if (unit.kind === 'said') return { row, hits: saidHits(db, unit, from, now), kinds: [], ask: null };
  const cases = wallCases(db, unit, from);
  return {
    row,
    hits: cases.map((c) => wallHit(db, c, row.hits.length, now)),
    kinds: kindsOf(unit, from).filter((k) => k.times > 0).map(({ group, times }) => ({ text: openName(db, group), times })),
    ask: unit.explain !== null && ONE_CAUSE.has(unit.explain) ? null : askOf(cases),
  };
}

const aliasOf = (db: Database, sessionId: string): number | null =>
  (db.query('SELECT alias_no FROM sessions WHERE id = ?').get(sessionId) as { alias_no: number | null } | null)?.alias_no ?? null;

const cellOf = (at: number, cells: number, now: number): number =>
  cells - 1 - Math.round((dayBounds(now)[0] - dayBounds(at)[0]) / 86_400_000);

/** 나온 때, 새것부터. */
const timesOf = ({ counts }: Unit, from: string): Array<{ at: number; sessionId: string }> => counts.filter((c) => c.day >= from)
  .flatMap((c) => atsOf(c).map((at) => ({ at, sessionId: c.sessionId })))
  .sort((a, b) => b.at - a.at).slice(0, MAX_HITS);

function wallCases(db: Database, unit: Unit, from: string): Case[] {
  const keys = new Set(unit.groups.map((g) => g.key));
  const talks = Map.groupBy(timesOf(unit, from), (t) => t.sessionId);
  return [...talks].flatMap(([sessionId, times]) => wallsAt(db, sessionId, times.map((t) => t.at)).filter((w) => keys.has(w.key))
    .map((wall) => ({ ...wall, sessionId, ...around(db, sessionId, wall) }))).sort((a, b) => b.at - a.at);
}

interface Call { at: number; event_type: string; payload: string | null; payload_algo: string | null }

/** 막힌 턴과, 같은 에이전트가 그다음에 같은 도구로 한 일. 통한 것은 그 가운데 처음으로 끝까지 간 것이다. */
function around(db: Database, sessionId: string, { at, agentId, failure }: Wall): Pick<Case, 'turnId' | 'next' | 'worked'> {
  const turn = db.query(`SELECT turn_id FROM requests WHERE session_id = ? AND timestamp <= ? AND turn_id IS NOT NULL AND agent_id IS ?
    ORDER BY timestamp DESC LIMIT 1`).get(sessionId, at, agentId) as { turn_id: string } | null;
  // 한 답에서 여럿을 함께 부르면 하나가 막혀도 나머지는 이어 돈다. 막힌 것을 보고 한 일은 그 묶음이 끝난 뒤의 것이다.
  const { end } = db.query(`SELECT COALESCE(MIN(timestamp), ?2) AS end FROM claude_events
    WHERE session_id = ?1 AND timestamp >= ?2 AND timestamp <= ?3 AND event_type = 'PostToolBatch' AND agent_id IS ?4`).get(sessionId, at, at + NEXT_MS, agentId) as { end: number };
  const call = (done: string): Case['next'] => {
    const c = db.query(`SELECT r.timestamp AS at, r.event_type, p.payload, p.payload_algo FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id
      WHERE r.session_id = ? AND r.type = 'tool_call' AND r.tool_name = ? AND r.agent_id IS ? AND r.timestamp > ? AND r.timestamp <= ? ${done}
      ORDER BY r.timestamp LIMIT 1`).get(sessionId, failure.tool, agentId, end, at + NEXT_MS) as Call | null;
    return c && { at: c.at, did: inputText(failure.tool, c), failed: c.event_type !== 'tool' };
  };
  const next = call('');
  return { turnId: turn?.turn_id ?? null, next, worked: next?.failed ? call("AND r.event_type = 'tool'") : next };
}

function inputText(tool: string, { payload, payload_algo }: Call): string | null {
  const text = openText(payload, payload_algo, getActiveKey());
  try {
    const input = (JSON.parse(text ?? 'null') as { tool_input?: unknown } | null)?.tool_input;
    return input && typeof input === 'object' ? didOf(tool, input as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function wallHit(db: Database, { at, sessionId, turnId, failure, next }: Case, cells: number, now: number): Hit {
  return {
    at, cell: cellOf(at, cells, now), sessionId, alias_no: aliasOf(db, sessionId), turnId,
    text: hideAndCut(failure.error, TEXT_MAX), did: didOf(failure.tool, failure.input), next,
  };
}

function saidHits(db: Database, unit: Unit, from: string, now: number): Hit[] {
  const find = db.query("SELECT turn_id, text, text_algo FROM find_texts WHERE at = ? AND session_id = ? AND kind = 'mine'");
  return timesOf(unit, from).flatMap(({ at, sessionId }): Hit[] => {
    const ask = find.get(at, sessionId) as { turn_id: string | null; text: string; text_algo: string | null } | null;
    const text = ask && openAsk(ask.text, ask.text_algo);
    return ask ? [{ at, cell: cellOf(at, 30, now), sessionId, alias_no: aliasOf(db, sessionId), turnId: ask.turn_id, text: text && hideSecrets(text), did: null, next: null }] : [];
  });
}
