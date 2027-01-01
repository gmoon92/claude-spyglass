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
 *    - tool-hours.ts → 시간마다 센 수(tool_runs_by_hour.failures). 세션을 묻지 않는 화면은 이 수를 읽는다 —
 *      payload 를 읽으면 파일 캐시가 비었을 때 30일에 0.27초가 들었다.
 */

import type { Database } from 'bun:sqlite';
import { getEventsByTypesInRange } from '../event';
import { projectNameIn } from '../project-alias';

/**
 * 한 번에 읽는 실패 이벤트 수(페이지 크기, friction 의 FRICTION_MAX_LIMIT 과 같은 값).
 * 상한이 아니다 — 페이지를 이어 읽어 끝까지 센다. 예전에는 이 값에서 말없이 잘라 오류율·도구별 오류 수가
 * 실제보다 작게 나올 수 있었다(661ca39). 페이지로 나누는 까닭은 복호한 payload 를 한꺼번에 들고 있지 않기 위해서다.
 */
export const TOOL_FAILURE_SCAN_LIMIT = 20_000;

/** 실패 1건 — 집계 입력. */
export interface ToolFailure {
  at: number;
  session_id: string;
  /** raw tool_name (Agent·Skill 포함 원본). */
  tool_name: string;
  /** Agent 의 종류, Skill 의 이름. 그 밖의 도구와 모르는 것은 ''. */
  tool_detail: string;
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

/** tool_calls.tool_detail 과 같은 값을 payload 의 tool_input 에서 뽑는다. */
function toolDetail(toolName: string, input: Record<string, unknown> | undefined): string {
  if (toolName === 'Agent' && typeof input?.subagent_type === 'string') return input.subagent_type;
  if (toolName === 'Skill' && typeof input?.skill === 'string') return input.skill.slice(0, 80);
  return '';
}

/** 도구 탭의 행 이름 — aggregate-tool.ts 의 PROJECT_TOOL_LABEL_EXPR 과 같은 규칙. */
export function toolLabel(toolName: string, toolDetail: string): string {
  return (toolName === 'Agent' || toolName === 'Skill') && toolDetail !== '' ? `${toolName}(${toolDetail})` : toolName;
}

/**
 * 기간·세션·프로젝트로 거른 도구 실패 목록(사용자 중단 제외).
 */
export function getToolFailures(db: Database, f: ToolFailureFilter = {}): ToolFailure[] {
  let allowed: Set<string> | null = null;
  if (f.projectName != null) {
    const m = projectNameIn(db, 'project_name', f.projectName);
    const rows = db.query(`SELECT id FROM sessions WHERE ${m.sql}`).all(...(m.params as [])) as Array<{ id: string }>;
    allowed = new Set(rows.map((r) => r.id));
  }

  const out: ToolFailure[] = [];
  forEachFailureEvent(db, f, (e) => {
    if (allowed && !allowed.has(e.session_id)) return;
    const p = parsePayload(e.payload);
    if (p.is_interrupt === true) return;
    const tool = p.tool_name || 'unknown';
    out.push({ at: e.timestamp, session_id: e.session_id, tool_name: tool, tool_detail: toolDetail(tool, p.tool_input) });
  });
  return out;
}

/**
 * 범위 안 실패 이벤트를 최신부터 페이지로 끝까지 훑는다(빠짐·중복 없음).
 *
 * 다음 페이지는 이전 페이지의 가장 이른 시각을 끝(포함)으로 다시 읽는다. 같은 ms 에 여러 건이 몰려 페이지 경계가
 * 그 한가운데 떨어지면 그 시각의 행이 다시 오므로, 경계 시각에서 이미 본 event_id 는 건너뛴다. 한 페이지가 전부
 * 이미 본 행이면(같은 ms 가 페이지보다 많음) 페이지를 두 배로 넓혀 반드시 앞으로 나아간다.
 */
function forEachFailureEvent(
  db: Database,
  f: ToolFailureFilter,
  visit: (e: { timestamp: number; session_id: string; payload: string }) => void,
): void {
  let toTs = f.toTs;
  let limit = TOOL_FAILURE_SCAN_LIMIT;
  let edgeTs: number | null = null;
  let seenAtEdge = new Set<string>();
  for (;;) {
    const events = getEventsByTypesInRange(db, {
      eventTypes: ['PostToolUseFailure'], fromTs: f.fromTs, toTs, sessionId: f.sessionId, rareInSession: true, limit,
    });
    let fresh = 0;
    for (const e of events) {
      if (e.timestamp === edgeTs && seenAtEdge.has(e.event_id)) continue;
      fresh++;
      visit(e);
    }
    if (events.length < limit) return;
    const minTs = events[events.length - 1].timestamp;
    if (fresh === 0) { limit *= 2; continue; }
    if (minTs !== edgeTs) { edgeTs = minTs; seenAtEdge = new Set(); }
    for (const e of events) if (e.timestamp === minTs) seenAtEdge.add(e.event_id);
    toTs = minTs;
  }
}
