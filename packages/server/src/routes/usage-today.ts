/**
 * GET /api/usage/today — 오늘 사용량(비용 무게)과 평소 대비 (4.17 F05, ADR-002 결정 3)
 *
 * 책임:
 *   메뉴 막대 ③ "오늘 평소의 1.3배" 와 홈 "오늘" 카드가 같은 숫자를 보이게, 오늘 사용량과 평소 대비를 한 번에 준다.
 *
 * 요청: ?project=<이름>(선택) — 그 프로젝트 세션의 호출만. 없으면 전체.
 * 응답: { success, data: { weight, tokens, typical_weight, ratio, days_of_history, as_of, day_start, days, top_sessions } }
 *   - weight         : 오늘 로컬 자정부터 지금까지 사용량(입력 1·출력 5·캐시 쓰기 1.25·캐시 읽기 0.1)
 *   - tokens         : 같은 범위의 원 토큰(4종 합) — 2차 글자
 *   - typical_weight : 지난 14일 중 쓴 날의 "같은 시각까지 누적" 중앙값 — 쓴 날 7일 미만이면 null
 *   - ratio          : weight / typical_weight(소수 둘째) — typical 이 null·0 이면 null(화면은 오늘 값만)
 *   - days           : 최근 14일 일별 [{ day_start, weight, tokens, sessions }](오늘 포함) — 홈 14일 막대
 *   - top_sessions   : 오늘 사용량 큰 세션 3개 [{ session_id, weight, tokens }] — 홈 비싼 세션
 *   계산 규칙은 storage queries/request/token-usage.ts getUsageToday, 무게 계수는 domain/usage-weight.ts.
 *
 * 의존성: @spyglass/storage getUsageToday
 * 호출 흐름: api.ts SYNC_ROUTERS → usageTodayRouter
 */

import { getUsageToday, resolveProjectScope } from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';

export const usageTodayRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/usage/today' || method !== 'GET') return null;
  // ?project= — 홈 프로젝트 필터와 같은 범위(별칭 포함). 없으면 전체(메뉴 막대).
  const scope = resolveProjectScope(db, url.searchParams.get('project'));
  return jsonResponse({ success: true, data: getUsageToday(db, Date.now(), scope) });
};
