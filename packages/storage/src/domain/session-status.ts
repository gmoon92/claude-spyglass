/**
 * Session 상태(LIVE / visible) 도메인 SSoT.
 *
 * # 책임
 *
 * "지금 LIVE인가 / visible인가"의 정의를 **결과 함수**로 노출한다.
 * 외부 호출자(routes/*, queries/* 의 thin wrapper)는 SQL 조각을 직접 조립하지 않는다.
 *
 * # 왜 결과 함수 SSoT인가
 *
 * 직전 3차례 회귀(LIVE 정의 분산, SQL 파라미터 순서 어긋남, 5 vs 4 visible 불일치)는
 * 모두 "빌더 조각은 SSoT지만 호출자가 매번 조립" 패턴에서 유래했다.
 * 빌더만 공유하면 라우트가 늘어날 때마다 같은 조립 책임이 새 호출자로 분산되어
 * 정의 일관성이 호출자 수만큼 검증 부담이 된다.
 *
 * 결과 함수만 노출하면:
 *  - 새 라우트가 생겨도 SQL 조립을 만질 일이 없다 → 정의 분기 자체가 불가능.
 *  - 정의(LIVE/visible/STALE_THRESHOLD) 변경 시 이 파일 한 곳만 수정.
 *  - 화면별로 같은 의미의 카운트가 다른 path로 derive되는 문제 자연 차단.
 *
 * # 의존
 *
 *  - `../queries/session/_shared`: SQL 조각 빌더 (이 모듈 내부에서만 사용)
 *  - `../schema`: Session 타입
 *
 * # 호출자
 *
 *  - `queries/session/read.ts`, `queries/session/aggregate.ts`: thin wrapper로 위임.
 *  - `server/routes/dashboard.ts`, `routes/sessions.ts` 등: 직접 호출 가능.
 *
 * # 정의 (요약)
 *
 *  - **visible 세션**: 적어도 1개 visible request(pre_tool 제외, Agent 예외) 존재.
 *    → 사이드바 노출 / 프로젝트 session_count / 통계 total_sessions 모두 동일.
 *  - **live 세션**: visible 세션 + ended_at NULL + 직전 STALE_THRESHOLD_MS 이내 활동.
 *    → 헤더 LIVE / 프로젝트 active_count / Live Pulse / 사이드바 ● 마커 모두 동일.
 *  - **stale 세션**: ended_at NULL인데 직전 활동이 cutoff 미만 (SessionEnd 누락 의심).
 *    → 사이드바 ◐ 마커.
 *  - **ended 세션**: ended_at IS NOT NULL.
 *    → 사이드바 ○ 마커.
 */

import type { Database } from 'bun:sqlite';
import { canonicalProjectNameExpr, projectNameIn } from '../queries/project-alias';
import type { Session } from '../schema';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import {
  buildLiveSessionPredicate,
  buildLiveStateColumn,
  buildVisibleSessionPredicate,
} from '../queries/session/_shared';

/**
 * 시간/프로젝트 필터 — 모든 도메인 함수 공용 옵션.
 */
export interface SessionStatusFilter {
  /** 활동 시간(요청 timestamp, ms) 하한 (>= ). 미지정 시 무제한 과거. 범위 내 요청이 있는 세션만 포함. */
  fromTs?: number;
  /** 활동 시간(요청 timestamp, ms) 상한 (<= ). 미지정 시 무제한 미래. */
  toTs?: number;
  /** 프로젝트명 정확 일치. 미지정 시 전체. */
  projectName?: string;
}

/**
 * 도메인 통합 집계 결과 — getSessionStats 응답 모양과 호환.
 */
export interface SessionStatusAggregate {
  /** visible 세션 수 (전체). */
  totalSessions: number;
  /** visible 세션 토큰 합계. */
  totalTokens: number;
  /** visible 세션 평균 토큰. */
  avgTokensPerSession: number;
  /** LIVE 세션 수. */
  activeSessions: number;
}

/**
 * 프로젝트별 도메인 집계 — getProjectStats 응답 모양과 호환.
 */
export interface ProjectStatusMetrics {
  project_name: string;
  /** visible 세션 수. */
  session_count: number;
  /** LIVE 세션 수. */
  active_count: number;
  /** visible 세션 토큰 합계. */
  total_tokens: number;
}

// ============================================================================
// 내부: WHERE 컴파일러 (필터 → SQL + params)
// ============================================================================

interface CompiledWhere {
  sql: string;
  params: (number | string)[];
}

/**
 * SessionStatusFilter를 sessions 테이블 WHERE 절로 컴파일.
 * 항상 's' 별칭을 가정한다 (도메인 모듈은 한 별칭으로 SSoT).
 */
function compileFilter(db: Database, f: SessionStatusFilter): CompiledWhere {
  const conds: string[] = [];
  const params: (number | string)[] = [];
  if (f.projectName) {
    // 프로젝트 별칭(Migration 070): 개명 전 이름의 세션도 같은 프로젝트로 묶는다.
    const match = projectNameIn(db, 's.project_name', f.projectName);
    conds.push(match.sql);
    params.push(...match.params);
  }
  // 날짜 범위는 "세션 시작 시각(started_at)"이 아니라 "범위 내 요청 활동(r.timestamp)" 기준.
  //   요청 통계(getRequestStats: hour_ts)와 일관 — 어제 시작해 오늘 활동 중인 세션도
  //   '오늘' 범위에 포함되어야 한다. started_at 기준이면 그런 세션이 누락되어
  //   요청 목록엔 보이는데 프로젝트/세션 집계만 0이 되는 불일치 버그가 난다.
  if (f.fromTs || f.toTs) {
    const tc: string[] = ['rf.session_id = s.id'];
    if (f.fromTs) tc.push('rf.timestamp >= ?');
    if (f.toTs)   tc.push('rf.timestamp <= ?');
    conds.push(`EXISTS (SELECT 1 FROM requests rf WHERE ${tc.join(' AND ')})`);
    if (f.fromTs) params.push(f.fromTs);
    if (f.toTs)   params.push(f.toTs);
  }
  return { sql: conds.length ? `WHERE ${conds.join(' AND ')}` : '', params };
}

// ============================================================================
// 카운트 — 단일 숫자만 필요할 때 (가장 효율적)
// ============================================================================

/**
 * 라이브 세션 수.
 *
 * 헤더 LIVE 카운트 / 프로젝트 active_count / SessionStats.active_sessions 등
 * 모든 "지금 살아있는 세션 수" 표시는 이 함수 1개에서 derive되어야 한다.
 */
export function countLiveSessions(
  db: Database,
  now: number = Date.now(),
  filter: SessionStatusFilter = {},
): number {
  const live = buildLiveSessionPredicate(now, 's');
  const where = compileFilter(db, filter);
  const whereSql = where.sql ? `${where.sql} AND ${live.sql}` : `WHERE ${live.sql}`;
  const row = db.query(`SELECT COUNT(*) as c FROM sessions s ${whereSql}`)
    .get(...where.params, ...live.params) as { c: number } | undefined;
  return row?.c ?? 0;
}

/**
 * visible 세션 수 (적어도 1개 visible request 존재).
 *
 * 사이드바 노출 / 프로젝트 session_count / SessionStats.total_sessions가 모두 이 정의 사용.
 */
export function countVisibleSessions(
  db: Database,
  filter: SessionStatusFilter = {},
): number {
  const visible = buildVisibleSessionPredicate('s');
  const where = compileFilter(db, filter);
  const whereSql = where.sql ? `${where.sql} AND ${visible}` : `WHERE ${visible}`;
  const row = db.query(`SELECT COUNT(*) as c FROM sessions s ${whereSql}`)
    .get(...where.params) as { c: number } | undefined;
  return row?.c ?? 0;
}

// ============================================================================
// 리스트 — 행 단위 응답이 필요할 때
// ============================================================================

/** 세션 s 의 마지막 유의미한 활동 시각(없으면 NULL) — 최신 행부터 보다가 첫 유의미한 행에서 멈춘다(session_id, timestamp DESC 색인). */
const LAST_ACTIVITY_SQL = `(SELECT r.timestamp FROM requests r
        WHERE r.session_id = s.id
          AND (r.event_type IS NULL OR r.event_type != 'pre_tool' OR r.tool_name = 'Agent')
        ORDER BY r.timestamp DESC LIMIT 1)`;

/**
 * LIVE 세션 리스트.
 *
 * /api/sessions/active, /api/dashboard `data.active` 응답 등이 사용.
 * 응답 컬럼: sessions.* + last_activity_at + live_state ('live' 고정).
 */
export function listLiveSessions(
  db: Database,
  now: number = Date.now(),
): Session[] {
  const livePred = buildLiveSessionPredicate(now, 's');
  // 마지막 활동은 세션마다 최신 행 하나만 찾는다 — requests 를 조인하면 라이브 세션의 모든 행을 읽는다.
  return db.query(`
    SELECT s.*,
      ${LAST_ACTIVITY_SQL} as last_activity_at,
      'live' as live_state
    FROM sessions s
    WHERE ${livePred.sql}
    ORDER BY s.started_at DESC, s.id
  `).all(...livePred.params) as Session[];
}

/**
 * 목록에 줄 세션의 [id, 마지막 활동] — 열린 세션 먼저, 마지막 활동이 늦은 순, 같으면 id 순.
 *
 * 마지막 활동은 요청의 넓은 행을 봐야 알지만, 마지막 요청 시각은 색인에만 있고 늘 그보다 늦거나 같다.
 * 그 순서로 보다가 남은 세션이 더는 앞설 수 없으면 멈춘다 — 주지 않을 세션의 행까지 읽지 않는다.
 */
function pickRecent(db: Database, where: CompiledWhere, limit: number): Array<[string, number]> {
  type Candidate = { id: string; open: number; at: number | null };
  const later = (a: Candidate, b: Candidate): number => b.open - a.open || b.at! - a.at!;
  const candidates = db.query(`
    SELECT s.id, s.ended_at IS NULL AS open, (SELECT MAX(r.timestamp) FROM requests r WHERE r.session_id = s.id) AS at
      FROM sessions s ${where.sql} ORDER BY open DESC, at DESC`).all(...where.params) as Candidate[];
  const lastActivity = db.query(`SELECT ${LAST_ACTIVITY_SQL} AS at FROM (SELECT ? AS id) s`);
  const picked: Candidate[] = [];
  for (const c of candidates) {
    if (picked.length >= limit && (limit === 0 || later(picked[limit - 1], c) < 0)) break;
    const { at } = lastActivity.get(c.id) as { at: number | null };
    if (at === null) continue;
    const seen = { ...c, at };
    let i = picked.length;
    while (i > 0 && (later(seen, picked[i - 1]) || (seen.id < picked[i - 1].id ? -1 : 1)) < 0) i--;
    picked.splice(i, 0, seen);
  }
  return picked.slice(0, limit).map((c) => [c.id, c.at!]);
}

/**
 * visible 세션 리스트 (사이드바 + 모든 세션 페이지).
 *
 * 응답 컬럼: sessions.* + first_prompt_payload + last_activity_at + live_state.
 * includePayload=false 면 first_prompt_payload 를 읽지도 주지도 않는다 — 500건에 원문이 0.35MB 다.
 *
 * 정렬: 활성 우선(`ended_at IS NULL` desc) → 마지막 활동 desc.
 */
export function listVisibleSessions(
  db: Database,
  limit: number = 100,
  filter: SessionStatusFilter = {},
  now: number = Date.now(),
  includePayload: boolean = true,
): Session[] {
  const liveStateCol = buildLiveStateColumn(now, 's.ended_at', 'picked.last_activity_at');
  // 줄 세션을 먼저 고르고(picked), 고른 세션만 첫 프롬프트를 읽는다.
  //   한 번에 묶으면(LEFT JOIN + GROUP BY) 모든 세션의 모든 요청과 첫 프롬프트 원문을 읽은 뒤에 LIMIT 으로 버린다.
  const picked = pickRecent(db, compileFilter(db, filter), limit);
  // R3: first_prompt_payload는 클라이언트가 JSON.parse하므로 algo를 함께 가져와 서버측 복호한다.
  // storage-payload-detach 단계 C(063): payload 는 request_payloads off-row 테이블에 있다.
  const rows = db.query(`
    WITH picked AS MATERIALIZED (
      SELECT value ->> 0 AS id, value ->> 1 AS last_activity_at FROM json_each(?)
    )
    SELECT s.*,
      ${includePayload ? 'p.payload as first_prompt_payload, p.payload_algo as first_prompt_payload_algo,' : ''}
      picked.last_activity_at,
      ${liveStateCol.sql} as live_state
    FROM picked
    JOIN sessions s ON s.id = picked.id
    ${includePayload ? `LEFT JOIN request_payloads p ON p.request_id = (
      SELECT r.id FROM requests r
        JOIN request_payloads rp ON rp.request_id = r.id
      WHERE r.session_id = s.id AND r.type = 'prompt'
      ORDER BY r.timestamp ASC LIMIT 1)` : ''}
    ORDER BY (s.ended_at IS NULL) DESC, picked.last_activity_at DESC, s.id ASC
  `).all(JSON.stringify(picked), ...liveStateCol.params) as Array<Session & { first_prompt_payload_algo?: string | null }>;

  const key = getActiveKey();
  for (const row of rows) {
    if (row.first_prompt_payload != null) {
      row.first_prompt_payload = decodeText(row.first_prompt_payload, row.first_prompt_payload_algo, key) ?? row.first_prompt_payload;
    }
    delete row.first_prompt_payload_algo; // 응답에 내부 marker 비노출
  }
  return rows;
}

// ============================================================================
// 집계 — 한 번에 여러 지표 (헤더 stats / 프로젝트 카드)
// ============================================================================

/**
 * 전체 세션 통계 (visible 정의로 통일된 total_sessions + LIVE active_sessions).
 */
export function aggregateSessionStatus(
  db: Database,
  now: number = Date.now(),
  filter: SessionStatusFilter = {},
): SessionStatusAggregate {
  const live = buildLiveSessionPredicate(now, 's');
  const visible = buildVisibleSessionPredicate('s');
  const where = compileFilter(db, filter);

  const row = db.query(`
    SELECT
      SUM(CASE WHEN ${visible} THEN 1 ELSE 0 END) as total_sessions,
      COALESCE(SUM(CASE WHEN ${visible} THEN s.total_tokens ELSE 0 END), 0) as total_tokens,
      COALESCE(AVG(CASE WHEN ${visible} THEN s.total_tokens END), 0) as avg_tokens_per_session,
      SUM(CASE WHEN ${live.sql} THEN 1 ELSE 0 END) as active_sessions
    FROM sessions s
    ${where.sql}
  `).get(...live.params, ...where.params) as {
    total_sessions: number | null;
    total_tokens: number | null;
    avg_tokens_per_session: number | null;
    active_sessions: number | null;
  } | undefined;

  return {
    totalSessions: row?.total_sessions ?? 0,
    totalTokens: row?.total_tokens ?? 0,
    avgTokensPerSession: row?.avg_tokens_per_session ?? 0,
    activeSessions: row?.active_sessions ?? 0,
  };
}

/**
 * 프로젝트별 세션 통계 (visible 통일 session_count + LIVE active_count + 토큰 합).
 *
 * `HAVING session_count > 0` 으로 visible 세션이 0인 프로젝트(예: 빈 ghost만 있는
 * 프로젝트)를 자연 hide → 사이드바 그룹과 일치.
 */
export function aggregateProjectStatus(
  db: Database,
  limit: number = 10,
  now: number = Date.now(),
  filter: SessionStatusFilter = {},
): ProjectStatusMetrics[] {
  const live = buildLiveSessionPredicate(now, 's');
  const visible = buildVisibleSessionPredicate('s');
  const where = compileFilter(db, filter);

  // 프로젝트 별칭(Migration 070): 별칭은 대표 이름 그룹으로 합쳐 한 프로젝트로 집계한다.
  const projectKey = canonicalProjectNameExpr(db, 's.project_name');
  return db.query(`
    SELECT
      ${projectKey} AS project_name,
      SUM(CASE WHEN ${visible} THEN 1 ELSE 0 END) as session_count,
      SUM(CASE WHEN ${live.sql} THEN 1 ELSE 0 END) as active_count,
      SUM(CASE WHEN ${visible} THEN s.total_tokens ELSE 0 END) as total_tokens
    FROM sessions s
    ${where.sql}
    GROUP BY ${projectKey}
    HAVING session_count > 0
    ORDER BY total_tokens DESC
    LIMIT ?
  `).all(...live.params, ...where.params, limit) as ProjectStatusMetrics[];
}
