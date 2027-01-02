/**
 * flow-calls — 연계 흐름(5.1 HR4) 입력: 기간 안 Skill·Agent 호출과 부모 호출 ID
 *
 * 책임: 서버 docs-health/flow.ts buildFlow 가 묶음별 호출 순서·부모-자식(child)을 세도록 호출 행을 준다.
 *   이름 = tool_detail(Skill 은 스킬 이름, Agent 는 subagent_type). Agent 는 시작(pre_tool)과 끝(tool) 두 행이 같은
 *   tool_use_id 로 남을 수 있어 tool_use_id 마다 처음 행 하나만 둔다(시작 시각이 순서에 맞다).
 *   부분 인덱스 idx_requests_meta_doc(tool_name IN ('Agent','Skill'))를 타도록 시각 조건은 인덱스를 못 쓰게 둔다
 *   (match-inputs.ts listMatchCalls 와 같은 이유 — 플래너가 시각 인덱스를 고르면 30일 전체 행을 훑는다).
 *
 * listFlowTurnInfo: 근거 턴 몇 개의 프로젝트·프롬프트 발췌(GET /api/docs-health/flow/evidence, 메인 스레드 — 화면에 보일 만큼만).
 * 호출자: server hit-rate/service computeDocsHealth(Worker 안), routes/docs-health-flow.ts.
 */
import type { Database } from 'bun:sqlite';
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
              r.tool_detail AS name, r.timestamp, r.tool_use_id, r.parent_tool_use_id,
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
