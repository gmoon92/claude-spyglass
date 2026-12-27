/**
 * subagent-usage — 서브에이전트 종류 × 실제 모델별 사용량 집계 (GET /api/stats/subagents).
 *
 * 책임:
 *  - 서브에이전트 실행(agent_id) 단위로 agent_type·모델·토큰을 모아 (agent_type, model) 로 묶는다.
 *  - 모델 상한(max_tier) 초과 여부를 표시한다(허브의 CLAUDE_CODE_SUBAGENT_MODEL 상한 점검용).
 *
 * 모델·토큰의 출처:
 *  - 모델: requests.api_request_id 로 이어지는 proxy_requests.model 을 우선한다(실제 API 호출 기록).
 *    proxy 가 없을 때만 requests.model 을 쓴다. requests.model 은 서브에이전트 첫 도구 행에 부모
 *    모델이 들어가던 이력이 있어(Migration 071 참고) 단독으로는 믿지 않는다.
 *  - 토큰: 같은 api_request_id 의 proxy 실측값. 한 응답에 도구 행이 여럿이어도 api_request_id 로
 *    중복을 없앤 뒤 더한다. 프록시 기록이 없는 응답은 훅 행의 토큰으로 더한다 — 겹침 규칙은 대시보드 합계와 같다
 *    (request/token-usage.ts: 번호가 있으면 번호로만, 없으면 같은 세션의 같은 네 값을 한 번).
 *
 * 범위: Hot 테이블만(원본 보존 30일). 프로젝트 필터는 project_aliases 를 적용한다.
 *
 * 호출자: server routes/stats.ts
 */

import type { Database } from 'bun:sqlite';
import { projectNameIn } from '../project-alias';

/** 모델 등급 — 높을수록 비싸다. 상한 비교에만 쓴다. */
const TIER_ORDER = ['haiku', 'sonnet', 'opus', 'fable'] as const;
export type ModelTier = (typeof TIER_ORDER)[number];

/** 모델 ID 에서 등급을 뽑는다. 알 수 없는 모델이면 null. */
export function modelTier(model: string | null | undefined): ModelTier | null {
  if (!model) return null;
  const m = model.toLowerCase();
  for (const t of TIER_ORDER) if (m.includes(t)) return t;
  return null;
}

/** 등급 문자열 검증 — max_tier 쿼리 파라미터 해석용. */
export function parseModelTier(v: string | null | undefined): ModelTier | null {
  if (!v) return null;
  const t = v.trim().toLowerCase();
  return (TIER_ORDER as readonly string[]).includes(t) ? (t as ModelTier) : null;
}

export interface SubagentUsageOptions {
  /** ms epoch, 포함. */
  from?: number | null;
  /** ms epoch, 포함. */
  to?: number | null;
  /** 프로젝트 이름(별칭 포함으로 풀어쓴다). */
  project?: string | null;
  /** 이 등급보다 높은 모델이면 over_cap=true. 없으면 over_cap 은 null. */
  maxTier?: ModelTier | null;
}

export interface SubagentUsageRow {
  agent_type: string;
  model: string;
  /** 'proxy' = 실제 API 기록으로 판정, 'requests' = proxy 가 없어 훅 기록으로 판정 */
  model_source: 'proxy' | 'requests';
  /** 서브에이전트 실행 수(distinct agent_id) */
  runs: number;
  sessions: number;
  api_requests: number;
  tokens_input: number;
  tokens_output: number;
  cache_creation_tokens: number;
  cache_read_tokens: number;
  tokens_total: number;
  first_at: number;
  last_at: number;
  over_cap: boolean | null;
}

/** 토큰 4종 합 — 정의는 domain/token-math.ts rowTokensSql 과 같다(SQL 이 아니라 이미 더한 칸을 합칠 때 쓴다). */
function tokensTotal(r: { tokens_input: number; tokens_output: number; cache_creation_tokens: number; cache_read_tokens: number }): number {
  return r.tokens_input + r.tokens_output + r.cache_creation_tokens + r.cache_read_tokens;
}

/**
 * 서브에이전트 실행(agent_id) 단위 CTE — sub·runs·run_calls·run_model. 실행의 모델·토큰 판정의 단일 출처.
 *   1) sub: where 에 맞는 서브에이전트 행
 *   2) runs: 실행 단위 → 대표 agent_type·훅 기록 모델·시각 범위
 *   3) run_calls: 실행의 api_request_id 집합(중복 제거) ↔ proxy 실측 모델·토큰
 *   4) hook_calls: 프록시 기록이 없는 응답(중복 제거) — 토큰만 쓴다. 훅의 모델은 위에 적은 까닭으로 믿지 않는다
 *   5) run_model: 실행의 모델 = proxy 모델 중 가장 많이 쓰인 것(없으면 호출자가 훅 기록 모델로), 토큰 합(3 + 4)
 * 호출자: getSubagentUsage(종류 × 모델 집계), getSessionSubagentRuns(세션의 실행별 값).
 */
function runCtes(where: string): string {
  return `    WITH sub AS (
      SELECT r.session_id, r.agent_id, r.agent_type, r.model, r.api_request_id, r.timestamp,
             r.parent_tool_use_id, r.turn_id,
             r.event_type IN ('tool', 'assistant_response') AS counted,
             COALESCE(r.tokens_input, 0)          AS ti,
             COALESCE(r.tokens_output, 0)         AS t_out,
             COALESCE(r.cache_creation_tokens, 0) AS tcc,
             COALESCE(r.cache_read_tokens, 0)     AS tcr
        FROM requests r
       WHERE ${where}
    ),
    runs AS (
      SELECT agent_id,
             MAX(session_id)                     AS session_id,
             COALESCE(MAX(agent_type), 'unknown') AS agent_type,
             MIN(timestamp)                      AS first_at,
             MAX(timestamp)                      AS last_at,
             (SELECT s2.model FROM sub s2
               WHERE s2.agent_id = sub.agent_id AND s2.model IS NOT NULL
               GROUP BY s2.model ORDER BY COUNT(*) DESC LIMIT 1) AS hook_model
        FROM sub
       GROUP BY agent_id
    ),
    run_calls AS (
      SELECT DISTINCT sub.agent_id, p.api_request_id, p.model,
             COALESCE(p.tokens_input, 0)          AS ti,
             COALESCE(p.tokens_output, 0)         AS t_out,
             COALESCE(p.cache_creation_tokens, 0) AS tcc,
             COALESCE(p.cache_read_tokens, 0)     AS tcr
        FROM sub
        JOIN proxy_requests p ON p.api_request_id = sub.api_request_id
       WHERE sub.api_request_id IS NOT NULL
    ),
    hook_calls AS (
      SELECT agent_id, MAX(ti + t_out + tcc + tcr) AS total, ti, t_out, tcc, tcr
        FROM (
          SELECT agent_id, NULLIF(api_request_id, '') AS call_id, ti, t_out, tcc, tcr,
                 MAX(COALESCE(api_request_id, '') <> '') OVER (PARTITION BY session_id, ti, t_out, tcc, tcr) AS has_id
            FROM sub
           WHERE counted AND ti + t_out + tcc + tcr > 0
        ) h
       WHERE CASE WHEN call_id IS NULL THEN NOT has_id
                  ELSE NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = h.call_id) END
       GROUP BY agent_id, COALESCE(call_id, ti || '|' || t_out || '|' || tcc || '|' || tcr)
    ),
    run_tokens AS (
      SELECT agent_id, COUNT(*) AS api_requests, SUM(ti) AS ti, SUM(t_out) AS t_out, SUM(tcc) AS tcc, SUM(tcr) AS tcr
        FROM (SELECT agent_id, ti, t_out, tcc, tcr FROM run_calls
              UNION ALL SELECT agent_id, ti, t_out, tcc, tcr FROM hook_calls)
       GROUP BY agent_id
    ),
    run_model AS (
      SELECT t.agent_id,
             (SELECT rc2.model FROM run_calls rc2
               WHERE rc2.agent_id = t.agent_id AND rc2.model IS NOT NULL
               GROUP BY rc2.model ORDER BY COUNT(*) DESC LIMIT 1) AS proxy_model,
             t.api_requests, t.ti, t.t_out, t.tcc, t.tcr
        FROM run_tokens t
    )`;
}

/**
 * 서브에이전트 사용량을 (agent_type, model) 로 집계한다. runs 내림차순.
 */
export function getSubagentUsage(db: Database, opts: SubagentUsageOptions = {}): SubagentUsageRow[] {
  const where: string[] = ['r.agent_id IS NOT NULL'];
  const params: Array<string | number> = [];
  if (opts.from != null) { where.push('r.timestamp >= ?'); params.push(opts.from); }
  if (opts.to != null) { where.push('r.timestamp <= ?'); params.push(opts.to); }
  if (opts.project) {
    const f = projectNameIn(db, 's.project_name', opts.project);
    where.push(`r.session_id IN (SELECT s.id FROM sessions s WHERE ${f.sql})`);
    params.push(...f.params);
  }

  const sql = `
    ${runCtes(where.join(' AND '))}
    SELECT runs.agent_type                                        AS agent_type,
           COALESCE(rm.proxy_model, runs.hook_model, 'unknown')   AS model,
           CASE WHEN rm.proxy_model IS NOT NULL THEN 'proxy' ELSE 'requests' END AS model_source,
           COUNT(*)                                               AS runs,
           COUNT(DISTINCT runs.session_id)                        AS sessions,
           COALESCE(SUM(rm.api_requests), 0)                      AS api_requests,
           COALESCE(SUM(rm.ti), 0)                                AS tokens_input,
           COALESCE(SUM(rm.t_out), 0)                             AS tokens_output,
           COALESCE(SUM(rm.tcc), 0)                               AS cache_creation_tokens,
           COALESCE(SUM(rm.tcr), 0)                               AS cache_read_tokens,
           MIN(runs.first_at)                                     AS first_at,
           MAX(runs.last_at)                                      AS last_at
      FROM runs
      LEFT JOIN run_model rm ON rm.agent_id = runs.agent_id
     GROUP BY 1, 2, 3
     ORDER BY runs DESC, agent_type, model`;

  const rows = db.query(sql).all(...params) as Array<Omit<SubagentUsageRow, 'tokens_total' | 'over_cap'>>;
  const cap = opts.maxTier ? TIER_ORDER.indexOf(opts.maxTier) : -1;
  return rows.map((r) => {
    const tier = modelTier(r.model);
    return {
      ...r,
      tokens_total: tokensTotal(r),
      over_cap: cap < 0 || tier === null ? null : TIER_ORDER.indexOf(tier) > cap,
    };
  });
}

/** 세션 안 서브에이전트 실행 하나의 실제 사용량 (GET /api/sessions/:id/subagent-usage, 4.17 F26). */
export interface SessionSubagentRun {
  agent_id: string;
  agent_type: string;
  /** 이 실행을 부른 Agent 호출의 tool_use_id — 세션 상세 칩과 잇는 키. 부모를 모르면 null(훅 경로). */
  agent_tool_use_id: string | null;
  /** Agent 호출이 있던 턴. 부모를 모르면 실행 첫 행의 턴. */
  turn_id: string | null;
  model: string;
  model_source: 'proxy' | 'requests';
  api_requests: number;
  tokens_input: number;
  tokens_output: number;
  cache_creation_tokens: number;
  cache_read_tokens: number;
  tokens_total: number;
  first_at: number;
  last_at: number;
}

/** 부모를 거슬러 오르는 최대 단계. Skill·Task 가 겹겹이 있어도 이보다 깊지 않다(무한 반복 방지). */
const MAX_PARENT_DEPTH = 8;

/**
 * 세션의 서브에이전트 실행별 실제 사용량. 시작 시각 순.
 *
 * 칩 숫자(부모가 Agent 를 부른 응답의 토큰)와 달리 서브에이전트가 스스로 쓴 양이다. 모델·토큰은 runCtes 를 그대로
 * 써서 /api/stats/subagents 와 같은 값을 낸다(같은 실행이면 합이 같다).
 *
 * Agent 호출과 잇기: 실행 행의 parent_tool_use_id 를 따라 올라가 tool_name='Agent' 행을 찾는다.
 *  - 서브에이전트 안의 Skill/Task 를 부모로 가진 행은 그 Skill/Task 의 부모로 한 번 더 오른다(같은 실행 안에서만).
 *  - Agent 행은 다른 실행(또는 메인)의 것이어야 한다 — 중첩 서브에이전트는 가장 가까운 Agent 에 붙는다.
 *  - 여러 Agent 에 닿으면 가장 가까운 것, 같으면 더 많은 행이 가리키는 것.
 *  - 훅 경로 자식은 parent 가 비어 있을 수 있다(hook/persist.ts 의 모호 보류) → agent_tool_use_id=null.
 *    같은 턴에 같은 종류를 여럿 부르면 이렇게 남는 일이 많다(운영 사본 실행 39개 중 21개).
 *    칩이 같은 턴의 같은 종류를 묶어 보일 때는 (turn_id, agent_type) 로 더하면 빠짐이 없다 —
 *    운영 사본 20묶음 모두 Agent 호출 수와 실행 수가 같았다.
 */
export function getSessionSubagentRuns(db: Database, sessionId: string): SessionSubagentRun[] {
  const sql = `
    ${runCtes('r.agent_id IS NOT NULL AND r.session_id = ?')},
    up(agent_id, tid, depth) AS (
      SELECT DISTINCT agent_id, parent_tool_use_id, 0 FROM sub WHERE parent_tool_use_id IS NOT NULL
      UNION
      SELECT up.agent_id, p.parent_tool_use_id, up.depth + 1
        FROM up
        JOIN requests p ON p.tool_use_id = up.tid AND p.session_id = ?
       WHERE p.agent_id = up.agent_id
         AND p.tool_name <> 'Agent'
         AND p.parent_tool_use_id IS NOT NULL
         AND up.depth < ${MAX_PARENT_DEPTH}
    ),
    agent_hits AS (
      SELECT up.agent_id, a.tool_use_id, MAX(a.turn_id) AS turn_id, MIN(up.depth) AS depth, COUNT(*) AS hits
        FROM up
        JOIN requests a ON a.tool_use_id = up.tid AND a.session_id = ?
       WHERE a.tool_name = 'Agent'
         AND (a.agent_id IS NULL OR a.agent_id <> up.agent_id)
       GROUP BY up.agent_id, a.tool_use_id
    ),
    agent_link AS (
      SELECT agent_id, tool_use_id, turn_id FROM (
        SELECT agent_id, tool_use_id, turn_id,
               ROW_NUMBER() OVER (PARTITION BY agent_id ORDER BY depth ASC, hits DESC, tool_use_id) AS rn
          FROM agent_hits
      ) WHERE rn = 1
    )
    SELECT runs.agent_id                                          AS agent_id,
           runs.agent_type                                        AS agent_type,
           al.tool_use_id                                         AS agent_tool_use_id,
           COALESCE(al.turn_id,
             (SELECT s3.turn_id FROM sub s3
               WHERE s3.agent_id = runs.agent_id AND s3.turn_id IS NOT NULL
               ORDER BY s3.timestamp LIMIT 1))                    AS turn_id,
           COALESCE(rm.proxy_model, runs.hook_model, 'unknown')   AS model,
           CASE WHEN rm.proxy_model IS NOT NULL THEN 'proxy' ELSE 'requests' END AS model_source,
           COALESCE(rm.api_requests, 0)                           AS api_requests,
           COALESCE(rm.ti, 0)                                     AS tokens_input,
           COALESCE(rm.t_out, 0)                                  AS tokens_output,
           COALESCE(rm.tcc, 0)                                    AS cache_creation_tokens,
           COALESCE(rm.tcr, 0)                                    AS cache_read_tokens,
           runs.first_at                                          AS first_at,
           runs.last_at                                           AS last_at
      FROM runs
      LEFT JOIN run_model rm ON rm.agent_id = runs.agent_id
      LEFT JOIN agent_link al ON al.agent_id = runs.agent_id
     ORDER BY runs.first_at, runs.agent_id`;

  const rows = db.query(sql).all(sessionId, sessionId, sessionId) as Array<Omit<SessionSubagentRun, 'tokens_total'>>;
  return rows.map((r) => ({ ...r, tokens_total: tokensTotal(r) }));
}
