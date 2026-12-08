/**
 * 도구 실패 집계 — 오류율·도구별 오류 수의 단일 출처.
 *
 * @description
 *   책임:
 *    - 실제 도구 실패를 센다. 실패한 호출은 PostToolUse 가 오지 않아 requests 에 완료 행이 없고,
 *      claude_events 의 PostToolUseFailure 이벤트로만 남는다(server hook/persist.ts 참조).
 *    - 사용자 중단(is_interrupt=true)은 사용자의 선택이지 도구 오류가 아니라 제외한다.
 *    - 예전 판정(tool_detail 에 'error' 글자 포함)은 도구 *입력*(명령·경로)을 보는 것이라
 *      `grep error` 같은 명령을 오류로, 진짜 실패를 0 으로 셌다. 그 판정을 대체한다.
 *
 *   의존성: queries/event.ts getEventsByTypesInRange(압축 payload 복호 + archive 병합), project-alias.
 *
 *   호출 흐름:
 *    - aggregate-strip.ts getStripStats → 대시보드 상단 '오류율'(실패 ÷ (완료 + 실패))
 *    - aggregate-tool.ts getToolStats / getSessionToolStats / getProjectToolStats → 도구별 error_count
 *
 *   도구 라벨은 aggregate-tool.ts 의 PROJECT_TOOL_LABEL_EXPR 과 같은 규칙(Agent(<subagent_type>),
 *   Skill(<skill>))을 payload 의 tool_input 으로 재현한다.
 */

import type { Database } from 'bun:sqlite';
import { getEventsByTypesInRange } from '../event';
import { projectNameIn } from '../project-alias';

/** 한 번에 읽는 실패 이벤트 상한(friction 의 FRICTION_MAX_LIMIT 과 같은 값). */
export const TOOL_FAILURE_SCAN_LIMIT = 20_000;

/** 실패 1건 — 집계 입력. */
export interface ToolFailure {
  session_id: string;
  /** raw tool_name (Agent·Skill 포함 원본). */
  tool_name: string;
  /** 프로젝트 도구 탭 라벨(Agent(<type>)·Skill(<name>) 세분화). */
  label: string;
}

export interface ToolFailureFilter {
  fromTs?: number;
  toTs?: number;
  sessionId?: string;
  /** 프로젝트(별칭 포함). null/undefined 면 전체. */
  projectName?: string | null;
}

interface FailurePayload {
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  is_interrupt?: boolean;
}

function parsePayload(payload: string): FailurePayload {
  try {
    const p = JSON.parse(payload);
    return p && typeof p === 'object' ? (p as FailurePayload) : {};
  } catch {
    return {};
  }
}

/** PROJECT_TOOL_LABEL_EXPR(aggregate-tool.ts) 의 JS 미러. */
function toolLabel(toolName: string, input: Record<string, unknown> | undefined): string {
  if (toolName === 'Agent') {
    const t = input?.subagent_type;
    if (typeof t === 'string' && t !== '') return `Agent(${t})`;
  }
  if (toolName === 'Skill') {
    const s = input?.skill;
    if (typeof s === 'string' && s !== '') return `Skill(${s.slice(0, 80)})`;
  }
  return toolName;
}

/**
 * 기간·세션·프로젝트로 거른 도구 실패 목록(사용자 중단 제외).
 */
export function getToolFailures(db: Database, f: ToolFailureFilter = {}): ToolFailure[] {
  const events = getEventsByTypesInRange(db, {
    eventTypes: ['PostToolUseFailure'],
    fromTs: f.fromTs,
    toTs: f.toTs,
    sessionId: f.sessionId,
    limit: TOOL_FAILURE_SCAN_LIMIT,
  });

  let allowed: Set<string> | null = null;
  if (f.projectName != null) {
    const m = projectNameIn(db, 'project_name', f.projectName);
    const rows = db.query(`SELECT id FROM sessions WHERE ${m.sql}`).all(...(m.params as [])) as Array<{ id: string }>;
    allowed = new Set(rows.map((r) => r.id));
  }

  const out: ToolFailure[] = [];
  for (const e of events) {
    if (allowed && !allowed.has(e.session_id)) continue;
    const p = parsePayload(e.payload);
    if (p.is_interrupt === true) continue;
    const tool = p.tool_name || 'unknown';
    out.push({ session_id: e.session_id, tool_name: tool, label: toolLabel(tool, p.tool_input) });
  }
  return out;
}

/** 실패 목록 → 키별 건수. */
export function countFailuresBy(
  failures: ToolFailure[],
  key: 'tool_name' | 'label',
): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of failures) m.set(f[key], (m.get(f[key]) ?? 0) + 1);
  return m;
}
