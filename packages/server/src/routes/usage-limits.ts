/**
 * GET /api/usage/limits — 구독 한도(5시간·7일 창) 마지막 관측
 *
 * 책임:
 *   메뉴 막대·한도 게이지가 "5시간 창 n% / 주간 n%" 와 리셋 시각을 그리게, 프록시가 마지막으로 받은
 *   구독 한도 응답 헤더(anthropic-ratelimit-unified-*)를 화면용 값으로 준다.
 *
 * 응답: { success, data: { state, observed_at, stale, status, representative_claim, five_hour, seven_day, window_state, refilled_at, five_hour_full_at, source, sources } }
 *   - state               : 'ok'(한도 관측 있음) | 'none'(응답은 왔는데 한도 정보 없음 — 구독 아님) | 'unknown'(관측 없음)
 *   - observed_at         : 마지막 관측 시각(ms) — 화면은 "n분 전 기준" 으로 보인다(프록시를 거친 응답 때만 갱신).
 *   - stale               : 마지막 관측이 15분을 넘었다 — 값은 그때 것이지 지금 것이 아니다. 지금 사용률로 쓰려면 먼저 본다.
 *   - five_hour·seven_day : { used_percentage(0~100), resets_at(ms), status } | null(없음·리셋 지남)
 *   - representative_claim: 지금 묶이는 창(five_hour / seven_day)
 *   - window_state        : { five_hour, seven_day } 창 값이 null 인 이유 — 'ok' | 'reset'(리셋 지나 다음 응답 때 새 값) | 'absent'(이 창 없음).
 *                           state 가 ok 가 아니면 null. /api/status limits.detail 에도 같은 값.
 *   - refilled_at         : { five_hour, seven_day } 리셋이 지난 창의 그 리셋 시각(ms) — 화면 "15:40에 다시 찼습니다". 아니면 null.
 *   - five_hour_full_at   : 최근 30분 속도가 이어지면 5시간 창을 다 쓰는 시각(ms). 말할 근거가 없으면 null.
 *   - source·sources       : observed_at 을 준 출처('statusline' | 'proxy')와 출처마다의 값. 상태 줄 값은 메인이 더한다(api.ts,
 *                           runtime/usage-snapshot.ts) — 기억이 메인에 있어 Worker 에서 도는 이 라우트는 프록시 값만 준다.
 *   조직 ID 는 넣지 않는다. 해석 규칙은 storage queries/usage-limits.ts.
 *
 * GET /api/usage/limits/week — 7일 한도가 차 온 길. 모양은 @spyglass/types limit-week.ts.
 *
 * 의존성: @spyglass/storage getUsageLimits · getLimitWeek
 * 호출 흐름: api.ts → routes/read-routes.ts → usageLimitsRouter
 */

import { getLimitWeek, getUsageLimits } from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';

export const usageLimitsRouter: RouteHandler = (_req, db, _url, path, method) => {
  if (method !== 'GET') return null;
  if (path === '/api/usage/limits/week') return jsonResponse({ success: true, data: getLimitWeek(db, Date.now()) });
  if (path !== '/api/usage/limits') return null;
  return jsonResponse({ success: true, data: getUsageLimits(db, Date.now()) });
};
