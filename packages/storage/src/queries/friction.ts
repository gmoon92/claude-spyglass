/**
 * friction — 마찰 신호 집계 (도구 실패·중단·권한 요청/거부·API 실패·압축).
 *
 * 책임:
 *  - claude_events 의 마찰성 이벤트를 세션·기간·cwd 로 거른 뒤 세션별·도구별로 센다.
 *  - 새 테이블 없이 기존 claude_events 를 읽는다(읽기 전용 집계). 연속 실패 후보가 있을 때만 그 구간의 requests 를 더 읽는다.
 *
 * 외부 노출: getFrictionSummary(DB 조회 + 집계), summarizeFriction(이미 읽은 이벤트의 순수 집계),
 *   locateRepeatTurns(연속 실패 묶음에 턴 번호·세션 별칭을 붙임 — 도구 탭 '막힌 곳', 5.1 C8)
 * 호출자: server routes/friction.ts (GET /api/friction)
 * 의존: queries/event.ts getEventsByTypesInRange, queries/friction-cause.ts repeatCause·repeatHint(연속 실패의 흔한 까닭과 단서)
 *
 * 소비자: 허브 task-observer 의 "객관 신호" 보조 입력. 교정·gap·blind-spot 판단은 여기서 하지 않는다.
 *
 * 한계:
 *  - 사용자 중단은 requests.tool_interrupted 가 비어 있어, PostToolUseFailure payload 의 is_interrupt 로 센다.
 *  - "연속 실패"(repeated_failures)는 한 에이전트의 같은 도구 실패가 이어지고 그 사이에 끝난 성공이 없는 것이다. 성공한 호출은
 *    claude_events 에 없어 requests 에서 찾는다(실패한 호출은 pre_tool 로 남아 섞이지 않는다). 성공의 끝은 시작 + 걸린 시간이라
 *    허락을 기다린 시간만큼 이르게 볼 수 있다.
 *  - 묶음의 실패가 모두 출력 없는 「Exit code 1」뿐이면 막힌 것으로 보지 않는다 — grep 처럼 찾은 것이 없다는 뜻인 때가 많다.
 *    아무 말 없이 실패하는 명령을 되풀이한 것도 함께 빠진다. 실패 수에는 그대로 센다.
 *  - 하위 에이전트는 부모와 세션이 같지만 따로 센다. 나란히 도는 다른 에이전트의 성공이 막힌 에이전트를 가리고,
 *    서로 다른 에이전트의 실패가 한 묶음으로 이어지기 때문이다.
 *  - 오류문(last_error)에는 경로·토큰이 섞일 수 있어 첫 줄 앞부분만 돌려준다.
 */

import type { Database } from 'bun:sqlite';
import { hideAndCut } from '@spyglass/types';
import type { Request } from '../schema';
import { getEventsByTypesInRange, type ClaudeEvent } from './event';
import { indexedBy } from './first-screen-indexes';
import { repeatCause, repeatHint, type FrictionHint, type FrictionRepeatCause } from './friction-cause';
import { ACTIVE_REQUEST_FILTER_SQL, loadArchivedRequestRows } from './request/read';

/** 마찰로 세는 event_type. 이 목록이 집계 대상의 SSoT. */
export const FRICTION_EVENT_TYPES = [
  'PostToolUseFailure',
  'PermissionRequest',
  'PermissionDenied',
  'StopFailure',
  'PreCompact',
] as const;

/** last_error 에 싣는 최대 글자 수(첫 줄 기준). */
export const FRICTION_ERROR_MAX_CHARS = 200;
/** 같은 도구 실패가 이 간격 이내로 이어지면 한 묶음(연속)으로 본다. */
export const REPEAT_GAP_MS = 10 * 60 * 1000;
/** 이만큼 잇달아 실패하면 거듭 막힌 것이다 — 알림, 그림의 표시, 하루 합계가 같이 쓴다. */
export const STUCK_STREAK = 4;
/** 첫 실패보다 이만큼 먼저 시작한 성공까지 찾는다. 더 오래 걸린 호출은 천에 하나도 안 되는데, 늘리면 그만큼 행을 더 읽는다. */
const SUCCESS_LOOKBACK_MS = 10 * 60 * 1000;
/** 읽을 이벤트 수 상한 기본/최대. */
export const FRICTION_DEFAULT_LIMIT = 5000;
export const FRICTION_MAX_LIMIT = 20000;
const BY_SESSION_MAX = 100;
const TOP_TOOLS_MAX = 20;

export interface FrictionFilter {
  fromTs?: number;
  toTs?: number;
  sessionId?: string;
  cwdPrefix?: string;
  /** 읽을 이벤트 수 상한(최신순). 기본 FRICTION_DEFAULT_LIMIT. */
  limit?: number;
  /** repeated_failures 로 올릴 최소 연속 횟수. 기본 3. */
  repeatMin?: number;
  /** repeated_failures 마다 흔한 까닭(cause)과, 모르면 단서(hint)를 붙인다. */
  causes?: boolean;
  /** 실패 기록만 읽는다 — 연속 실패만 볼 때. 나머지 수는 0 이다. */
  failuresOnly?: boolean;
}

export interface FrictionCounts {
  tool_failures: number;
  interrupts: number;
  permission_requests: number;
  permission_denied: number;
  stop_failures: number;
  compactions: number;
}

export interface FrictionSessionRow extends FrictionCounts {
  session_id: string;
  last_event_at: number;
}

export interface FrictionToolRow {
  tool_name: string;
  failures: number;
  interrupts: number;
  last_error: string | null;
  last_at: number;
}

export interface FrictionRepeatRow {
  session_id: string;
  tool_name: string;
  streak: number;
  first_at: number;
  last_at: number;
  /** causes 로 읽었을 때만 있다. 맞는 까닭이 없으면 null. */
  cause?: FrictionRepeatCause | null;
  /** cause 가 null 일 때의 단서. causes 로 읽었을 때만 있다. */
  hint?: FrictionHint | null;
}

/** 연속 실패 묶음 + 어느 턴에서 일어났는지(locateRepeatTurns). 턴을 모르면 null. */
export interface FrictionRepeatTurnRow extends FrictionRepeatRow {
  /** 첫 실패가 든 턴 — 세션 상세를 그 턴으로 연다. */
  first_turn_id: string | null;
  /** 세션 상세와 같은 턴 번호(1부터). */
  first_turn_index: number | null;
  last_turn_index: number | null;
  /** 가리기 별칭 '세션 n' 번호(Migration 081). 없으면 null. */
  alias_no: number | null;
  /** 세션이 속한 프로젝트 — 좌측에서 고른 프로젝트로 카드를 좁힐 때 쓴다. 세션 행이 없으면 null. */
  project_name: string | null;
}

export interface FrictionSummary {
  totals: FrictionCounts;
  by_session: FrictionSessionRow[];
  top_failing_tools: FrictionToolRow[];
  repeated_failures: FrictionRepeatRow[];
  /** 읽은 이벤트 수와 상한에 걸려 잘렸는지. */
  scanned_events: number;
  truncated: boolean;
}

function emptyCounts(): FrictionCounts {
  return { tool_failures: 0, interrupts: 0, permission_requests: 0, permission_denied: 0, stop_failures: 0, compactions: 0 };
}

interface FailurePayload {
  tool_name?: string;
  error?: string;
  is_interrupt?: boolean;
  tool_input?: { description?: unknown } | null;
}

function parsePayload(e: ClaudeEvent): FailurePayload {
  try {
    const p = JSON.parse(e.payload);
    return p && typeof p === 'object' ? (p as FailurePayload) : {};
  } catch {
    return {};
  }
}

/** 오류문의 첫 줄만, 최대 FRICTION_ERROR_MAX_CHARS 자. */
function clipError(error: unknown): string | null {
  if (typeof error !== 'string' || error === '') return null;
  const firstLine = error.split('\n', 1)[0].trim();
  return hideAndCut(firstLine, FRICTION_ERROR_MAX_CHARS);
}

/** 이어진 실패 후보 — 이 구간에서 끝난 성공을 찾는다. */
export interface FailureSpan {
  session_id: string;
  agent_id: string | null;
  tool_name: string;
  first_at: number;
  last_at: number;
}

interface Failure {
  tool: string;
  at: number;
  /** 출력 없이 「Exit code 1」 뿐 */
  silent: boolean;
  error: string;
  description?: string;
}

/** 두 실패 사이에 끝난 성공이 있는 자리마다 나눈다. */
function splitAtSuccess(run: Failure[], successEnds: number[]): Failure[][] {
  const out: Failure[][] = [[run[0]]];
  for (let i = 1; i < run.length; i++) {
    if (successEnds.some((end) => end > run[i - 1].at && end < run[i].at)) out.push([]);
    out[out.length - 1].push(run[i]);
  }
  return out;
}

/**
 * 이미 읽은 이벤트를 집계한다(순수 함수 — DB 접근 없음).
 *
 * @param events 순서 무관. 내부에서 시간 오름차순으로 정렬한다.
 * @param opts.successEndsIn 그 구간에서 끝난 성공의 시각들. 주지 않으면 성공이 없었던 것으로 본다.
 */
export function summarizeFriction(
  events: ClaudeEvent[],
  opts: { repeatMin?: number; causes?: boolean; successEndsIn?: (span: FailureSpan) => number[] } = {},
): Omit<FrictionSummary, 'scanned_events' | 'truncated'> {
  const repeatMin = Math.max(2, opts.repeatMin ?? 3);
  const sorted = events.slice().sort((a, b) => a.timestamp - b.timestamp);

  const totals = emptyCounts();
  const sessions = new Map<string, FrictionSessionRow>();
  const tools = new Map<string, FrictionToolRow>();
  // 세션·에이전트별 실패 이벤트 열 — 연속 실패 계산용.
  const failureSeq = new Map<string, { session_id: string; agent_id: string | null; seq: Failure[] }>();

  for (const e of sorted) {
    let s = sessions.get(e.session_id);
    if (!s) {
      s = { session_id: e.session_id, ...emptyCounts(), last_event_at: e.timestamp };
      sessions.set(e.session_id, s);
    }
    s.last_event_at = Math.max(s.last_event_at, e.timestamp);

    switch (e.event_type) {
      case 'PostToolUseFailure': {
        const p = parsePayload(e);
        const tool = p.tool_name || 'unknown';
        const interrupted = p.is_interrupt === true;
        totals.tool_failures++; s.tool_failures++;
        if (interrupted) { totals.interrupts++; s.interrupts++; }

        let t = tools.get(tool);
        if (!t) { t = { tool_name: tool, failures: 0, interrupts: 0, last_error: null, last_at: e.timestamp }; tools.set(tool, t); }
        t.failures++;
        if (interrupted) t.interrupts++;
        t.last_at = e.timestamp;
        t.last_error = clipError(p.error) ?? t.last_error;

        const agentId = e.agent_id ?? null;
        const key = `${e.session_id}|${agentId ?? ''}`;
        let actor = failureSeq.get(key);
        if (!actor) { actor = { session_id: e.session_id, agent_id: agentId, seq: [] }; failureSeq.set(key, actor); }
        const description = opts.causes ? p.tool_input?.description : undefined;
        actor.seq.push({
          tool, at: e.timestamp, silent: typeof p.error === 'string' && p.error.trim() === 'Exit code 1', error: opts.causes && typeof p.error === 'string' ? p.error : '',
          ...(typeof description === 'string' ? { description } : {}),
        });
        break;
      }
      case 'PermissionRequest': totals.permission_requests++; s.permission_requests++; break;
      case 'PermissionDenied': totals.permission_denied++; s.permission_denied++; break;
      case 'StopFailure': totals.stop_failures++; s.stop_failures++; break;
      case 'PreCompact': totals.compactions++; s.compactions++; break;
      default: break;
    }
  }

  const repeated: FrictionRepeatRow[] = [];
  for (const { session_id, agent_id, seq } of failureSeq.values()) {
    let runStart = 0;
    for (let i = 1; i <= seq.length; i++) {
      const prev = seq[i - 1];
      const cur = seq[i];
      const continues = cur !== undefined && cur.tool === prev.tool && cur.at - prev.at <= REPEAT_GAP_MS;
      if (continues) continue;
      const candidate = seq.slice(runStart, i);
      runStart = i;
      if (candidate.length < repeatMin) continue;
      const successEnds = opts.successEndsIn?.({
        session_id, agent_id, tool_name: prev.tool, first_at: candidate[0].at, last_at: prev.at,
      }) ?? [];
      for (const run of splitAtSuccess(candidate, successEnds)) {
        if (run.length < repeatMin || run.every((x) => x.silent)) continue;
        const cause = opts.causes ? repeatCause(run.map((x) => x.error)) : null;
        repeated.push({
          session_id, tool_name: prev.tool, streak: run.length, first_at: run[0].at, last_at: run[run.length - 1].at,
          ...(opts.causes ? { cause, hint: cause ? null : repeatHint(run) } : {}),
        });
      }
    }
  }

  return {
    totals,
    by_session: [...sessions.values()]
      .sort((a, b) => friction(b) - friction(a) || b.last_event_at - a.last_event_at)
      .slice(0, BY_SESSION_MAX),
    top_failing_tools: [...tools.values()]
      .sort((a, b) => b.failures - a.failures || b.last_at - a.last_at)
      .slice(0, TOP_TOOLS_MAX),
    repeated_failures: repeated.sort((a, b) => b.streak - a.streak || b.last_at - a.last_at),
  };
}

/** 세션 정렬용 마찰 합계(압축은 마찰이라기보다 상태 변화라 제외). */
function friction(s: FrictionCounts): number {
  return s.tool_failures + s.permission_requests + s.permission_denied + s.stop_failures;
}

/** 구간 안에서 끝난 성공의 시각들. */
export function successEndsIn(db: Database, span: FailureSpan): number[] {
  const fromTs = span.first_at - SUCCESS_LOOKBACK_MS;
  type Call = Pick<Request, 'id' | 'timestamp' | 'duration_ms'>;
  // 하위 에이전트 기록에서 옮긴 행(subagent-transcript)은 끝난 훅이 늦게라도 와야 어느 에이전트인지 안다. 모르는 것을 세면 부모의 성공이 된다.
  const hot = db.query<Call, [string, number, number, string, string | null]>(
    `SELECT id, timestamp, duration_ms FROM requests ${indexedBy(db, 'idx_requests_tool_runs', 'idx_requests_session_type_ts_asc')}
      WHERE session_id = ? AND type = 'tool_call' AND timestamp >= ? AND timestamp < ?
        AND tool_name = ? AND agent_id IS ?
        AND (event_type IS NULL OR event_type = 'tool')
        AND NOT (source IS 'subagent-transcript' AND agent_id IS NULL)`,
  ).all(span.session_id, fromTs, span.last_at, span.tool_name, span.agent_id);
  const archived = loadArchivedRequestRows(db, { fromTs, toTs: span.last_at, sessionId: span.session_id }).filter((r) =>
    r.type === 'tool_call' && r.tool_name === span.tool_name && (r.agent_id ?? null) === span.agent_id
    && (r.event_type == null || r.event_type === 'tool')
    && !(r.source === 'subagent-transcript' && r.agent_id == null));
  // 저장된 시각은 시작이다. 시작 훅을 놓쳐 끝날 때 만든 행(tool-)만 끝이다.
  return [...hot, ...archived].map((r) => (r.id.startsWith('tool-') ? r.timestamp : r.timestamp + (r.duration_ms ?? 0)));
}

/**
 * 기간·세션·cwd 로 거른 마찰 이벤트를 읽어 집계한다.
 *
 * 호출자: server routes/friction.ts
 */
export function getFrictionSummary(db: Database, f: FrictionFilter): FrictionSummary {
  const limit = Math.min(Math.max(1, f.limit ?? FRICTION_DEFAULT_LIMIT), FRICTION_MAX_LIMIT);
  const events = getEventsByTypesInRange(db, {
    eventTypes: f.failuresOnly ? ['PostToolUseFailure'] : [...FRICTION_EVENT_TYPES],
    fromTs: f.fromTs,
    toTs: f.toTs,
    sessionId: f.sessionId,
    rareInSession: f.failuresOnly,
    cwdPrefix: f.cwdPrefix,
    limit,
  });
  return {
    ...summarizeFriction(events, { repeatMin: f.repeatMin, causes: f.causes, successEndsIn: (span) => successEndsIn(db, span) }),
    scanned_events: events.length,
    truncated: events.length >= limit,
  };
}

/**
 * 연속 실패 묶음마다 첫·마지막 실패가 든 턴과 세션 별칭 번호를 붙인다(도구 탭 '막힌 곳' — "세션 n의 T44부터 T47까지").
 *
 * 실패 이벤트(claude_events)에는 turn_id 가 없어 시각으로 찾는다: 그 시각 이전에 시작한 마지막 턴.
 * 턴과 번호의 정의는 세션 상세 getTurnsBySession(request/turn.ts)과 같다 — turn_id 가 있는 prompt·tool_call·response 행 중
 * 조회 가시성 정책(ACTIVE_REQUEST_FILTER_SQL)을 통과한 행, 턴 시작 = 가장 이른 행, 시작 순 번호.
 * 세션마다 한 번 읽는다(같은 세션 묶음은 결과를 나눠 쓴다).
 */
export function locateRepeatTurns(db: Database, rows: FrictionRepeatRow[]): FrictionRepeatTurnRow[] {
  const turnsQuery = db.query<{ turn_id: string; started_at: number }, [string]>(
    `SELECT turn_id, MIN(timestamp) AS started_at
       FROM requests
      WHERE session_id = ? AND turn_id IS NOT NULL
        AND type IN ('prompt', 'tool_call', 'response')
        AND ${ACTIVE_REQUEST_FILTER_SQL}
      GROUP BY turn_id
      ORDER BY turn_id`,
  );
  const sessionQuery = db.query<{ alias_no: number | null; project_name: string | null }, [string]>(
    'SELECT alias_no, project_name FROM sessions WHERE id = ?',
  );
  const bySession = new Map<
    string,
    { turns: Array<{ turn_id: string; started_at: number }>; alias: number | null; project: string | null }
  >();
  const sessionOf = (id: string) => {
    let s = bySession.get(id);
    if (!s) {
      // getTurnsBySession 과 같은 정렬 — turn_id 순으로 모은 뒤 시작 시각으로 안정 정렬.
      const turns = turnsQuery.all(id).sort((a, b) => a.started_at - b.started_at);
      const row = sessionQuery.get(id);
      s = { turns, alias: row?.alias_no ?? null, project: row?.project_name ?? null };
      bySession.set(id, s);
    }
    return s;
  };
  /** at 이전(같은 시각 포함)에 시작한 마지막 턴의 자리. 없으면 -1. */
  const indexAt = (turns: Array<{ started_at: number }>, at: number): number => {
    let lo = 0;
    let hi = turns.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (turns[mid].started_at <= at) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
  };
  return rows.map((r) => {
    const s = sessionOf(r.session_id);
    const first = indexAt(s.turns, r.first_at);
    const last = indexAt(s.turns, r.last_at);
    return {
      ...r,
      first_turn_id: first >= 0 ? s.turns[first].turn_id : null,
      first_turn_index: first >= 0 ? first + 1 : null,
      last_turn_index: last >= 0 ? last + 1 : null,
      alias_no: s.alias,
      project_name: s.project,
    };
  });
}
