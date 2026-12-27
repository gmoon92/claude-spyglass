/**
 * /api/dashboard 라우트 + 대시보드 응답 캐시.
 *
 * @description
 *   srp-redesign Phase 2: api.ts(406줄) 분해 결과.
 *   변경 이유: "대시보드 위젯 구성·캐시 TTL 변경" — 한 곳에 응집.
 *
 *   캐시는 모듈-스코프 변수로 관리. SSE/proxy 흐름이 INSERT 시 `invalidateDashboardCache()`를
 *   호출하여 다음 요청에서 fresh 응답 보장 (TTL 30s 안이라도 무효화).
 *
 *   외부 노출 함수: invalidateDashboardCache() — proxy/handler.ts·hook 등이 import.
 *   외부 호환 보장을 위해 api.ts에서도 re-export.
 */

import type { Database } from 'bun:sqlite';
import {
  getActiveSessions,
  getAvgPromptDurationMs,
  getProjectStats,
  getRequestStats,
  getRequestStatsByType,
  getSessionStats,
  getStripStats,
  getTokenUsageTotals,
  getToolStats,
  LIVE_STALE_THRESHOLD_MS,
  projectAliasNumbers,
  resolveProjectScope,
} from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';
import { clearToolStatsCache, getAllTimeToolStats } from './tool-stats-cache';

/** 프로젝트 행마다 가리기 별칭 번호(project_alias_no)를 붙인다(Migration 081, storage projectAliasNumbers). */
function withAliasNo<T extends { project_name: string }>(db: Database, rows: T[]): Array<T & { project_alias_no: number | null }> {
  const nums = projectAliasNumbers(db);
  return rows.map((r) => ({ ...r, project_alias_no: nums.get(r.project_name) ?? null }));
}

// =============================================================================
// 모듈 스코프 캐시 (변경 이유 단일: TTL · 캐시 키 정책)
// =============================================================================

const DASHBOARD_CACHE_TTL = 30_000;
/** 캐시 무효화 debounce 윈도우 (perf pass) — 활성 세션의 hook 폭풍 중 TTL이 무력화되는 회귀 차단. */
const INVALIDATE_DEBOUNCE_MS = 5_000;

/**
 * 캐시는 DB 연결별로 구분한다 — 키(기간·라이브 버킷)만 보면 다른 DB 로 부른 직전 결과를 돌려준다
 * (같은 프로세스에서 DB 를 바꿔 가며 부르는 테스트가 순서·시간에 따라 실패하던 원인, 2026-12-07).
 */
let _dashboardCache: { db: unknown; key: string; data: unknown; ts: number } | null = null;
let _invalidateTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 대시보드 응답 캐시 무효화 — debounce 적용 (perf pass).
 *
 * 배경: 활성 세션 중 매 hook 이벤트마다 무효화되면 TTL 30s 캐시가 사실상 0% hit율로 작동.
 *   결과적으로 매 /api/dashboard 요청이 9개 직렬 storage 쿼리를 재실행 → Bun 이벤트 루프
 *   포화 → 다른 HTTP 요청 stalled.
 *
 * 정책: 첫 무효화 신호 도착 시 5s 타이머 시작. 그 안에 추가 신호가 와도 타이머는 그대로 유지
 *   (extend 안 함 — 'leading-trailing' 패턴이 아니라 'trailing only' 시간 윈도우). 타이머 만료 시
 *   _dashboardCache = null. 결과: 가장 활발한 세션에서도 캐시는 최소 5s마다 한 번만 비워짐.
 *
 * 호출자: dispatch.ts(/collect), events.ts(Stop 훅), proxy/handler/broadcast.ts(proxy INSERT).
 */
export function invalidateDashboardCache(): void {
  // 이미 타이머가 돌고 있으면 추가 신호는 흡수 — 무효화는 한 윈도우에 1회만 발생.
  if (_invalidateTimer !== null) return;
  _invalidateTimer = setTimeout(() => {
    _dashboardCache = null;
    _invalidateTimer = null;
  }, INVALIDATE_DEBOUNCE_MS);
}

/** 이 스레드의 대시보드 캐시만 바로 비운다 — 조회 Worker 용(runtime/read-worker.ts). */
export function dropDashboardCache(): void {
  _dashboardCache = null;
}

/**
 * 테스트/긴급 무효화용 — debounce 우회 + 즉시 캐시 null.
 * 운영 흐름에서는 invalidateDashboardCache()를 우선 사용.
 */
export function invalidateDashboardCacheNow(): void {
  if (_invalidateTimer !== null) {
    clearTimeout(_invalidateTimer);
    _invalidateTimer = null;
  }
  _dashboardCache = null;
  clearToolStatsCache();
}

// =============================================================================
// 라우트
// =============================================================================

export const dashboardRouter: RouteHandler = (_req, db: Database, url, path, method) => {
  // GET /api/dashboard
  if (path === '/api/dashboard' && method === 'GET') {
    const now = Date.now();
    const fromTs = url.searchParams.get('from') ? parseInt(url.searchParams.get('from')!, 10) : undefined;
    const toTs = url.searchParams.get('to') ? parseInt(url.searchParams.get('to')!, 10) : undefined;
    // ?project= — 지표·요청 유형·도구·라이브 세션을 그 프로젝트로 좁힌다(프로젝트 선택 전체 적용).
    //   projects(왼쪽 프로젝트 표)는 고를 대상이라 늘 전체. 비우면 기존 전체 집계 그대로.
    const project = url.searchParams.get('project')?.trim() || null;

    // 캐시 키에 날짜 범위 + 라이브 술어 시간 버킷 포함.
    // 시간 버킷(floor(now/STALE_THRESHOLD)) 변경 = stale 경계 통과 → 자연 무효화.
    // 이렇게 하면 INSERT 트리거 외에도 시간 흐름만으로 LIVE 카운트가 줄어들 때 fresh 응답을 받는다.
    const liveBucket = Math.floor(now / LIVE_STALE_THRESHOLD_MS);
    const cacheKey = `${fromTs || 'all'}-${toTs || 'all'}-${liveBucket}-${project ?? '*'}`;
    if (_dashboardCache && _dashboardCache.db === db && _dashboardCache.key === cacheKey && now - _dashboardCache.ts < DASHBOARD_CACHE_TTL) {
      return jsonResponse({ success: true, data: _dashboardCache.data });
    }

    // now를 한 응답 안에서 1회 결정 → 모든 LIVE 카운트가 같은 시각 기준으로 일관 보장.
    const scope = resolveProjectScope(db, project);
    const sessionStats = getSessionStats(db, now, fromTs, toTs, project ?? undefined);
    const requestStats = getRequestStats(db, fromTs, toTs, scope);
    const projectStats = getProjectStats(db, 5, now, fromTs, toTs);
    const toolStats = fromTs || toTs || scope
      ? getToolStats(db, 5, fromTs, toTs, scope)
      : getAllTimeToolStats(db, 5);
    const typeStats = getRequestStatsByType(db, fromTs, toTs, scope);
    const activeSessions = getActiveSessions(db, now).filter((s) => !scope || scope.sessionIds.has(s.id));
    const _avgRaw = getAvgPromptDurationMs(db, fromTs, toTs, scope);
    const avgDurationMs = _avgRaw > 0 ? Math.round(_avgRaw) : null;
    const stripStats = getStripStats(db, fromTs, toTs, scope);
    // 요청·토큰(ux-clarity A6): 요청 = 모델 API 호출 수, 토큰 = 캐시 포함 전체. 프록시 실측 우선,
    // 프록시를 거치지 않은 세션은 훅 추정(tokensEstimated). requests(getRequestStats)는 기존 위젯용으로 둔다.
    const tokenUsage = getTokenUsageTotals(db, fromTs, toTs, scope);

    const data = {
      /** 집계를 좁힌 프로젝트(없으면 null = 모든 프로젝트). projects 는 늘 전체. */
      project,
      summary: {
        totalSessions: sessionStats.total_sessions,
        totalRequests: tokenUsage.requests,
        totalTokens: tokenUsage.tokens_total,
        tokensEstimated: tokenUsage.estimated,
        estimatedTokens: tokenUsage.estimated_tokens,
        tokenBreakdown: {
          input: tokenUsage.tokens_input,
          output: tokenUsage.tokens_output,
          cacheCreation: tokenUsage.cache_creation_tokens,
          cacheRead: tokenUsage.cache_read_tokens,
        },
        activeSessions: activeSessions.length,
        avgDurationMs,
        p95DurationMs: stripStats.p95_duration_ms,
        errorRate: stripStats.error_rate,
      },
      sessions: sessionStats,
      requests: requestStats,
      // 5.0.1 E5: 왼쪽 프로젝트 목록의 가리기 별칭 '프로젝트 n' 번호(합쳐진 이름은 대표 번호). 없으면 null.
      projects: withAliasNo(db, projectStats),
      tools: toolStats,
      types: typeStats,
      active: activeSessions,
    };
    _dashboardCache = { db, key: cacheKey, data, ts: now };
    return jsonResponse({ success: true, data });
  }

  return null;
};


