/**
 * 갈라 실행된(forked) 스킬을 부른 것(forked_skill_calls, Migration 106). requests 에 없어 문서의 부른 수를 읽는 곳이 따로 더한다.
 *
 * 걸린 시간, 토큰, 도구 횟수, 오류율에는 더하지 않는다. 뒤 차례에 글이 실려 있었다는 근거로도 쓰지 않는다.
 * 적는 쪽: server hook/forked-skills.ts
 */
import type { Database } from 'bun:sqlite';
import { BATCH_EVENT } from './event';
import { projectNameIn } from './project-alias';

export interface ForkedCall {
  session_id: string;
  turn_id: string | null;
  project_name: string | null;
  /** 결과가 온 때(ms). */
  called_at: number;
  name: string;
}

export interface ForkedSpan extends ForkedCall {
  tool_use_id: string;
  /** 부른 쪽. 내 대화면 null. */
  agent_id: string | null;
  after: number | null;
}

export interface ForkedCallFilter {
  fromTs?: number;
  toTs?: number;
  /** null 은 프로젝트를 모르는 대화만. */
  project?: string | null;
  sessionId?: string;
  name?: string;
}

/** 대화가 정리됐으면 부를 때 적어 둔 것. */
const PROJECT = 'COALESCE(s.project_name, f.project_name)';

/** requests 에서 세지 않는 것만 고르는 FROM 과 WHERE. 별칭은 f(부른 것)와 s(대화)다. */
export function forkedCallsSql(db: Database, { fromTs, toTs, project, sessionId, name }: ForkedCallFilter = {}): { sql: string; params: Array<string | number> } {
  const where = ['f.in_requests = 0'];
  const params: Array<string | number> = [];
  const add = (cond: string, ...values: Array<string | number>): void => { where.push(cond); params.push(...values); };
  if (fromTs !== undefined) add('f.called_at >= ?', fromTs);
  if (toTs !== undefined) add('f.called_at <= ?', toTs);
  if (sessionId) add('f.session_id = ?', sessionId);
  if (name) add('f.name = ?', name);
  if (project) {
    const m = projectNameIn(db, PROJECT, project);
    add(m.sql, ...m.params);
  } else if (project === null) add(`COALESCE(${PROJECT}, '') = ''`);
  return { sql: `FROM forked_skill_calls f LEFT JOIN sessions s ON s.id = f.session_id WHERE ${where.join(' AND ')}`, params };
}

/** 부른 대화의 프로젝트. 모르면 ''. */
export function listForkedProjects(db: Database, filter: ForkedCallFilter): string[] {
  const { sql, params } = forkedCallsSql(db, filter);
  return (db.query(`SELECT DISTINCT COALESCE(${PROJECT}, '') AS project ${sql}`).all(...params) as Array<{ project: string }>).map((r) => r.project);
}

export function listForkedCalls(db: Database, filter: ForkedCallFilter = {}): ForkedCall[] {
  const { sql, params } = forkedCallsSql(db, filter);
  return db.query(`SELECT f.session_id, f.turn_id, f.project_name, f.called_at, f.name ${sql} ORDER BY f.called_at`).all(...params) as ForkedCall[];
}

/**
 * 부른 때는 after 와 called_at 사이다. after 는 부른 쪽(내 대화나 그 안의 에이전트)의 바로 앞 묶음이 끝난 때이고, 없으면 null.
 * 부른 쪽은 그 스킬이 든 묶음의 agent_id 로 안다. 갈라 도는 동안 그 안에서 끝난 묶음은 agent_id 가 다르다.
 */
export function listForkedSpans(db: Database, filter: ForkedCallFilter): ForkedSpan[] {
  const { sql, params } = forkedCallsSql(db, filter);
  const caller = `(SELECT b.agent_id FROM claude_events b INDEXED BY idx_events_session_time
    WHERE b.session_id = f.session_id AND b.timestamp = f.called_at AND b.event_type = '${BATCH_EVENT}' LIMIT 1)`;
  return db.query(`SELECT f.session_id, f.turn_id, f.project_name, f.called_at, f.name, f.tool_use_id, ${caller} AS agent_id,
      (SELECT e.timestamp FROM claude_events e INDEXED BY idx_events_session_time
        WHERE e.session_id = f.session_id AND e.timestamp < f.called_at AND e.event_type = '${BATCH_EVENT}'
          AND e.agent_id IS ${caller}
        ORDER BY e.timestamp DESC LIMIT 1) AS after
    ${sql} ORDER BY f.called_at`).all(...params) as ForkedSpan[];
}

/** 이미 있거나 requests 에서 센 번호면 적지 않는다. 그 조건은 073 이 calls 를 올리는 조건과 같다. */
export function addForkedCall(db: Database, c: Omit<ForkedCall, 'project_name'> & { tool_use_id: string }): boolean {
  return db.query(`INSERT OR IGNORE INTO forked_skill_calls (tool_use_id, session_id, turn_id, project_name, called_at, name)
    SELECT ?1, ?2, ?3, (SELECT project_name FROM sessions WHERE id = ?2), ?4, ?5
    WHERE NOT EXISTS (SELECT 1 FROM requests WHERE tool_use_id = ?1 AND tool_name IN ('Skill', 'Agent') AND tool_detail IS NOT NULL
      AND (event_type IS NULL OR event_type != 'pre_tool'))`).run(c.tool_use_id, c.session_id, c.turn_id, c.called_at, c.name).changes > 0;
}

/** 그 도구 호출이 든 차례. */
export function getToolUseTurn(db: Database, sessionId: string, toolUseId: string): string | null {
  const row = db.query('SELECT turn_id FROM requests WHERE tool_use_id = ? AND +session_id = ? AND turn_id IS NOT NULL LIMIT 1').get(toolUseId, sessionId) as { turn_id: string } | null;
  return row?.turn_id ?? null;
}

/** 저장된 묶음 이벤트. 본문은 눌러 담은 그대로다. */
export interface BatchRow { id: number; session_id: string; timestamp: number; payload: string | null; payload_algo: string | null }

/** after 다음에 저장된 묶음을 오래된 것부터 rows 개. 때가 같은 것이 있어 번호까지 본다. */
export const listBatchesAfter = (db: Database, after: { ts: number; id: number }, rows: number): BatchRow[] =>
  db.query(`SELECT id, session_id, timestamp, payload, payload_algo FROM claude_events INDEXED BY idx_events_type_time
    WHERE event_type = ? AND (timestamp, id) > (?, ?) ORDER BY timestamp, id LIMIT ?`).all(BATCH_EVENT, after.ts, after.id, rows) as BatchRow[];
