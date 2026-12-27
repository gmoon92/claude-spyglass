/**
 * /api/dashboard 라우트 — 대시보드 위젯이 쓰는 집계 묶음.
 *
 * 캐시는 여기 두지 않는다 — 서버에서는 runtime/answer-cache.ts 가 기간마다 마지막 답을 들고 있다.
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
  projectAliasNumbers,
  resolveProjectScope,
} from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';
import { getAllTimeToolStats } from './tool-stats-cache';

/** 프로젝트 행마다 가리기 별칭 번호(project_alias_no)를 붙인다(Migration 081, storage projectAliasNumbers). */
function withAliasNo<T extends { project_name: string }>(db: Database, rows: T[]): Array<T & { project_alias_no: number | null }> {
  const nums = projectAliasNumbers(db);
  return rows.map((r) => ({ ...r, project_alias_no: nums.get(r.project_name) ?? null }));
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
    return jsonResponse({ success: true, data });
  }

  return null;
};


