/**
 * 전체 기간 도구 통계의 짧은 캐시.
 *
 * 책임: 완료된 도구 호출 전부(10만 행 이상)를 응답별로 묶어 세는 0.2초짜리 집계를 30초에 한 번만 한다.
 *   서버가 한 스레드라 이 집계가 도는 동안 프록시를 쓰는 세션이 모두 멈춘다. 비용이 정렬에 있어 색인으로는 줄지 않는다.
 * 의존성: @spyglass/storage getToolStats
 * 호출 흐름: routes/stats.ts(GET /api/stats/tools — TUI 가 몇 초마다 부른다), routes/dashboard.ts(기간·프로젝트를 고르지 않았을 때)
 */

import type { Database } from 'bun:sqlite';
import { getToolStats, type ToolStats } from '@spyglass/storage';
import { LIST_MAX_LIMIT } from './_shared';

const TTL_MS = 30_000;

let cache: { db: Database; rows: ToolStats[]; at: number } | null = null;

/** 전체 기간 도구 통계(호출 많은 순)에서 앞 limit 행. 최대 30초 전 값이다. */
export function getAllTimeToolStats(db: Database, limit: number): ToolStats[] {
  const now = Date.now();
  if (!cache || cache.db !== db || now - cache.at >= TTL_MS) {
    cache = { db, rows: getToolStats(db, LIST_MAX_LIMIT + 1), at: now };
  }
  return cache.rows.slice(0, limit);
}

/** 캐시를 바로 비운다 — 같은 DB 에 행을 더한 뒤 다시 읽는 테스트용(dashboard.ts invalidateDashboardCacheNow 가 부른다). */
export function clearToolStatsCache(): void {
  cache = null;
}
