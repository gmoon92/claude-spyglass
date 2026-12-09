/**
 * Request 도구 통계 — Feature F: Tool Performance Summary.
 *
 * @description
 *   srp-redesign Phase 10: aggregate.ts(453줄)를 UI 도메인별로 분해.
 *   이 파일의 변경 이유: "도구 성능 지표 정의 변경 (call_count, error_count, confidence 등)".
 *
 *   타입: ToolStats / SessionToolStats
 *   함수: getToolStats / getSessionToolStats
 *
 *   데이터 신뢰도 표지 필드 (data-honesty-ui):
 *   - confidence_low_count: tokens_confidence='low' 행 수
 *   - confidence_error_count: tokens_confidence='error' 행 수
 *   - total_tokens·avg_tokens·pct_of_total_tokens: 같은 응답의 토큰은 (도구, 응답)마다 한 번(RESPONSE_KEY_EXPR).
 *     호출 수·실행 시간은 실행마다 센다.
 *   - error_count: 실제 도구 실패(PostToolUseFailure, 사용자 중단 제외) 수 — tool-failure.ts 가 단일 출처.
 *     실패한 호출은 완료 행이 없어 SQL 집계 뒤 이벤트 기준으로 채운다(withFailures).
 */

import type { Database } from 'bun:sqlite';
import { projectNameIn } from '../project-alias';
import { scopeSql, type ProjectScope } from '../project-scope';
import { countFailuresBy, getToolFailures, type ToolFailureFilter } from './tool-failure';

/**
 * 같은 API 응답을 가리는 키 — 토큰을 응답마다 한 번만 더하기 위해 쓴다(ux-clarity D-3 후속, 4.16.1).
 *
 * transcript 는 한 응답의 블록마다 같은 usage 를 반복해 적어, 한 응답에서 같은 도구를 병렬로 3번 실행하면
 * 도구 행 3개가 같은 응답 토큰을 갖는다. 그대로 더하면 도구 탭 토큰이 실행 수만큼 부풀었다.
 * 규칙은 대시보드 토큰(token-usage.ts dedupeHookRows)과 같다:
 *  - 응답 id(api_request_id)가 있으면 세션 + id.
 *  - 없으면(그 수정 전에 쌓인 프록시 없는 행) 세션 + usage 4값(입력·출력·캐시 쓰기·읽기).
 *  - 토큰이 모두 0 이면 행마다 따로(묶을 근거가 없다).
 * 호출 수·실행 시간은 실행마다 세므로 이 키를 쓰지 않는다 — 토큰 합·평균에만 쓴다.
 */
const RESPONSE_KEY_EXPR = `
  CASE
    WHEN COALESCE(api_request_id, '') <> ''
      THEN 'id|' || session_id || '|' || api_request_id
    WHEN COALESCE(tokens_input, 0) + COALESCE(tokens_output, 0)
         + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0) > 0
      THEN 'u|' || session_id || '|' || COALESCE(tokens_input, 0) || '|' || COALESCE(tokens_output, 0)
           || '|' || COALESCE(cache_creation_tokens, 0) || '|' || COALESCE(cache_read_tokens, 0)
    ELSE 'row|' || id
  END
`.trim();

/** 행마다 '같은 응답 안 첫 행' 순번 — partitionBy 앞에 묶음(도구 라벨 등)을 더하면 (묶음, 응답)마다 첫 행이 1. */
function responseRank(partitionPrefix?: string): string {
  const parts = partitionPrefix ? `${partitionPrefix}, ${RESPONSE_KEY_EXPR}` : RESPONSE_KEY_EXPR;
  return `ROW_NUMBER() OVER (PARTITION BY ${parts} ORDER BY timestamp, id)`;
}

/** 응답마다 한 번 센 토큰 합(신뢰도 high 만) — 기여도 분모. rows 는 resp_rn 을 가진 서브쿼리. */
const DEDUP_TOKEN_SUM = `SUM(CASE WHEN resp_rn = 1 AND tokens_confidence='high' THEN tokens_total ELSE 0 END)`;
/** (도구, 응답)마다 한 번 센 토큰 평균. */
const DEDUP_TOKEN_AVG = `AVG(CASE WHEN resp_rn = 1 AND tokens_confidence='high' THEN tokens_total ELSE NULL END)`;

/** 도구별 통계 (tool_call 타입만, tool_name 단위 집계) */
export interface ToolStats {
  tool_name: string;
  call_count: number;
  total_tokens: number;
  avg_tokens: number;
  avg_duration_ms: number;
  max_duration_ms: number;
  error_count: number;
  confidence_low_count: number;
  confidence_error_count: number;
}

/** 세션 범위 도구별 성능 통계 (Feature F: Tool Performance Summary) */
export interface SessionToolStats extends ToolStats {
  pct_of_total_tokens: number;
}

/** 프로젝트 도구 탭 행 — 실행 시간 백분위를 더한다(ux-clarity 점검 M-7). */
export interface ProjectToolStats extends SessionToolStats {
  /** 실행 시간 중앙값(ms, 최근접 순위). 시간 기록(>0)이 없으면 0. */
  p50_duration_ms: number;
  /** 실행 시간 P95(ms, 최근접 순위). 시간 기록(>0)이 없으면 0. */
  p95_duration_ms: number;
}

/**
 * SQL 집계 행에 실제 실패 수(error_count)를 채운다.
 *  - key: 행의 tool_name 이 raw 이름이면 'tool_name', Agent(<type>)/Skill(<name>) 라벨이면 'label'.
 *  - addMissing: 완료 행 없이 실패만 있는 도구도 행으로 보여 줄지(도구 탭). 숫자 필드는 0.
 */
function withFailures<T extends ToolStats>(
  db: Database,
  rows: T[],
  filter: ToolFailureFilter,
  key: 'tool_name' | 'label',
  addMissing: boolean,
): T[] {
  const counts = countFailuresBy(getToolFailures(db, filter), key);
  const out = rows.map((r) => ({ ...r, error_count: counts.get(r.tool_name) ?? 0 }));
  if (addMissing) {
    const seen = new Set(rows.map((r) => r.tool_name));
    for (const [name, n] of counts) {
      if (seen.has(name)) continue;
      out.push({
        tool_name: name, call_count: 0, total_tokens: 0, avg_tokens: 0, avg_duration_ms: 0,
        max_duration_ms: 0, error_count: n, confidence_low_count: 0, confidence_error_count: 0,
        pct_of_total_tokens: 0,
      } as unknown as T);
    }
  }
  return out;
}

export function getToolStats(
  db: Database,
  limit: number = 20,
  fromTs?: number,
  toTs?: number,
  scope?: ProjectScope | null,
): ToolStats[] {
  const conditions: string[] = ["type = 'tool_call'", 'tool_name IS NOT NULL', "(event_type IS NULL OR event_type = 'tool')"];
  const params: (number | string)[] = [];

  if (fromTs) { conditions.push('timestamp >= ?'); params.push(fromTs); }
  if (toTs) { conditions.push('timestamp <= ?'); params.push(toTs); }
  if (scope) { const sc = scopeSql(scope); conditions.push(sc.sql); params.push(...sc.params); }

  params.push(limit.toString());

  const rows = db.query(`
    WITH base AS (
      SELECT tool_name, tokens_total, tokens_confidence, duration_ms,
             ${responseRank('tool_name')} AS resp_rn
      FROM requests
      WHERE ${conditions.join(' AND ')}
    )
    SELECT
      tool_name,
      COUNT(*) as call_count,
      COALESCE(${DEDUP_TOKEN_SUM}, 0) as total_tokens,
      COALESCE(${DEDUP_TOKEN_AVG}, 0) as avg_tokens,
      COALESCE(AVG(CASE WHEN duration_ms > 0 THEN duration_ms ELSE NULL END), 0)  AS avg_duration_ms,
      COALESCE(MAX(duration_ms), 0)  AS max_duration_ms,
      0 AS error_count,
      SUM(CASE WHEN tokens_confidence='low'   THEN 1 ELSE 0 END) AS confidence_low_count,
      SUM(CASE WHEN tokens_confidence='error' THEN 1 ELSE 0 END) AS confidence_error_count
    FROM base
    GROUP BY tool_name
    ORDER BY call_count DESC
    LIMIT ?
  `).all(...params) as ToolStats[];
  return withFailures(db, rows, { fromTs: fromTs || undefined, toTs: toTs || undefined, projectName: scope?.project }, 'tool_name', false);
}

export function getSessionToolStats(
  db: Database,
  sessionId: string
): SessionToolStats[] {
  const rows = db.query(`
    WITH session_total AS (
      SELECT COALESCE(${DEDUP_TOKEN_SUM}, 1) AS total
      FROM (
        SELECT tokens_total, tokens_confidence, ${responseRank()} AS resp_rn
        FROM requests
        WHERE session_id = ?
          AND (event_type IS NULL OR event_type = 'tool')
      )
    ),
    base AS (
      SELECT tool_name, tokens_total, tokens_confidence, duration_ms,
             ${responseRank('tool_name')} AS resp_rn
      FROM requests
      WHERE session_id = ?
        AND type = 'tool_call'
        AND tool_name IS NOT NULL
        AND (event_type IS NULL OR event_type = 'tool')
    )
    SELECT
      tool_name,
      COUNT(*) AS call_count,
      COALESCE(${DEDUP_TOKEN_SUM}, 0) AS total_tokens,
      COALESCE(${DEDUP_TOKEN_AVG}, 0) AS avg_tokens,
      COALESCE(AVG(CASE WHEN duration_ms > 0 THEN duration_ms ELSE NULL END), 0)  AS avg_duration_ms,
      COALESCE(MAX(duration_ms), 0)  AS max_duration_ms,
      0 AS error_count,
      SUM(CASE WHEN tokens_confidence='low'   THEN 1 ELSE 0 END) AS confidence_low_count,
      SUM(CASE WHEN tokens_confidence='error' THEN 1 ELSE 0 END) AS confidence_error_count,
      ROUND(COALESCE(${DEDUP_TOKEN_SUM}, 0) * 100.0 / (SELECT total FROM session_total), 1) AS pct_of_total_tokens
    FROM base
    GROUP BY tool_name
    ORDER BY avg_duration_ms DESC
  `).all(sessionId, sessionId) as SessionToolStats[];
  return withFailures(db, rows, { sessionId }, 'tool_name', true);
}

/**
 * 프로젝트 단위 행 라벨 표현식 — Agent/Skill 세분화 SSoT.
 *
 * 책임:
 *  - 메타 모드 [도구] 탭은 `tool_name` 단일 컬럼으로 행을 묶는다.
 *  - MCP 도구는 이미 `mcp__<server>__<tool>` 풀네임이라 자연스럽게 세분화되어 노출되지만,
 *    `Agent` / `Skill`은 raw tool_name이 한 토큰이라 모든 subagent_type / skill 호출이
 *    한 행으로 합쳐져 의미를 잃었다(사용자 피드백 2026-05-21).
 *  - 본 CASE식은 Agent/Skill 행에 한해 `tool_detail`(subagent_type 또는 skill 이름)을
 *    함수 호출 스타일로 감싸 별도 라벨로 노출한다 — 예: `Agent(Plan)`, `Skill(document-skills:symbol-map)`.
 *  - 프론트엔드 아이콘 판정(`/^(Agent|Skill|Task)/`)은 접두사 매칭이므로 ◎ 오렌지 칩이 그대로 유지된다.
 *
 * 비-Agent/Skill / tool_detail 누락 행은 원본 tool_name을 그대로 사용 — 회귀 없음.
 *
 * SELECT 와 GROUP BY 양쪽에 같은 식을 써야 하므로 상수로 추출해 SSoT 보장.
 */
const PROJECT_TOOL_LABEL_EXPR = `
  CASE
    WHEN tool_name = 'Agent' AND COALESCE(tool_detail, '') <> ''
      THEN 'Agent(' || tool_detail || ')'
    WHEN tool_name = 'Skill' AND COALESCE(tool_detail, '') <> ''
      THEN 'Skill(' || tool_detail || ')'
    ELSE tool_name
  END
`.trim();

/**
 * 프로젝트 범위 도구별 성능 통계 (Feature meta-docs-tool-stats ADR-004).
 *
 * @description
 *   세션 단위 통계(`getSessionToolStats`)와 동일 컬럼 구조이나, WHERE 절을
 *   `sessions.project_name = ?` 로 변경하여 동일 프로젝트의 모든 세션 도구 호출을 합산한다.
 *   `pct_of_total_tokens`는 프로젝트 누적 토큰 대비 비중.
 *
 *   - `fromTs` / `toTs`는 `requests.timestamp` 범위 옵션 필터.
 *   - JOIN이 아닌 IN 서브쿼리 — `idx_sessions_project` 인덱스로 효율적 매칭.
 *   - 신뢰도/event_type/type 필터는 `getSessionToolStats`와 동일 유지(SSoT).
 *   - Agent/Skill 세분화: `PROJECT_TOOL_LABEL_EXPR` 참조 (subagent_type / skill 이름 단위 행 분리).
 */
/**
 * 프로젝트 단위(또는 전체) 도구 통계.
 * @param projectName 프로젝트명. null 이면 모든 프로젝트 합산(전체 집계 — 메타 '전체' 선택 대응).
 */
export function getProjectToolStats(
  db: Database,
  projectName: string | null,
  fromTs?: number,
  toTs?: number
): ProjectToolStats[] {
  // projectName null → project_name 필터 제거(전체 세션). 그 외엔 sessions JOIN 으로 프로젝트 한정.
  const hasProject = projectName != null;
  // 프로젝트 별칭(Migration 070): 이름 하나를 별칭 포함 IN 목록으로 푼다.
  const projectMatch = hasProject ? projectNameIn(db, 'project_name', projectName as string) : null;
  const projectClause = projectMatch
    ? `session_id IN (SELECT id FROM sessions WHERE ${projectMatch.sql})`
    : '1=1';

  const tsConds: string[] = [];
  if (fromTs) tsConds.push('timestamp >= ?');
  if (toTs)   tsConds.push('timestamp <= ?');
  const tsWhereExtra = tsConds.length ? ' AND ' + tsConds.join(' AND ') : '';

  // params 순서: [project(CTE)], [from(CTE)], [to(CTE)], [project(main)], [from(main)], [to(main)].
  //   projectClause 가 1=1 이면 project 바인딩은 생략한다.
  const cteParams: (number | string)[] = projectMatch ? [...projectMatch.params] : [];
  if (fromTs) cteParams.push(fromTs);
  if (toTs)   cteParams.push(toTs);
  const params: (number | string)[] = projectMatch ? [...projectMatch.params] : [];
  if (fromTs) params.push(fromTs);
  if (toTs)   params.push(toTs);

  const rows = db.query(`
    WITH project_total AS (
      SELECT COALESCE(${DEDUP_TOKEN_SUM}, 1) AS total
      FROM (
        SELECT tokens_total, tokens_confidence, ${responseRank()} AS resp_rn
        FROM requests
        WHERE ${projectClause}
          AND (event_type IS NULL OR event_type = 'tool')
          ${tsWhereExtra}
      )
    ),
    base AS (
      SELECT ${PROJECT_TOOL_LABEL_EXPR} AS label, tokens_total, tokens_confidence, duration_ms,
             ${responseRank(PROJECT_TOOL_LABEL_EXPR)} AS resp_rn
      FROM requests
      WHERE ${projectClause}
        AND type = 'tool_call'
        AND tool_name IS NOT NULL
        AND (event_type IS NULL OR event_type = 'tool')
        ${tsWhereExtra}
    )
    SELECT
      label AS tool_name,
      COUNT(*) AS call_count,
      COALESCE(${DEDUP_TOKEN_SUM}, 0) AS total_tokens,
      COALESCE(${DEDUP_TOKEN_AVG}, 0) AS avg_tokens,
      COALESCE(AVG(CASE WHEN duration_ms > 0 THEN duration_ms ELSE NULL END), 0)  AS avg_duration_ms,
      COALESCE(MAX(duration_ms), 0)  AS max_duration_ms,
      0 AS error_count,
      SUM(CASE WHEN tokens_confidence='low'   THEN 1 ELSE 0 END) AS confidence_low_count,
      SUM(CASE WHEN tokens_confidence='error' THEN 1 ELSE 0 END) AS confidence_error_count,
      ROUND(COALESCE(${DEDUP_TOKEN_SUM}, 0) * 100.0 / (SELECT total FROM project_total), 1) AS pct_of_total_tokens
    FROM base
    GROUP BY label
    ORDER BY total_tokens DESC, call_count DESC
  `).all(...cteParams, ...params) as SessionToolStats[];

  // 실행 시간 백분위(M-7) — 평균은 21분짜리 한 번에 끌려가 대부분의 실행과 동떨어졌다. 최근접 순위:
  //   p = 순위가 q·n 이상인 가장 작은 값. 시간 기록 없는 행(0)은 뺀다(평균의 duration_ms > 0 조건과 같다).
  const pct = db.query(`
    WITH d AS (
      SELECT ${PROJECT_TOOL_LABEL_EXPR} AS label, duration_ms,
             ROW_NUMBER() OVER (PARTITION BY ${PROJECT_TOOL_LABEL_EXPR} ORDER BY duration_ms) AS rn,
             COUNT(*)     OVER (PARTITION BY ${PROJECT_TOOL_LABEL_EXPR}) AS n
      FROM requests
      WHERE ${projectClause}
        AND type = 'tool_call'
        AND tool_name IS NOT NULL
        AND (event_type IS NULL OR event_type = 'tool')
        AND duration_ms > 0
        ${tsWhereExtra}
    )
    SELECT label,
           MIN(CASE WHEN rn * 100 >= n * 50 THEN duration_ms END) AS p50,
           MIN(CASE WHEN rn * 100 >= n * 95 THEN duration_ms END) AS p95
    FROM d
    GROUP BY label
  `).all(...params) as Array<{ label: string; p50: number | null; p95: number | null }>;
  const pctByLabel = new Map(pct.map((p) => [p.label, p]));
  const withPct: ProjectToolStats[] = rows.map((r) => {
    const p = pctByLabel.get(r.tool_name);
    return { ...r, p50_duration_ms: p?.p50 ?? 0, p95_duration_ms: p?.p95 ?? 0 };
  });
  return withFailures(db, withPct, { projectName, fromTs: fromTs || undefined, toTs: toTs || undefined }, 'label', true)
    .map((r) => ({ ...r, p50_duration_ms: r.p50_duration_ms ?? 0, p95_duration_ms: r.p95_duration_ms ?? 0 }));
}
