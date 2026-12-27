/**
 * GET /api/proxy/active-sessions — 지금 프록시를 쓰는 활성 Claude 세션 수
 *
 * 책임:
 *   spyglass(데스크톱 앱 포함)를 끄기 전에 "프록시를 쓰는 활성 세션 N개가 끊깁니다" 를 경고할 수 있게
 *   활성 세션 수와 목록을 준다. 프록시 세션은 시작할 때 받은 ANTHROPIC_BASE_URL 을 계속 쓰므로
 *   서버가 꺼지면 API 호출이 실패한다.
 *
 * 응답: { success, data: { count, window_seconds, sessions: [{ session_id, project, last_request_at }] } }
 *   - window_seconds : 활성 판정 창(초). 판정 규칙은 storage queries/proxy-active-sessions.ts.
 *   - project        : 프로젝트 이름(별칭이면 대표 이름). 훅 기록이 없는 세션은 null.
 *   - last_request_at: 마지막 프록시 요청 시각(ms). 목록은 이 값 내림차순.
 *
 * 의존성: @spyglass/storage getActiveProxySessions
 * 호출 흐름: api.ts → routes/read-routes.ts → proxyActiveSessionsRouter
 */

import { getActiveProxySessions } from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';

export const proxyActiveSessionsRouter: RouteHandler = (_req, db, _url, path, method) => {
  if (path !== '/api/proxy/active-sessions' || method !== 'GET') return null;
  const { windowSeconds, sessions } = getActiveProxySessions(db, Date.now());
  return jsonResponse({
    success: true,
    data: { count: sessions.length, window_seconds: windowSeconds, sessions },
  });
};
