/**
 * Observability Metrics — Tier 1: 모델/세션 사용량 지표.
 *
 * 변경 이유: 모델 비교/컨텍스트 진단 정책 변경 시 함께 손이 가는 묶음.
 *  - getModelUsageStats          (Donut)
 *  - getModelCacheMatrix         (모델별 캐시 적중률 매트릭스)
 *  - getSessionContextUsage      (세션 final 토큰 = 컨텍스트 사용률 분포 입력)
 */

import type { Database } from 'bun:sqlite';
import { resolveProjectScope } from '../project-scope';
import { getTokenUsageByModel } from '../request/token-usage';
import { buildTimeWindow } from './_shared';
import type {
  ModelUsageRow,
  ModelCacheMatrixRow,
  SessionContextUsageRow,
} from './types';

/**
 * 1) 모델 사용량 비율 (Donut)
 *
 * - 대시보드 '요청·토큰' 과 같은 호출 목록(token-usage getTokenUsageByModel): 프록시 실측 + 프록시 기록이 없는 호출의
 *   훅 추정(응답 단위 중복 제거). 토큰 = 4종 합(캐시 포함).
 * - 예전에는 prompt 행을 셌다 — prompt 행 usage 는 직전 턴 마지막 호출 값이라 그 프롬프트의 값이 아니고
 *   응답 행과 겹친다(token-usage.ts 머리말). 4.17 P1(ADR-002 결정 4)에서 같은 출처로 맞췄다.
 * - percentage 는 응답 단계에서 계산(요청 수 기준).
 * - 홈 「모델별 사용량」 의 출처라 원본이 지워진 기간의 합계까지 센다(「비싼 세션」 과 같은 범위).
 * - project 지정 시 그 프로젝트(별칭 포함) 세션의 호출만(resolveProjectScope).
 */
export function getModelUsageStats(
  db: Database,
  fromTs?: number,
  toTs?: number,
  project?: string
): ModelUsageRow[] {
  const scope = resolveProjectScope(db, project);
  return getTokenUsageByModel(db, fromTs, toTs, scope, true).map((m) => ({
    model: m.model,
    request_count: m.requests,
    total_tokens: m.tokens_total,
    avg_tokens: m.requests > 0 ? m.tokens_total / m.requests : 0,
    weight: m.weight,
  }));
}

/**
 * 2) 모델별 캐시 적중률 매트릭스
 *
 * - 행: model / 열: total_input(캐시 아닌 입력) / cache_read / cache_create
 * - 출처는 도넛과 같은 호출 목록(getTokenUsageByModel). 예전 prompt 행 합은 위 도넛 설명과 같은 이유로 버렸다.
 * - 적중률은 응답 단계에서 domain/token-math.ts cacheHitRate 하나로 계산(분모에 캐시 쓰기 포함 — 다른 화면과 같은 식).
 */
export function getModelCacheMatrix(
  db: Database,
  fromTs?: number,
  toTs?: number
): ModelCacheMatrixRow[] {
  return getTokenUsageByModel(db, fromTs, toTs)
    .map((m) => ({
      model: m.model,
      total_input: m.tokens_input,
      cache_read: m.cache_read_tokens,
      cache_create: m.cache_creation_tokens,
    }))
    .sort((a, b) => (b.total_input + b.cache_read) - (a.total_input + a.cache_read));
}

/**
 * 3) 컨텍스트 사용률 분포 — 세션 단위 final 토큰
 *
 * - 세션의 마지막 prompt 레코드의 (tokens_input + cache_read + cache_creation)
 *   = 그 시점에 모델이 받은 입력 컨텍스트 크기
 * - 무엇으로 나눌지는 라우트 단계에서 정한다(usage/context-basis.ts).
 *   그것을 정하는 anthropic_beta 와 버전의 이름표를 같은 turn의 proxy_requests 에서 함께 반환한다.
 * - 버킷화도 라우트 단계 (서비스 로직)
 *
 * anthropic_beta: 그 턴의 첫 proxy_request 1건만 채택.
 *   (한 turn 안에서는 동일 클라이언트가 같은 헤더로 호출하므로 첫 행이 대표.) turn_id가 없으면 NULL.
 *   세션의 마지막 prompt 를 고른 뒤 그 턴만 찾는다 — 모든 턴의 첫 행을 먼저 만들면 proxy_requests 전체를 읽는다.
 */
export function getSessionContextUsage(
  db: Database,
  fromTs?: number,
  toTs?: number
): SessionContextUsageRow[] {
  const params: number[] = [];
  const conds = ["r.type = 'prompt'", "r.tokens_confidence = 'high'"];
  conds.push(...buildTimeWindow('r.timestamp', fromTs, toTs, params));

  return db.query(`
    WITH ranked AS (
      SELECT
        r.session_id,
        r.model,
        r.turn_id,
        r.timestamp AS at,
        (COALESCE(r.tokens_input, 0) + COALESCE(r.cache_read_tokens, 0) + COALESCE(r.cache_creation_tokens, 0)) AS final_tokens,
        ROW_NUMBER() OVER (PARTITION BY r.session_id ORDER BY r.timestamp DESC) AS rn
      FROM requests r
      WHERE ${conds.join(' AND ')}
    )
    SELECT session_id, model,
           (SELECT p.anthropic_beta FROM proxy_requests p
             WHERE p.turn_id = ranked.turn_id ORDER BY p.timestamp ASC LIMIT 1) AS anthropic_beta,
           (SELECT p.client_user_agent FROM proxy_requests p
             WHERE p.turn_id = ranked.turn_id ORDER BY p.timestamp ASC LIMIT 1) AS version,
           at,
           final_tokens
    FROM ranked
    WHERE rn = 1 AND final_tokens > 0
  `).all(...params) as SessionContextUsageRow[];
}
