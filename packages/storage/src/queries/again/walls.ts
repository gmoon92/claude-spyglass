/**
 * 막힌 것을 「또」의 표(Migration 101)에 센다 — 실패한 도구 호출을 묶음 × 날 × 대화로.
 *
 * 호출 흐름: server runtime/usage-sync.ts(쓰기 Worker) → countWalls
 */
import { createHash } from 'node:crypto';
import type { Database } from 'bun:sqlite';
import { encodeText } from '../../payload-codec';
import { getActiveKey } from '../../runtime/encryption';
import { dayBounds, localDay, openText } from '../find';
import { mustSeal } from '../find-texts';
import { getMetadata, setMetadata } from '../metadata';
import { explainOf, RULES_VERSION } from './explain';
import { wallLine, type WallLine } from './wall-line';

/** 어디까지 셌나 — 「식의 판.claude_events 의 id」. 판이 다르면 처음부터 다시 센다. */
export const AGAIN_SEEN_KEY = 'again_seen_id';
/** 이만큼 나아갔을 때만 적는다 — 묶음 기록이 들어올 때마다 쓰지 않게. 다시 켜면 많아야 이만큼을 또 본다. */
const SAVE_EVERY = 1_000;
const SAMPLE_MAX = 2_000;

/**
 * 막힘이 적히는 곳은 둘이다. 돌다가 실패한 것은 PostToolUseFailure 에, 돌기 전에 Claude Code 가 돌려보낸 것(읽기 전에 고침, 없는 스킬)은
 * 묶음 기록(PostToolBatch)의 결과에만 있다. 실패율과 거듭 실패 알림은 앞의 것만 센다.
 */
const FAILURE_EVENTS = "event_type IN ('PostToolUseFailure', 'PostToolBatch')";
/** 결과가 이것으로 시작할 때만 막힌 것이다. 가운데에 든 것은 읽은 파일의 글이다. */
const REFUSED = '<tool_use_error>';

export interface Failure { tool: string; error: string; interrupted: boolean; input: Record<string, unknown>; toolUseId: string | null }
export interface FailureEvent { session_id: string; timestamp: number; event_type: string; payload: string; payload_algo: string | null }

type Json = Record<string, unknown>;
const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');

function failureOf(call: Json, error: string): Failure {
  return {
    tool: textOf(call.tool_name) || 'unknown',
    error,
    interrupted: call.is_interrupt === true,
    input: call.tool_input && typeof call.tool_input === 'object' ? call.tool_input as Json : {},
    toolUseId: textOf(call.tool_use_id) || null,
  };
}

/** 이 기록에 든 실패. 풀지 못하거나 깨진 기록은 빈다. */
export function readFailures(e: Pick<FailureEvent, 'event_type' | 'payload' | 'payload_algo'>): Failure[] {
  const text = openText(e.payload, e.payload_algo, getActiveKey());
  const batch = e.event_type === 'PostToolBatch';
  if (!text || (batch && !text.includes(REFUSED))) return [];
  try {
    const p = JSON.parse(text) as Json | null;
    if (!p) return [];
    if (!batch) return [failureOf(p, textOf(p.error))];
    return (Array.isArray(p.tool_calls) ? p.tool_calls as Json[] : []).flatMap((call) => {
      const response = call?.tool_response;
      const said = textOf(Array.isArray(response) ? (response[0] as Json | undefined)?.text : response);
      return said.startsWith(REFUSED) ? [failureOf(call, said.slice(REFUSED.length).replace('</tool_use_error>', ''))] : [];
    });
  } catch {
    return [];
  }
}

/** 사람이 멈춘 것은 막힌 것이 아니다. */
export const wallOf = (f: Failure): WallLine | null => (f.interrupted ? null : wallLine(f.tool, f.error));
export const wallKey = (tool: string, text: string): string => `w.${createHash('sha256').update(`${tool}\n${text}`).digest('base64url').slice(0, 22)}`;

export interface Wall { at: number; key: string; /** 본체면 null. */ agentId: string | null; failure: Failure; line: WallLine; sealed: boolean }

type WallEvent = FailureEvent & { agent_id: string | null };

/** 그 대화의 막힘, 옛것부터. 두 기록에 함께 적힌 것은 한 번이다. */
function readWalls(db: Database, sessionId: string, when: string, ...args: Array<string | number>): Wall[] {
  const seen = new Set<string>();
  const events = db.query(`SELECT timestamp, event_type, agent_id, payload, payload_algo FROM claude_events
    WHERE session_id = ? AND ${when} AND ${FAILURE_EVENTS} ORDER BY timestamp, id`).all(sessionId, ...args) as WallEvent[];
  return events.flatMap((e) => readFailures(e).flatMap((failure) => {
    const line = wallOf(failure);
    if (!line || (failure.toolUseId !== null && seen.has(failure.toolUseId))) return [];
    if (failure.toolUseId !== null) seen.add(failure.toolUseId);
    return [{ at: e.timestamp, key: wallKey(failure.tool, line.text), agentId: e.agent_id, failure, line, sealed: mustSeal(e.payload_algo) }];
  }));
}

/** 센 때(again_days.ats)의 막힘. */
export const wallsAt = (db: Database, sessionId: string, ats: number[]): Wall[] =>
  readWalls(db, sessionId, 'timestamp IN (SELECT value FROM json_each(?))', JSON.stringify(ats));

/** 여기까지 봤고 그 뒤로 기록이 없으면 표를 읽지 않는다. */
const lookedTo = new WeakMap<Database, number>();
const savedTo = (db: Database): number | null => {
  const [version, id] = (getMetadata(db, AGAIN_SEEN_KEY) ?? '').split('.');
  return Number(version) === RULES_VERSION ? Number(id) : null;
};
const newestEvent = (db: Database): number => (db.query('SELECT MAX(id) AS id FROM claude_events').get() as { id: number | null }).id ?? 0;

/** 지난 기록을 아직 세는 중인가. */
export const isCountingWalls = (db: Database): boolean => newestEvent(db) - (savedTo(db) ?? 0) > SAVE_EVERY * 2;

/** 새로 들어온 막힘을 기록 rows 줄까지 보고 센다. 다 봤으면 true. */
export function countWalls(db: Database, rows = 200): boolean {
  const newest = newestEvent(db);
  const saved = savedTo(db);
  const from = saved === null ? 0 : Math.max(saved, lookedTo.get(db) ?? 0);
  if (from >= newest) return true;
  const events = db.query(`SELECT id, session_id, timestamp, event_type, payload, payload_algo FROM claude_events
    WHERE id > ? AND id <= ? AND ${FAILURE_EVENTS} ORDER BY id LIMIT ?`).all(from, newest, rows) as Array<FailureEvent & { id: number }>;
  const done = events.length < rows;
  const to = done ? newest : events.at(-1)!.id;
  const days = new Map<string, FailureEvent>();
  for (const e of events) if (readFailures(e).some(wallOf)) days.set(`${e.session_id}\n${localDay(e.timestamp)}`, e);
  // 원본은 쓰기 잠금 밖에서 읽는다. 읽은 뒤에 들어온 것은 다음 걸음이 그날을 다시 센다.
  const counted = [...days.values()].map((e) => countDay(db, e.session_id, e.timestamp));
  if (counted.length > 0 || saved === null || to - saved >= SAVE_EVERY) {
    db.transaction(() => {
      for (const c of counted) putDay(db, c);
      setMetadata(db, AGAIN_SEEN_KEY, `${RULES_VERSION}.${to}`);
    }).immediate();
  }
  lookedTo.set(db, to);
  return done;
}

interface Counted extends WallLine { tool: string; explain: string | null; /** 나온 때, 옛것부터. */ ats: number[]; sample: string; sealed: boolean }
interface CountedDay { sessionId: string; day: string; /** 그날의 기록이 다 남아 있는가. 아니면 적어 둔 수를 줄이지 않는다. */ whole: boolean; walls: Map<string, Counted> }

/** 원문의 앞부분. 고른 줄이 그 뒤에 있으면 그 줄이다. */
function sampleOf(error: string, { raw }: WallLine): string {
  const head = error.slice(0, SAMPLE_MAX);
  return head.includes(raw) ? head : raw.slice(0, SAMPLE_MAX);
}

/** 그 대화의 그날을 원본에서 다시 센다. */
function countDay(db: Database, sessionId: string, at: number): CountedDay {
  const [from, to] = dayBounds(at);
  const walls = new Map<string, Counted>();
  for (const { at: t, key, failure, line, sealed } of readWalls(db, sessionId, 'timestamp >= ? AND timestamp < ?', from, to)) {
    const before = walls.get(key);
    walls.set(key, {
      ...line, tool: failure.tool, explain: explainOf(failure.error, line), ats: [...before?.ats ?? [], t],
      sample: sampleOf(failure.error, line), sealed: sealed || before?.sealed === true,
    });
  }
  const { oldest } = db.query('SELECT MIN(timestamp) AS oldest FROM claude_events').get() as { oldest: number };
  return { sessionId, day: localDay(at), whole: oldest < from, walls };
}

function putDay(db: Database, { sessionId, day, whole, walls }: CountedDay): void {
  if (whole) db.query("DELETE FROM again_days WHERE session_id = ? AND day = ? AND group_id IN (SELECT id FROM again_groups WHERE kind = 'wall')").run(sessionId, day);
  for (const [key, w] of walls) {
    const secret = w.sealed ? getActiveKey() : null;
    const text = encodeText(w.text, secret);
    const sample = encodeText(w.sample, secret);
    const { id } = db.query(`INSERT INTO again_groups (kind, sort, key, tool, text, text_algo, sample, sample_algo, first_at, last_at, explain)
      VALUES ('wall', ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
      ON CONFLICT (kind, key) DO UPDATE SET first_at = MIN(first_at, ?8), last_at = MAX(last_at, ?9), explain = ?10, text = ?4, text_algo = ?5,
        sample = CASE WHEN ?9 >= last_at OR sample IS NULL THEN ?6 ELSE sample END,
        sample_algo = CASE WHEN ?9 >= last_at OR sample IS NULL THEN ?7 ELSE sample_algo END
      RETURNING id`).get(w.sort, key, w.tool, text.value, text.algo ?? null, sample.value, sample.algo ?? null, w.ats[0]!, w.ats.at(-1)!, w.explain) as { id: number };
    putTimes(db, id, day, sessionId, w.ats);
  }
}

/** 이미 적힌 것이 더 많으면 그대로 둔다 — 원본이 반쯤 지워진 날이다. */
export function putTimes(db: Database, groupId: number, day: string, sessionId: string, ats: number[]): void {
  db.query(`INSERT INTO again_days (group_id, day, session_id, n, ats) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET n = excluded.n, ats = excluded.ats WHERE excluded.n >= n`).run(groupId, day, sessionId, ats.length, ats.join());
}
