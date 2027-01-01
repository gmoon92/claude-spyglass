/**
 * 세션의 지금 상태.
 *
 * 끝남(ended) → 소식 끊김(silent, 마지막 기록이 30분을 넘음) → 나를 기다림(waiting) · 쉬는 중(resting) · 도는 중(running) 순으로 맞는 것.
 * 나를 기다림은 에이전트마다 본다 — 주 대화나 하위 에이전트 가운데 하나라도 물은 뒤로 제 기록이 없으면 기다린다. 나머지는 마지막 기록 하나로 정한다.
 * 쉬는 중은 「내 답을 기다림」이 아니다. 다음 일을 기다리는 워커도 들어 있다.
 *
 * 한계
 *  - 허락한 뒤 도구가 끝날 때까지는 새 기록이 없어 기다리는 중으로 남는다.
 *  - 하위 에이전트를 TaskStop 으로 멈추면 끝난 기록이 없어 그 물음이 남는다.
 *  - 허락 창이 뜨는 순간에 친 말이 들어오면 창이 떠 있어도 풀린 것으로 본다.
 */
import type { Database } from 'bun:sqlite';
import { projectAliasNumbers } from './alias-numbers';
import { canonicalProjectNameExpr } from './project-alias';
import { LIVE_STALE_THRESHOLD_MS } from './session';

export type LastRecord = 'waiting' | 'resting' | 'running';
export type SessionState = 'ended' | 'silent' | LastRecord;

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
/** 허락 알림은 물음(PermissionRequest)을 뒤따를 뿐이고, 누가 물었는지도 없다. */
const WORK_SQL = (notWork: readonly string[]): string => `event_type NOT IN (${sqlList(notWork)}) AND notification_type IS NOT 'permission_prompt'`;

/** 상태가 시작된 때를 찾느라 거슬러 볼 이벤트 수 — 답과 알림이 짝을 이룬다. */
const LOOK_BACK = 6;

interface EventRow { event_type: string; notification_type: string | null; timestamp: number }

const isRest = (e: EventRow): boolean => ['Stop', 'StopFailure', 'TeammateIdle'].includes(e.event_type) || e.notification_type === 'idle_prompt';

/**
 * 세션마다 아직 답하지 않은 물음 가운데 가장 먼저 물은 때. 에이전트마다 제 마지막 기록보다 뒤에 물은 것만 남는다.
 * 끝난 하위 에이전트와 닫은 창의 물음, 내가 다음 말을 한 뒤의 물음은 뺀다 — 허락 창이 떠 있는 동안에는 말을 칠 수 없다.
 */
function pendingAsks(db: Database, { now, activeSince, sessionIds }: { now: number; activeSince: number; sessionIds: ReadonlySet<string> }): Map<string, number> {
  const asks = db.query(`
    SELECT session_id AS id, COALESCE(agent_id, '') AS agent, timestamp AS at FROM claude_events
     WHERE event_type = 'PermissionRequest' AND timestamp >= ? AND timestamp <= ? ORDER BY timestamp
  `).all(activeSince, now) as Array<{ id: string; agent: string; at: number }>;
  const movedOn = db.query(`
    SELECT 1 FROM claude_events
     WHERE session_id = ?1 AND timestamp > ?3 AND timestamp <= ?4 AND (
       (event_type = 'SessionEnd' AND ?2 <> '')
       OR (COALESCE(agent_id, '') = ?2 AND event_type <> 'PermissionRequest' AND ${WORK_SQL(NOT_WORK.filter((t) => t !== 'SubagentStop'))})
     )
    UNION ALL
    SELECT 1 FROM requests
     WHERE session_id = ?1 AND timestamp > ?3 AND timestamp <= ?4 AND source IS NOT 'subagent-transcript' AND (
       (type = 'tool_call' AND COALESCE(agent_id, '') = ?2)
       OR (type = 'prompt' AND (?2 = '' OR prompt_origin = 'human'))
     )
    LIMIT 1
  `);
  const first = new Map<string, number>();
  for (const { id, agent, at } of asks) {
    if (sessionIds.has(id) && !first.has(id) && !movedOn.get(id, agent, at, now)) first.set(id, at);
  }
  return first;
}

/** activeSince 뒤에 기록이 있는 세션의 상태. now 뒤의 기록은 보지 않는다. sessionIds 를 주면 그 세션만 읽는다. */
export function listSessionStates(
  db: Database, { now, activeSince, sessionIds }: { now: number; activeSince: number; sessionIds?: readonly string[] },
): SessionStateRow[] {
  // 세션마다 마지막 시각만 색인에서 먼저 보고, 남은 세션만 행을 읽는다.
  const sessions = db.query(`
    SELECT * FROM (
      SELECT s.id, ${canonicalProjectNameExpr(db, 's.project_name')} AS project, s.hub_role AS hubRole, s.ended_at AS endedAt,
             MAX(COALESCE((SELECT MAX(timestamp) FROM claude_events WHERE session_id = s.id AND timestamp <= ?1), 0),
                 COALESCE((SELECT MAX(timestamp) FROM requests WHERE session_id = s.id AND timestamp <= ?1), 0)) AS seenAt
        FROM sessions s ${sessionIds ? 'WHERE s.id IN (SELECT value FROM json_each(?3))' : ''}
    ) WHERE seenAt > 0 AND seenAt >= ?2
  `).all(now, activeSince, ...(sessionIds ? [JSON.stringify(sessionIds)] : [])) as Array<{ id: string; project: string; hubRole: string | null; endedAt: number | null }>;
  const events = db.query(`
    SELECT event_type, notification_type, timestamp FROM claude_events
     WHERE session_id = ? AND timestamp <= ? AND ${WORK_SQL(NOT_WORK)}
     ORDER BY timestamp DESC, id DESC LIMIT ${LOOK_BACK}
  `);
  // 답(response)은 뺀다 — 답을 마친 것은 Stop 이 말한다.
  const lastRequest = db.query(`
    SELECT timestamp FROM requests WHERE session_id = ? AND timestamp <= ? AND type IN ('prompt', 'tool_call')
     ORDER BY timestamp DESC LIMIT 1
  `);

  const asked = pendingAsks(db, { now, activeSince, sessionIds: new Set(sessions.map((s) => s.id)) });
  const aliasNumbers = projectAliasNumbers(db);

  return sessions.flatMap(({ id, project, hubRole, endedAt }) => {
    const recent = events.all(id, now) as EventRow[];
    const requestAt = (lastRequest.get(id, now) as { timestamp: number } | null)?.timestamp ?? 0;
    const lastAt = Math.max(recent[0]?.timestamp ?? 0, requestAt);
    if (lastAt < activeSince || lastAt === 0) return [];

    let last: LastRecord = 'running';
    let startedAt = lastAt;
    const askedAt = asked.get(id);
    if (askedAt !== undefined) {
      last = 'waiting';
      startedAt = askedAt;
    } else if (recent[0] && recent[0].timestamp >= requestAt && isRest(recent[0])) {
      last = 'resting';
      for (const e of recent) {
        if (!isRest(e) || e.timestamp < requestAt) break;
        startedAt = e.timestamp;
      }
    }
    // 같은 대화를 연 다른 창이 남아 있으면 닫은 뒤에도 기록이 이어진다.
    const ended = endedAt !== null && endedAt <= now && lastAt <= endedAt;
    const state = ended ? 'ended' : now - lastAt > LIVE_STALE_THRESHOLD_MS ? 'silent' : last;
    return [{ id, project, projectAliasNo: aliasNumbers.get(project) ?? null, hubRole, state, last, startedAt }];
  });
}
