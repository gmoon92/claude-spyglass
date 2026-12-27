/**
 * GET /api/home/summary?today= — 홈 「자세히」 의 「요청」(최근 30분)과 「토큰」(오늘) 칸.
 *
 * 책임: 홈이 쓰는 값만 센다. 예전에는 홈이 /api/dashboard 를 기간만 바꿔 두 번 불러, 쓰지 않는 프로젝트·도구·활동 세션까지 셌다.
 *   요청: today = 오늘 자정(ms, 화면의 시간대). 없으면 서버의 자정.
 *   응답: { success, data: { at, recent: { from, to, totalRequests, p95DurationMs, errorRate },
 *           today: { from, to, totalTokens, tokensEstimated, tokenBreakdown } } }
 *   칸 이름과 값은 같은 기간의 /api/dashboard summary 와 같다. today 가 정수가 아니면 400.
 * 의존성: @spyglass/storage getStripStats·getTokenUsageTotals
 * 호출 흐름: 조회 Worker(runtime/read-worker.ts) → read-routes.ts READ_ROUTERS → homeRouter
 */

import { getStripStats, getTokenUsageTotals } from '@spyglass/storage';
import { jsonResponse, parseMsParam, type RouteHandler } from './_shared';

const RECENT_WINDOW_MS = 30 * 60 * 1000;

export const homeRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/home/summary' || method !== 'GET') return null;
  const today = parseMsParam(url.searchParams.get('today'));
  if (today === undefined) return jsonResponse({ success: false, error: 'today must be a ms epoch integer' }, 400);

  const now = Date.now();
  const recentFrom = now - RECENT_WINDOW_MS;
  const todayFrom = today ?? new Date(now).setHours(0, 0, 0, 0);
  const strip = getStripStats(db, recentFrom, now);
  const tokens = getTokenUsageTotals(db, todayFrom, now);
  return jsonResponse({
    success: true,
    data: {
      at: now,
      recent: {
        from: recentFrom, to: now,
        totalRequests: getTokenUsageTotals(db, recentFrom, now).requests,
        p95DurationMs: strip.p95_duration_ms,
        errorRate: strip.error_rate,
      },
      today: {
        from: todayFrom, to: now,
        totalTokens: tokens.tokens_total,
        tokensEstimated: tokens.estimated,
        tokenBreakdown: {
          input: tokens.tokens_input, output: tokens.tokens_output,
          cacheCreation: tokens.cache_creation_tokens, cacheRead: tokens.cache_read_tokens,
        },
      },
    },
  });
};
