/**
 * 세션의 지금 상태 — 기록만 보고 아는 것. 화면에 보일 상태는 이것에 이어진 실패를 더해 now.ts 의 shownStates 가 정한다.
 *
 * 끝남(ended) → 소식 끊김(silent, 마지막 기록이 30분을 넘었거나 하던 창을 닫고 다시 열기만 함) → 나를 기다림(waiting) · 쉬는 중(resting) · 도는 중(running) 순으로 맞는 것.
 * 답하지 않은 물음만 하루를 기다린다 — 점심을 먹고 와도 물음은 창에 그대로 떠 있다. 하루가 지난 물음은 대화가 멈춰 있을 때만 남는다.
 * 나를 기다림은 에이전트마다 본다 — 주 대화나 하위 에이전트 가운데 하나라도 물은 뒤로 제 기록이 없으면 기다린다. 나머지는 마지막 기록 하나로 정한다.
 * 쉬는 중은 「내 답을 기다림」이 아니다. 다음 일을 기다리는 워커도 들어 있다.
 *
 * 한계
 *  - 허락한 뒤 도구가 끝날 때까지는 새 기록이 없어 기다리는 중으로 남는다.
 *  - 하위 에이전트를 TaskStop 으로 멈추면 끝난 기록이 없어 그 물음이 남는다.
 *  - 허락 창이 뜨는 순간에 친 말이 들어오면 창이 떠 있어도 풀린 것으로 본다.
 *  - 닫은 기록 없이 꺼진 창은 아직 열린 것으로 센다. 그 뒤에 창을 닫고 이어 열면 없어진 물음이 남는다.
 */
import type { Database } from 'bun:sqlite';
import { projectAliasNumbers } from './alias-numbers';
import { getEventsByTypesInRange, parsePayload, type ClaudeEvent } from './event';
import { hasIndex, indexedBy } from './first-screen-indexes';
import { canonicalProjectNameExpr } from './project-alias';
import { LIVE_STALE_THRESHOLD_MS } from './session';

/** 답하지 않은 물음을 기다리는 것으로 보는 시간. 그 뒤는 「하다 만 일」(now-left.ts)이 잇는다. */
export const ASK_WAIT_MS = 24 * 60 * 60_000;

export type LastRecord = 'waiting' | 'resting' | 'running';
export type SessionState = 'ended' | 'silent' | LastRecord;

export interface PendingAsk {
  at: number;
  /** 물은 도구 호출(requests.id). 못 찾으면 null. */
  callId: string | null;
}

export interface SessionStateRow {
  id: string;
  project: string;
  projectAliasNo: number | null;
  hubRole: string | null;
  state: SessionState;
  /** 마지막 기록의 종류 — 소식이 끊긴 세션이 무엇을 하다 멈췄는지. */
  last: LastRecord;
  /** 이 상태가 시작된 때. 뒤따르는 알림이 아니라 물은 때·답을 마친 때다. */
  startedAt: number;
  /** 마지막 기록의 때. */
  lastAt: number;
  /** 답하지 않은 물음, 먼저 물은 것부터. */
  asks: PendingAsk[];
}

/**
 * 상태를 바꾸지 않는 이벤트. SubagentStop 은 답을 마친(Stop) 바로 뒤에 자주 와서, 세면 쉬는 세션이 1분 동안 도는 것으로 보인다.
 * 창을 열고 닫거나 압축하는 것도 일이 아니다 — 세면 이어 열기만 한 대화가 30분 동안 도는 것으로 보인다.
 */
const NOT_WORK = [
  'MessageDisplay', 'ConfigChange', 'CwdChanged', 'InstructionsLoaded', 'TaskCreated', 'TaskCompleted', 'SubagentStop',
  'SessionStart', 'SessionEnd', 'PreCompact', 'PostCompact',
];
const sqlList = (types: readonly string[]): string => types.map((t) => `'${t}'`).join(', ');
/** 알림의 종류. 이 칸은 큰 payload 뒤에 있어, 알림이 아닌 행에서는 읽지 않는다 — 읽으면 행마다 payload 를 지나간다. */
const NOTE_SQL = "CASE event_type WHEN 'Notification' THEN notification_type END";
/** 허락 알림은 물음(PermissionRequest)을 뒤따를 뿐이고, 누가 물었는지도 없다. */
const WORK_SQL = (notWork: readonly string[]): string => `event_type NOT IN (${sqlList(notWork)}) AND ${NOTE_SQL} IS NOT 'permission_prompt'`;

/** 상태가 시작된 때를 찾느라 거슬러 볼 이벤트 수 — 답과 알림이 짝을 이룬다. */
const LOOK_BACK = 6;

interface EventRow { event_type: string; notification_type: string | null; timestamp: number }

const isRest = (e: EventRow): boolean => ['Stop', 'StopFailure', 'TeammateIdle'].includes(e.event_type) || e.notification_type === 'idle_prompt';

/** 나란히 부른 호출들은 이 안에 잇달아 적힌다. 이보다 뒤에 시작한 호출은 앞의 것이 끝난 뒤의 것으로 본다. */
const SIDE_BY_SIDE_MS = 3_000;
/** 물음과 그 호출의 기록이 떨어질 수 있는 시간. */
const ASKED_CALL_MS = 60_000;

/** 그때 뒤로 그 에이전트가 다른 일로 넘어갔는가. 나란히 부른 다른 호출이 시작하거나 실패한 것은 넘어간 것이 아니다. */
export function movedOnReader(db: Database): (call: { sessionId: string; agent: string; at: number; now: number }) => boolean {
  const query = db.query(`
    SELECT 1 FROM claude_events ${indexedBy(db, 'idx_events_session_recent', 'idx_events_session_time')}
     WHERE session_id = ?1 AND timestamp > ?3 AND timestamp <= ?4 AND (
       (event_type = 'SessionEnd' AND ?2 <> '')
       OR (COALESCE(agent_id, '') = ?2 AND event_type NOT IN ('PermissionRequest', 'PostToolUseFailure')
           AND ${WORK_SQL(NOT_WORK.filter((t) => t !== 'SubagentStop'))})
     )
    UNION ALL
    SELECT 1 FROM requests ${indexedBy(db, 'idx_requests_session_time_type', 'idx_requests_session_timestamp')}
     WHERE session_id = ?1 AND timestamp > ?3 AND timestamp <= ?4 AND source IS NOT 'subagent-transcript' AND (
       (type = 'tool_call' AND COALESCE(agent_id, '') = ?2 AND timestamp > ?3 + ${SIDE_BY_SIDE_MS})
       OR (type = 'prompt' AND (?2 = '' OR prompt_origin = 'human'))
     )
    LIMIT 1
  `);
  return ({ sessionId, agent, at, now }) => query.get(sessionId, agent, at, now) !== null;
}

/**
 * 그때 뒤로, 하나뿐이던 창을 닫고 다시 열었는가. 그랬으면 그때 묻거나 하던 일은 없어졌다.
 * 다른 창이 열려 있었으면 그 창의 일일 수 있어 아니라고 본다.
 */
function reopenedSince(db: Database, { sessionId, at, now }: { sessionId: string; at: number; now: number }): boolean {
  const windows = getEventsByTypesInRange(db, { eventTypes: ['SessionStart', 'SessionEnd'], sessionId, toTs: now, rareInSession: true, limit: 500 })
    .filter((e) => e.source !== 'compact').reverse();
  let open = 0;
  let closed = false;
  for (const e of windows) {
    if (e.event_type === 'SessionStart') {
      if (closed) return true;
      open += 1;
    } else {
      closed = e.timestamp > at && open <= 1;
      open = Math.max(0, open - 1);
    }
  }
  return false;
}

interface AskEvent { tool_name?: string; tool_input?: Record<string, unknown> }
interface AskedCall { id: string; useId: string | null; detail: string | null; done: number }

/**
 * 세션마다 아직 답하지 않은 물음, 먼저 물은 것부터. 물은 호출이 끝나거나 그 에이전트가 다른 일로 넘어가면 풀린 것이다.
 * 거절한 호출은 끝난 기록이 없어 넘어간 것으로만 안다.
 * 끝난 하위 에이전트와 닫은 창의 물음, 내가 다음 말을 한 뒤의 물음은 뺀다 — 허락 창이 떠 있는 동안에는 말을 칠 수 없다.
 */
function pendingAsks(db: Database, { now, activeSince, sessionIds }: { now: number; activeSince: number; sessionIds: ReadonlySet<string> }): Map<string, PendingAsk[]> {
  const asks = db.query(`
    SELECT session_id AS id, COALESCE(agent_id, '') AS agent, timestamp AS at FROM claude_events INDEXED BY idx_events_type_time
     WHERE event_type = 'PermissionRequest' AND timestamp >= ? AND timestamp <= ? ORDER BY timestamp
  `).all(activeSince, now) as Array<{ id: string; agent: string; at: number }>;
  const movedOn = movedOnReader(db);
  const calls = db.query(`
    SELECT id, tool_use_id AS useId, tool_detail AS detail, event_type IS NOT 'pre_tool' AS done FROM requests ${indexedBy(db, 'idx_requests_tool_runs', 'idx_requests_session_type_ts_asc')}
     WHERE session_id = ? AND type = 'tool_call' AND COALESCE(agent_id, '') = ? AND tool_name = ? AND timestamp BETWEEN ? AND ?
     ORDER BY timestamp DESC LIMIT 20
  `);
  const eventsOf = (type: string, sessionId: string, fromTs: number, toTs: number): ClaudeEvent[] =>
    getEventsByTypesInRange(db, { eventTypes: [type], sessionId, fromTs, toTs, rareInSession: true, limit: 200 });

  const pending = new Map<string, PendingAsk[]>();
  for (const { id, agent, at } of asks) {
    if (!sessionIds.has(id) || movedOn({ sessionId: id, agent, at, now }) || reopenedSince(db, { sessionId: id, at, now })) continue;
    const event = eventsOf('PermissionRequest', id, at, at).find((e) => (e.agent_id ?? '') === agent);
    const { tool_name: tool = '', tool_input: input = {} } = (event ? parsePayload(event.payload) : {}) as AskEvent;
    const near = calls.all(id, agent, tool, at - ASKED_CALL_MS, at) as AskedCall[];
    const texts = Object.values(input).filter((v) => typeof v === 'string');
    const call = near.find((c) => c.detail && texts.some((v) => v.includes(c.detail!))) ?? near[0];
    if (call?.done) continue;
    const failed = eventsOf('PostToolUseFailure', id, at, now)
      .some((e) => (e.agent_id ?? '') === agent && (!call || (parsePayload(e.payload) as { tool_use_id?: string }).tool_use_id === call.useId));
    if (!failed) pending.set(id, [...(pending.get(id) ?? []), { at, callId: call?.id ?? null }]);
  }
  return pending;
}

/** 그 사이에 기록이 있는 내 대화. 맡긴 대화를 뺀 것이라, 하루치 행을 읽기 전에 이것으로 좁힌다. */
export function myTalksBetween(db: Database, from: number, to: number): string[] {
  return (db.query(`
    SELECT s.id FROM sessions s WHERE s.hub_role IS NOT 'worker' AND (
      EXISTS (SELECT 1 FROM requests INDEXED BY idx_requests_session_timestamp WHERE session_id = s.id AND timestamp >= ?1 AND timestamp <= ?2)
      OR EXISTS (SELECT 1 FROM claude_events INDEXED BY idx_events_session_time WHERE session_id = s.id AND timestamp >= ?1 AND timestamp <= ?2))
  `).all(from, to) as Array<{ id: string }>).map((s) => s.id);
}

/** activeSince 뒤에 기록이 있거나 나를 기다리는 세션의 상태. now 뒤의 기록은 보지 않는다. sessionIds 를 주면 그 세션만 읽는다. */
export function listSessionStates(
  db: Database, { now, activeSince, sessionIds }: { now: number; activeSince: number; sessionIds?: readonly string[] },
): SessionStateRow[] {
  // 세션마다 마지막 시각만 색인에서 먼저 보고, 남은 세션만 행을 읽는다.
  const askedSince = Math.min(activeSince, now - ASK_WAIT_MS);
  const seen = db.query(`
    SELECT * FROM (
      SELECT s.id, ${canonicalProjectNameExpr(db, 's.project_name')} AS project, s.hub_role AS hubRole, s.ended_at AS endedAt,
             MAX(COALESCE((SELECT MAX(timestamp) FROM claude_events ${indexedBy(db, 'idx_events_session_recent', 'idx_events_session_time')} WHERE session_id = s.id AND timestamp <= ?1), 0),
                 COALESCE((SELECT MAX(timestamp) FROM requests ${indexedBy(db, 'idx_requests_session_time_type', 'idx_requests_session_timestamp')} WHERE session_id = s.id AND timestamp <= ?1), 0)) AS seenAt
        FROM sessions s ${sessionIds ? 'WHERE s.id IN (SELECT value FROM json_each(?3))' : ''}
    ) WHERE seenAt > 0 AND seenAt >= ?2
  `).all(now, askedSince, ...(sessionIds ? [JSON.stringify(sessionIds)] : [])) as Array<{ id: string; project: string; hubRole: string | null; endedAt: number | null; seenAt: number }>;
  const events = db.query(`
    SELECT event_type, ${NOTE_SQL} AS notification_type, timestamp FROM claude_events ${indexedBy(db, 'idx_events_session_recent', 'idx_events_session_time')}
     WHERE session_id = ? AND timestamp <= ? AND ${WORK_SQL(NOT_WORK)}
     ORDER BY timestamp DESC, id DESC LIMIT ${LOOK_BACK}
  `);
  // 답(response)은 뺀다 — 답을 마친 것은 Stop 이 말한다.
  const lastOf = (type: string): string => `SELECT MAX(timestamp) AS at FROM requests INDEXED BY idx_requests_session_type_ts_asc WHERE session_id = ?1 AND type = '${type}' AND timestamp <= ?2`;
  const lastRequest = db.query(hasIndex(db, 'idx_requests_session_time_type')
    ? "SELECT COALESCE(MAX(timestamp), 0) AS at FROM (SELECT timestamp FROM requests INDEXED BY idx_requests_session_time_type WHERE session_id = ?1 AND timestamp <= ?2 AND type IN ('prompt', 'tool_call') ORDER BY timestamp DESC LIMIT 1)"
    : `SELECT COALESCE(MAX(at), 0) AS at FROM (${lastOf('prompt')} UNION ALL ${lastOf('tool_call')})`);

  const asked = pendingAsks(db, { now, activeSince: askedSince, sessionIds: new Set(seen.map((s) => s.id)) });
  const sessions = seen.filter((s) => s.seenAt >= activeSince || asked.has(s.id));
  const aliasNumbers = projectAliasNumbers(db);

  return sessions.flatMap(({ id, project, hubRole, endedAt }) => {
    const recent = events.all(id, now) as EventRow[];
    const requestAt = (lastRequest.get(id, now) as { at: number }).at;
    const lastAt = Math.max(recent[0]?.timestamp ?? 0, requestAt);
    const quiet = now - lastAt > LIVE_STALE_THRESHOLD_MS;
    const unanswered = asked.get(id) ?? [];
    const waiting = unanswered.filter((a) => now - a.at <= ASK_WAIT_MS);
    const asks = waiting.length > 0 ? waiting : quiet ? unanswered : [];
    if (lastAt === 0 || (lastAt < activeSince && waiting.length === 0)) return [];

    let last: LastRecord = 'running';
    let startedAt = lastAt;
    if (asks.length > 0) {
      last = 'waiting';
      startedAt = asks[0].at;
    } else if (recent[0] && recent[0].timestamp >= requestAt && isRest(recent[0])) {
      last = 'resting';
      for (const e of recent) {
        if (!isRest(e) || e.timestamp < requestAt) break;
        startedAt = e.timestamp;
      }
    }
    // 같은 대화를 연 다른 창이 남아 있으면 닫은 뒤에도 기록이 이어진다.
    const ended = endedAt !== null && endedAt <= now && lastAt <= endedAt;
    const silent = (quiet && waiting.length === 0) || (last === 'running' && reopenedSince(db, { sessionId: id, at: lastAt, now }));
    const state = ended ? 'ended' : silent ? 'silent' : last;
    return [{ id, project, projectAliasNo: aliasNumbers.get(project) ?? null, hubRole, state, last, startedAt, lastAt, asks }];
  });
}
