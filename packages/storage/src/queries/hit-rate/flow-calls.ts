/**
 * flow-calls — 연계 흐름(5.1 HR4) 입력: 기간 안 Skill·Agent 호출과 부모 호출 ID
 *
 * 책임: 서버 docs-health/flow.ts buildFlow 가 묶음별 호출 순서·부모-자식(child)을 세도록 호출 행을 준다.
 *   이름 = tool_detail(Skill 은 스킬 이름, Agent 는 subagent_type). Agent 는 시작(pre_tool)과 끝(tool) 두 행이 같은
 *   tool_use_id 로 남을 수 있어 tool_use_id 마다 처음 행 하나만 둔다(시작 시각이 순서에 맞다).
 *   부분 인덱스 idx_requests_meta_doc(tool_name IN ('Agent','Skill'))를 타도록 시각 조건은 인덱스를 못 쓰게 둔다
 *   (match-inputs.ts listMatchCalls 와 같은 이유 — 플래너가 시각 인덱스를 고르면 30일 전체 행을 훑는다).
 *
 * listCallBatches: 앞뒤로 사용된 문서가 나란히 부른 것을 가르는 데 쓴다.
 * listFlowTurnInfo: 근거 턴 몇 개의 프로젝트·프롬프트 발췌(GET /api/docs-health/flow/evidence, 메인 스레드 — 화면에 보일 만큼만).
 * 호출자: server hit-rate/service computeDocsHealth(Worker 안), routes/docs-health-flow.ts.
 */
import type { Database } from 'bun:sqlite';
import { BATCH_EVENT } from '../event';
import { indexedBy } from '../first-screen-indexes';
import { ACTIVE_REQUEST_FILTER_SQL } from '../request/read';
import { canonicalProjectNameExpr, projectNameIn } from '../project-alias';
import { decodeText } from '../../payload-codec';
import { getActiveKey } from '../../runtime/encryption';
import { hideSecrets, stripToolNotices } from '@spyglass/types';
import type { HitRateRange } from './events';

export interface FlowCallRow {
  session_id: string;
  turn_id: string;
  kind: 'skill' | 'agent';
  name: string;
  timestamp: number;
  tool_use_id: string | null;
  parent_tool_use_id: string | null;
  /** 부른 쪽. 내 대화면 null. */
  agent_id: string | null;
  /** 끝난 기록이 왔다. 도는 중이거나 멈춘 에이전트는 아니고, 부른 수에도 들지 않는다. */
  done: boolean;
}

/** 기간 안 Skill·Agent 호출. 시간 오름차순, tool_use_id 마다 한 행. */
export function listFlowCalls(db: Database, range: HitRateRange): FlowCallRow[] {
  const conds = ['r.turn_id IS NOT NULL', '+r.timestamp >= ?', '+r.timestamp <= ?'];
  const params: (string | number)[] = [range.fromTs, range.toTs];
  let join = '';
  if (range.project) {
    const m = projectNameIn(db, 's.project_name', range.project);
    conds.push(m.sql);
    params.push(...m.params);
    join = 'JOIN sessions s ON s.id = r.session_id';
  }
  const rows = db
    .query(
      `SELECT r.session_id, r.turn_id, CASE r.tool_name WHEN 'Skill' THEN 'skill' ELSE 'agent' END AS kind,
              r.tool_detail AS name, r.timestamp, r.tool_use_id, r.parent_tool_use_id, r.agent_id,
              r.event_type IS NULL OR r.event_type != 'pre_tool' AS done
       FROM requests r ${join}
       WHERE r.tool_name IN ('Agent', 'Skill') AND r.tool_detail IS NOT NULL AND ${ACTIVE_REQUEST_FILTER_SQL} AND ${conds.join(' AND ')}
       ORDER BY r.timestamp ASC, r.id ASC`,
    )
    .all(...params) as Array<Omit<FlowCallRow, 'done'> & { done: number }>;
  const seen = new Map<string, FlowCallRow>();
  return rows.flatMap((r) => {
    const row = { ...r, done: r.done === 1 };
    const first = r.tool_use_id ? seen.get(r.tool_use_id) : undefined;
    if (first) {
      first.done ||= row.done;
      return [];
    }
    if (r.tool_use_id) seen.set(r.tool_use_id, row);
    return [row];
  });
}

/** 어느 묶음에 들었는지 찾을 부름. */
export type BatchedCall = Pick<FlowCallRow, 'session_id' | 'agent_id' | 'timestamp'> & { tool_use_id: string };

/** 부름이 든 묶음은 바로 다음에 끝난 것이다. 앞 묶음이 늦게 적혀 차례가 바뀌었을 때 더 보는 수. */
const BATCHES_AHEAD = 2;

/**
 * 한 응답에서 함께 부른 것을 가른다: 부름의 tool_use_id → 그것이 든 묶음 이벤트의 번호. 못 찾으면 없다.
 * 시각으로 짐작하지 않고 묶음에 적힌 번호를 본다. 본문을 풀어야 해서, 부름마다 부른 쪽의 바로 뒤 묶음부터 찾으면 멈춘다.
 */
export function listCallBatches(db: Database, calls: ReadonlyArray<BatchedCall>): Map<string, number> {
  const batches = (when: string): string => `SELECT id, payload, payload_algo FROM claude_events ${indexedBy(db, 'idx_events_tool_batch', 'idx_events_session_time')}
    WHERE session_id = ?1 AND event_type = '${BATCH_EVENT}' AND agent_id IS ?2 AND ${when}`;
  const after = db.query(batches(`timestamp >= ?3 ORDER BY timestamp, id LIMIT ${1 + BATCHES_AHEAD}`));
  const before = db.query(batches('timestamp < ?3 ORDER BY timestamp DESC, id DESC LIMIT 1'));
  const key = getActiveKey();
  const idsIn = new Map<number, ReadonlySet<string>>();
  const out = new Map<string, number>();
  for (const c of calls) {
    // 받은 때로 적힌 옛 부름은 제 묶음보다 늦을 수 있어 앞의 것도 하나 본다.
    for (const q of [after, before]) {
      for (const b of q.all(c.session_id, c.agent_id, c.timestamp) as Array<{ id: number; payload: string | null; payload_algo: string | null }>) {
        let ids = idsIn.get(b.id);
        if (!ids) idsIn.set(b.id, ids = toolIdsOf(b.payload, b.payload_algo, key));
        if (!ids.has(c.tool_use_id)) continue;
        out.set(c.tool_use_id, b.id);
        break;
      }
      if (out.has(c.tool_use_id)) break;
    }
  }
  return out;
}

/** 깨졌거나 열쇠가 없는 기록이면 비어 있다. */
function toolIdsOf(payload: string | null, algo: string | null, key: ReturnType<typeof getActiveKey>): ReadonlySet<string> {
  try {
    const { tool_calls } = JSON.parse(decodeText(payload, algo, key) ?? '{}') as { tool_calls?: Array<{ tool_use_id?: string }> };
    return new Set((tool_calls ?? []).flatMap((t) => t.tool_use_id ?? []));
  } catch {
    return new Set();
  }
}

export interface FlowTurnInfo {
  /** 별칭을 푼 프로젝트 이름. 없으면 null. */
  project: string | null;
  /** 그 턴 첫 프롬프트 미리보기에서 도구 알림을 걷은 앞 FLOW_EXCERPT_MAX 자(공백 하나로). 원문이 정리됐거나 못 풀거나 알림뿐이면 null. */
  excerpt: string | null;
}

/** 근거 턴 발췌 길이(계약 — 묶음 사람 프롬프트 앞 120자). */
export const FLOW_EXCERPT_MAX = 120;

/**
 * 근거 턴들의 프로젝트·프롬프트 발췌 — GET /api/docs-health/flow/evidence 가 화면에 보일 몇 개만 한 번에 읽는다.
 * 키는 `${session_id}\u0000${turn_id}`.
 */
export function listFlowTurnInfo(
  db: Database,
  turns: ReadonlyArray<{ session_id: string; turn_id: string }>,
): Map<string, FlowTurnInfo> {
  const out = new Map<string, FlowTurnInfo>();
  if (turns.length === 0) return out;
  const rows = db
    .query(
      `SELECT j.value ->> '$[0]' AS session_id, j.value ->> '$[1]' AS turn_id,
              ${canonicalProjectNameExpr(db, 's.project_name')} AS project,
              (SELECT r.preview FROM requests r WHERE r.session_id = j.value ->> '$[0]' AND r.turn_id = j.value ->> '$[1]' AND r.type = 'prompt'
                ORDER BY r.timestamp, r.id LIMIT 1) AS preview,
              (SELECT r.preview_algo FROM requests r WHERE r.session_id = j.value ->> '$[0]' AND r.turn_id = j.value ->> '$[1]' AND r.type = 'prompt'
                ORDER BY r.timestamp, r.id LIMIT 1) AS preview_algo
       FROM json_each(?) j
       LEFT JOIN sessions s ON s.id = j.value ->> '$[0]'`,
    )
    .all(JSON.stringify(turns.map((t) => [t.session_id, t.turn_id]))) as Array<{
      session_id: string; turn_id: string; project: string | null; preview: string | null; preview_algo: string | null;
    }>;
  const key = getActiveKey();
  for (const r of rows) {
    let text: string | null = null;
    try {
      // 자르기 전에 가린다. 잘린 비밀값은 모양을 알아볼 수 없다.
      const whole = r.preview == null ? null : decodeText(r.preview, r.preview_algo, key);
      text = whole === null ? null : hideSecrets(whole);
    } catch {
      text = null;
    }
    // 도구 알림(Orca 메일 알림)은 사람이 친 말이 아니다 — 걷은 글로 자르고, 알림뿐이면 발췌 없음(기획 1절 조건, 판정 발췌와 같은 규칙).
    const flat = text == null ? '' : stripToolNotices(text).replace(/\s+/g, ' ').trim();
    const chars = Array.from(flat);
    out.set(`${r.session_id}\u0000${r.turn_id}`, {
      project: r.project,
      excerpt: flat === '' ? null : chars.length > FLOW_EXCERPT_MAX ? `${chars.slice(0, FLOW_EXCERPT_MAX).join('')}…` : flat,
    });
  }
  return out;
}
