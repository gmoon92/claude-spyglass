/**
 * 세션 목록용 현재 컨텍스트 % 일괄 조회 라우트 (ux-clarity F1).
 *
 * @description
 *   변경 이유: "세션 목록 행에 컨텍스트 사용률을 어떤 형태로 줄지" 정책 변경.
 *   사이드바는 고른 프로젝트의 세션들을 한 번에 그리므로 세션마다 /api/sessions/:id 를 부르지 않고
 *   id 묶음으로 한 번에 받는다. 판정(현재 값·임계·압축 후 측정 대기)은 metrics detectCurrentContext 를 쓴다 —
 *   detectContextSaturation(세션 상세 도넛·배지)의 현재 값 부분과 같은 함수라 같은 값이다. 세션 최고점은 싣지 않으므로
 *   읽지 않는다(최고점 조회가 큰 세션의 proxy 행을 모두 읽어 53세션에 2초+ 걸렸다, 5.2 성능 3a-2).
 *
 *   포함 라우트 (1개):
 *   - GET /api/sessions/context?ids=a,b,c   (최대 MAX_IDS 개)
 *       data: { [session_id]: { latest_pct, latest_context_tokens, latest_at, stage, awaiting_post_compact } }
 *       본체 요청이 없는 세션(값 없음)은 맵에서 빠진다.
 *
 *   `/api/sessions/:id` catch-all 보다 먼저 등록해야 한다(api.ts).
 *   소비자: web features/browse/use-sessions-context.ts → SessionRow 컨텍스트 칩.
 *   의존: @spyglass/metrics detectCurrentContext
 */

import { currentBasis, detectCurrentContext } from '@spyglass/metrics';
import type { ContextBasis } from '@spyglass/types';
import { jsonResponse, type RouteHandler } from './_shared';

/** 한 번에 받을 세션 수 상한 — 사이드바 한 프로젝트 분량. 세션마다 쿼리 몇 개라 이 이상은 나눠 부른다. */
export const MAX_IDS = 100;

export interface SessionContextItem {
  latest_pct: number;
  /** latest_pct 를 나눈 값. */
  basis: ContextBasis | null;
  latest_context_tokens: number;
  latest_at: number | null;
  stage: 'warn' | 'critical' | null;
  awaiting_post_compact: boolean;
}

export const sessionsContextRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/sessions/context' || method !== 'GET') return null;

  const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) return jsonResponse({ success: false, error: 'ids is required' }, 400);
  if (ids.length > MAX_IDS) return jsonResponse({ success: false, error: `ids must be at most ${MAX_IDS}` }, 400);

  const data: Record<string, SessionContextItem> = {};
  for (const id of ids) {
    const sat = detectCurrentContext(db, id);
    if (!(sat.latest_context_tokens > 0)) continue;
    data[id] = {
      latest_pct: sat.latest_pct,
      basis: currentBasis(sat),
      latest_context_tokens: sat.latest_context_tokens,
      latest_at: sat.latest_at,
      stage: sat.stage,
      awaiting_post_compact: sat.awaiting_post_compact,
    };
  }
  return jsonResponse({ success: true, data });
};
