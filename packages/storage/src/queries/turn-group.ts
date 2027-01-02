/**
 * 차례의 묶음 — 내가 한 말부터 그 답까지.
 *
 * 차례(request/turn.ts turnStarts)는 글이 올 때마다 새로 열린다. 일하는 사이에 자동 알림이나 내가 이어 보낸 말이 오면 한 가지 일이
 * 두 차례로 나뉘고, 답은 뒤의 차례에만 남는다. 여기서 그 차례들을 다시 한 묶음으로 본다. 기록은 고치지 않는다.
 *
 * 규칙:
 *  - 앞의 일이 끝났다는 표시(ENDS)가 있으면 묶음은 거기서 끝난다. 하위 에이전트의 것과 대화 압축은 끝이 아니다.
 *  - 자동 알림은 내가 멈춘 흔적이 없으면 잇는다.
 *  - 내가 또 보낸 말은 이어서 일한 증거가 있을 때만 잇는다: 그 말을 가로질러 돈 도구, 또는 그 말 뒤 첫 호출에 도구 결과와
 *    「일하는 중에 새 메시지」 안내가 함께 실린 것. 가로질러 돈 호출은 멈춘 자리에도 남아 증거가 아니다. 모르면 잇지 않는다.
 *  - 끝남 표시를 모은 적이 없는 대화는 무엇도 알 수 없어 차례마다 한 묶음이다.
 * 호출자: talk-turn.ts, picture-alive.ts
 */
import type { Database } from 'bun:sqlite';
import type { TurnEnd } from '@spyglass/types';
import { archiveHasRowsInRange } from '../archive/archive-index';
import { getEventsByTypesInRange, parsePayload as parse } from './event';
import { getFirstMainRequestIdSince } from './proxy';
import { readSentTail } from './proxy-payload';

const ENDS = ['Stop', 'StopFailure', 'SessionEnd', 'SessionStart'];
const EVENTS_MAX = 500;
/** 멈춘 글은 마지막 일 바로 뒤에 적힌다. 시계가 조금 어긋나도 놓치지 않을 만큼 앞뒤로 넓힌다. */
const BEFORE_MS = 5_000;
const AFTER_MS = 1_500;
/** 훅은 나란히 돌아, 앞 차례의 표시가 새 글보다 늦게 적히기도 한다. 그 안에 끝나는 차례는 없다. */
export const LATE_MS = 1_000;
const SETTLED_MAX = 5_000;

const INTERRUPTED = '[Request interrupted by user';
/** Claude Code 가 일하는 중에 온 글 앞에 붙이는 안내. 꼴이 바뀌면 증거가 아니고, 그 자리는 모름이 된다. */
const WHILE_WORKING = /^\s*(?:<system-reminder>\s*)?The user sent a new message while you were working/;

export interface TurnStart { turn_id: string; at: number }
/** 대화 기록 파일에 적힌 멈춤. resent 는 멈추면서 내 글을 함께 보낸 것이다. */
export interface Stopped { at: number; resent: boolean }
/** 대화 기록 파일에서 그 사이에 내가 멈춘 것을 찾는다. 파일이 없거나 읽지 못하면 null. */
export type FindStops = (path: string, from: number, to: number) => Stopped[] | null;

interface End { how: TurnEnd; said: string | null }
/** from 과 to 는 차례의 자리이고 둘 다 든다. */
export interface TurnGroup { from: number; to: number; end: TurnEnd | null; /** 끝날 때 훅이 준 마지막 글. */ said: string | null; /** 끝남 표시를 모으는 대화인가. */ known: boolean }
/** join 이면 다음 차례가 같은 묶음이다. */
type Gap = { join: true } | { join: false; end: End | null; known: boolean };

/** 가른 지난 자리. 보낸 글과 대화 기록 파일을 다시 읽지 않는다. */
const settledOf = new WeakMap<Database, Map<string, Gap>>();

/** i 번째 차례가 든 묶음. findStops 이 없으면 보낸 글과 대화 기록 파일을 읽지 않는다. */
export function groupOf(db: Database, talkId: string, turns: readonly TurnStart[], i: number, findStops?: FindStops): TurnGroup {
  let from = i;
  while (from > 0 && gapAfter(db, talkId, turns, from - 1, findStops).join) from--;
  for (let to = i; ; to++) {
    const gap = gapAfter(db, talkId, turns, to, findStops);
    if (!gap.join) return { from, to, end: gap.end?.how ?? null, said: gap.end?.said ?? null, known: gap.known };
  }
}

function gapAfter(db: Database, talkId: string, turns: readonly TurnStart[], i: number, findStops: FindStops | undefined): Gap {
  const next = turns[i + 1];
  const settled = settledOf.get(db) ?? new Map<string, Gap>();
  settledOf.set(db, settled);
  const key = `${findStops ? 'all' : 'db'}|${talkId}|${turns[i]!.turn_id}|${next?.turn_id}`;
  const was = settled.get(key);
  if (was) return was;
  const gap = judge(db, talkId, turns, i, findStops);
  // 도는 일의 도구와 호출은 아직 다 적히지 않았다. 그 뒤로 끝남 표시가 있어야 다시 안 봐도 된다.
  if (next && endedSince(db, talkId, next.at)) {
    if (settled.size >= SETTLED_MAX) settled.clear();
    settled.set(key, gap);
  }
  return gap;
}

function judge(db: Database, talkId: string, turns: readonly TurnStart[], i: number, findStops: FindStops | undefined): Gap {
  // 첫 차례보다 앞선 표시는 창을 켠 것이지 그 차례가 끝난 것이 아니다.
  const from = turns[i]!.at;
  const next = turns[i + 1];
  const to = next?.at ?? Number.MAX_SAFE_INTEGER;
  const split = (how: TurnEnd | null, said: string | null = null): Gap => ({ join: false, end: how && { how, said }, known: true });

  const events = getEventsByTypesInRange(db, { eventTypes: [...ENDS, 'PostToolUseFailure'], sessionId: talkId, fromTs: from, toTs: next ? to + LATE_MS - 1 : to, rareInSession: true, limit: EVENTS_MAX })
    .filter((e) => {
      const late = e.event_type === 'SessionEnd' || e.event_type === 'PostToolUseFailure' ? 0 : LATE_MS;
      return !e.agent_id && e.timestamp >= from + late && (!next || e.timestamp < to + late);
    });
  const answered = events.find((e) => e.event_type === 'Stop' || e.event_type === 'StopFailure');
  if (answered) return split(answered.event_type === 'Stop' ? 'done' : 'failed', saidAtEnd(answered.payload));
  // 멈췄다고 적힌 뒤에 한 일이 더 있으면 그 차례가 멈춘 것이 아니다.
  const workedAt = lastWorkAt(db, talkId, from, to);
  const interrupted = events.find((e) => e.event_type === 'PostToolUseFailure' && (parse(e.payload) as { is_interrupt?: boolean }).is_interrupt)?.timestamp;
  if (Math.max(interrupted ?? 0, interruptedToolAt(db, talkId, from, to)) >= Math.max(workedAt, 1)) return split('stopped');
  const closed = events.some((e) => e.event_type === 'SessionEnd' || (e.event_type === 'SessionStart' && e.source !== 'compact'));
  if (!closed && !collectsEnds(db, talkId, to)) return { join: false, end: null, known: false };
  const stopped = findStops ? stoppedIn(db, talkId, turns, i, Math.max(from, workedAt - BEFORE_MS), findStops) : null;
  if (stopped) return split('stopped');
  if (closed) return split('done');
  if (!next) return split(null);
  if (hasToolAcross(db, talkId, from, to)) return { join: true };
  const mine = isMine(db, talkId, next.turn_id);
  // 알림은 멈춘 흔적만 보면 된다. 기록 파일에서 이미 보았으면 보낸 글은 읽지 않는다.
  const sent = findStops && (mine || stopped === null) ? sentAfter(db, talkId, next.at, turns[i + 2]?.at) : null;
  if (sent === 'stopped') return split('stopped');
  return !mine || sent === 'working' ? { join: true } : split('next');
}

/** 끝날 때 훅이 준 마지막 글. 오류로 끝났으면 그 오류다. */
export function saidAtEnd(payload: string): string | null {
  const { last_assistant_message: said, error } = parse(payload) as { last_assistant_message?: unknown; error?: unknown };
  return [said, error].find((x): x is string => typeof x === 'string' && x.trim() !== '') ?? null;
}

/** 대화가 시작할 때의 이벤트도 끝남 표시에 든다. 그 앞에 하나도 없으면 훅이 모으지 않은 기록이다. */
const collectsEnds = (db: Database, talkId: string, before: number): boolean =>
  db.query(`SELECT 1 FROM claude_events INDEXED BY idx_events_session_time WHERE session_id = ? AND timestamp < ? AND event_type IN ('Stop', 'StopFailure', 'SessionEnd', 'SessionStart') LIMIT 1`).get(talkId, before) !== null
  || (archiveHasRowsInRange(db, 'claude_events', null, before)
    && getEventsByTypesInRange(db, { eventTypes: ENDS, sessionId: talkId, toTs: before - 1, limit: 1 }).length > 0);

/** 대화마다 알고 있는 마지막 끝남 표시의 때. 차례마다 다시 찾으면 그 대화의 사건을 하나씩 디스크에서 연다. */
const lastEndOf = new WeakMap<Database, Map<string, number>>();

function endedSince(db: Database, talkId: string, at: number): boolean {
  const known = lastEndOf.get(db) ?? new Map<string, number>();
  lastEndOf.set(db, known);
  if ((known.get(talkId) ?? -Infinity) >= at) return true;
  // 종류와 대화의 색인을 먼저 겹쳐 맞는 행만 연다.
  const last = (db.query(`SELECT MAX(timestamp) AS at FROM claude_events NOT INDEXED WHERE agent_id IS NULL AND id IN (
      SELECT id FROM claude_events INDEXED BY idx_events_type_time WHERE event_type IN ('Stop', 'StopFailure', 'SessionEnd') AND timestamp >= ?2
      INTERSECT SELECT id FROM claude_events INDEXED BY idx_events_session_time WHERE session_id = ?1 AND timestamp >= ?2)`).get(talkId, at) as { at: number | null }).at;
  if (last === null) return false;
  if (known.size >= SETTLED_MAX) known.clear();
  known.set(talkId, last);
  return true;
}

const MAIN_TOOL = `session_id = ? AND type = 'tool_call' AND agent_id IS NULL`;

const interruptedToolAt = (db: Database, talkId: string, from: number, to: number): number =>
  (db.query(`SELECT MAX(timestamp) AS at FROM requests INDEXED BY idx_requests_session_type_ts_asc WHERE ${MAIN_TOOL} AND timestamp >= ? AND timestamp < ? AND tool_interrupted = 1`).get(talkId, from, to) as { at: number | null }).at ?? 0;

/** 그 사이에 마지막으로 도구를 시작하거나 말한 때. 없으면 0. */
const lastWorkAt = (db: Database, talkId: string, from: number, to: number): number =>
  (db.query(`SELECT MAX(timestamp) AS at FROM requests INDEXED BY idx_requests_session_type_ts_asc
    WHERE session_id = ? AND type IN ('tool_call', 'response') AND agent_id IS NULL AND timestamp >= ? AND timestamp < ?`).get(talkId, from, to) as { at: number | null }).at ?? 0;

/** 다음 글보다 먼저 시작해 그 뒤에 끝난 도구. 끝나지 않은 것은 멈춘 것일 수 있어 세지 않는다. */
const hasToolAcross = (db: Database, talkId: string, from: number, to: number): boolean =>
  db.query(`SELECT 1 FROM requests INDEXED BY idx_requests_session_type_ts_asc WHERE ${MAIN_TOOL} AND timestamp >= ? AND timestamp < ? AND timestamp + duration_ms >= ?
    AND (event_type IS NULL OR event_type = 'tool') AND COALESCE(tool_interrupted, 0) != 1 LIMIT 1`).get(talkId, from, to, to) !== null;

/** 누가 보냈는지 모르는 글은 내 것으로 본다. 잘못 잇는 것보다 모른다고 하는 것이 낫다. */
function isMine(db: Database, talkId: string, turnId: string): boolean {
  const row = db.query(`SELECT prompt_origin AS origin FROM requests INDEXED BY idx_requests_session_type_turn_ts
    WHERE session_id = ? AND type = 'prompt' AND turn_id = ? ORDER BY timestamp LIMIT 1`).get(talkId, turnId) as { origin: string | null } | null;
  return row !== null && row.origin !== 'auto';
}

/**
 * i 번째 차례가 멈춘 것이 대화 기록 파일에 있나. 멈추면서 보낸 글은 차례를 먼저 열고 멈춤은 그 뒤에 적히므로, 새 차례 안에 적힌
 * 그런 멈춤은 앞 차례의 것이다.
 */
function stoppedIn(db: Database, talkId: string, turns: readonly TurnStart[], i: number, from: number, findStops: FindStops): boolean | null {
  const next = turns[i + 1]?.at ?? Number.MAX_SAFE_INTEGER;
  const { path } = (db.query(`SELECT transcript_path AS path FROM claude_events INDEXED BY idx_events_session_time
    WHERE session_id = ? AND timestamp < ? AND agent_id IS NULL AND transcript_path IS NOT NULL AND transcript_path != '' ORDER BY timestamp DESC LIMIT 1`).get(talkId, next) ?? {}) as { path?: string };
  if (!path) return null;
  const opened = (k: number): boolean => turns[k] !== undefined && isMine(db, talkId, turns[k].turn_id);
  const last = opened(i + 1) ? turns[i + 2]?.at ?? Number.MAX_SAFE_INTEGER : next;
  const found = findStops(path, from, Math.min(last + AFTER_MS, Number.MAX_SAFE_INTEGER));
  return found && found.some(({ at, resent }) => {
    const opensTurn = turns.some((t) => Math.abs(t.at - at) <= AFTER_MS);
    return !resent || opensTurn ? at <= next + AFTER_MS : at > next || i === 0 || !opened(i);
  });
}

/** 그 글 뒤 첫 호출의 끝에 무엇이 실렸나. 그 사이 호출이 없거나 글이 남지 않았으면 null. */
function sentAfter(db: Database, talkId: string, at: number, before: number | undefined): 'working' | 'stopped' | null {
  const id = getFirstMainRequestIdSince(db, talkId, at, before ?? Number.MAX_SAFE_INTEGER);
  const tail = id === null ? [] : readSentTail(db, id);
  const texts = tail.flatMap((p) => (p.type === 'text' && typeof p.text === 'string' ? [p.text] : []));
  if (texts.some((text) => text.startsWith(INTERRUPTED))) return 'stopped';
  return tail.some((p) => p.type === 'tool_result') && texts.some((text) => WHILE_WORKING.test(text)) ? 'working' : null;
}
