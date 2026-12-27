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
import { resolveProjectScope, scopeSql, type ProjectScope } from '../project-scope';
import { getToolFailures, toolLabel, type ToolFailure } from './tool-failure';
import { toolCallSource } from './tool-calls';
import { readFailureCounts, readToolSums } from './tool-hours';
import { CALL_TOKENS_COLUMN, DEDUP_TOKEN_AVG, DEDUP_TOKEN_SUM, responseRank } from './response-key';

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

function countFailures(failures: ToolFailure[], nameOf: (toolName: string, toolDetail: string) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const f of failures) {
    const name = nameOf(f.tool_name, f.tool_detail);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/**
 * SQL 집계 행에 실제 실패 수(error_count)를 채운다.
 *  - counts: 행의 tool_name 과 같은 이름으로 센 실패 수.
 *  - addMissing: 완료 행 없이 실패만 있는 도구도 행으로 보여 줄지(도구 탭). 숫자 필드는 0.
 */
function withFailures<T extends ToolStats>(
  rows: T[],
  counts: Map<string, number>,
  addMissing: boolean,
): T[] {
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
  const source = toolCallSource(db, fromTs || undefined);
  const conditions: string[] = [source.where, 'tool_name IS NOT NULL'];
  const params: (number | string)[] = [];

  if (fromTs) { conditions.push('timestamp >= ?'); params.push(fromTs); }
  if (toTs) { conditions.push('timestamp <= ?'); params.push(toTs); }
  if (scope) { const sc = scopeSql(scope); conditions.push(sc.sql); params.push(...sc.params); }

  params.push(limit.toString());

  const rows = db.query(`
    WITH base AS (
      SELECT tool_name, ${CALL_TOKENS_COLUMN}, tokens_confidence, duration_ms,
             ${responseRank('tool_name')} AS resp_rn
      FROM ${source.table}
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
  const failures = readFailureCounts(db, { fromTs: fromTs || undefined, toTs: toTs || undefined, scope, sourceOnly: true }, (name) => name);
  return withFailures(rows, failures, false);
}

export function getSessionToolStats(
  db: Database,
  sessionId: string
): SessionToolStats[] {
  const rows = db.query(`
    WITH session_total AS (
      SELECT COALESCE(${DEDUP_TOKEN_SUM}, 1) AS total
      FROM (
        SELECT ${CALL_TOKENS_COLUMN}, tokens_confidence, ${responseRank()} AS resp_rn
        FROM requests
        WHERE session_id = ?
          AND (event_type IS NULL OR event_type = 'tool')
      )
    ),
    base AS (
      SELECT tool_name, ${CALL_TOKENS_COLUMN}, tokens_confidence, duration_ms,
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
  return withFailures(rows, countFailures(getToolFailures(db, { sessionId }), (name) => name), true);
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

/** 도구가 아니면서 event_type 이 비었거나 'tool' 인 행이 있는가 — OR 로 묶으면 색인에서 그 type 의 행을 모두 훑어 나눠 찾는다. */
function hasUntaggedNonToolRows(db: Database): boolean {
  return db.query(`
    SELECT 1 FROM requests WHERE type IN ('prompt', 'system', 'response') AND event_type IS NULL
    UNION ALL
    SELECT 1 FROM requests WHERE type IN ('prompt', 'system', 'response') AND event_type = 'tool'
    LIMIT 1
  `).get() !== null;
}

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
  const summed = projectToolStatsFromHours(db, projectName, fromTs || undefined, toTs || undefined);
  if (summed) return withToolFailures(db, summed, false, projectName, fromTs, toTs);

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

  const source = toolCallSource(db, fromTs || undefined);
  // 전체 토큰은 도구가 아닌 행도 센다. 지금 훅은 그런 행을 event_type 없이 적지 않지만 옛 기록에는 있을 수 있다.
  const totalTable = source.table === 'tool_calls' && !hasUntaggedNonToolRows(db) ? 'tool_calls' : 'requests';

  const rows = db.query(`
    WITH project_total AS (
      SELECT COALESCE(${DEDUP_TOKEN_SUM}, 1) AS total
      FROM (
        SELECT ${CALL_TOKENS_COLUMN}, tokens_confidence, ${responseRank()} AS resp_rn
        FROM ${totalTable}
        WHERE ${projectClause}
          AND (event_type IS NULL OR event_type = 'tool')
          ${tsWhereExtra}
      )
    ),
    base AS (
      SELECT ${PROJECT_TOOL_LABEL_EXPR} AS label, ${CALL_TOKENS_COLUMN}, tokens_confidence, duration_ms,
             ${responseRank(PROJECT_TOOL_LABEL_EXPR)} AS resp_rn
      FROM ${source.table}
      WHERE ${projectClause}
        AND ${source.where}
        AND tool_name IS NOT NULL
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
      FROM ${source.table}
      WHERE ${projectClause}
        AND ${source.where}
        AND tool_name IS NOT NULL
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
  return withToolFailures(db, withPct, true, projectName, fromTs, toTs);
}

/** sourceOnly: 행을 원본에서 세었으면 실패도 원본이 남은 것만 센다. */
function withToolFailures(
  db: Database, rows: ProjectToolStats[], sourceOnly: boolean, projectName: string | null, fromTs?: number, toTs?: number,
): ProjectToolStats[] {
  const range = { fromTs: fromTs || undefined, toTs: toTs || undefined };
  const scope = resolveProjectScope(db, projectName);
  const counts = projectName !== null && scope === null // 빈 이름
    ? countFailures(getToolFailures(db, { ...range, projectName }), toolLabel)
    : readFailureCounts(db, { ...range, scope, sourceOnly }, toolLabel);
  return withFailures(rows, counts, true)
    .map((r) => ({ ...r, p50_duration_ms: r.p50_duration_ms ?? 0, p95_duration_ms: r.p95_duration_ms ?? 0 }));
}

/** 시간 합계(tool_runs_by_hour)로 만든 도구 탭 행. 합계로 답할 수 없는 때(사본을 덜 채움, 옛 기록)는 null. */
function projectToolStatsFromHours(db: Database, projectName: string | null, fromTs?: number, toTs?: number): ProjectToolStats[] | null {
  const scope = projectName === null ? null : resolveProjectScope(db, projectName);
  if ((projectName !== null && scope === null) || hasUntaggedNonToolRows(db)) return null;
  const sums = readToolSums(db, { fromTs, toTs, scope });
  if (!sums) return null;

  const allTokens = sums.reduce((n, s) => n + s.response_tokens, 0);
  const percent = db.query('SELECT ROUND(? * 100.0 / ?, 1) AS v'); // 반올림을 SQL 로 센 값과 같게
  return sums.filter((s) => s.tool_name !== '').map((s): ProjectToolStats => {
    const d = Float64Array.from(s.durations).sort();
    // 최근접 순위 — 순위가 q·n 이상인 가장 작은 값.
    const at = (q: number): number => (d.length === 0 ? 0 : d[Math.ceil((d.length * q) / 100) - 1]);
    return {
      tool_name: toolLabel(s.tool_name, s.tool_detail),
      call_count: s.runs,
      total_tokens: s.tokens,
      avg_tokens: s.token_runs > 0 ? s.tokens / s.token_runs : 0,
      avg_duration_ms: d.length > 0 ? d.reduce((a, b) => a + b, 0) / d.length : 0,
      max_duration_ms: d.length > 0 ? d[d.length - 1] : 0,
      error_count: 0,
      confidence_low_count: s.low_runs,
      confidence_error_count: s.error_runs,
      pct_of_total_tokens: (percent.get(s.tokens, allTokens) as { v: number }).v,
      p50_duration_ms: at(50),
      p95_duration_ms: at(95),
    };
  }).sort((a, b) => b.total_tokens - a.total_tokens || b.call_count - a.call_count || (a.tool_name < b.tool_name ? -1 : 1));
}
