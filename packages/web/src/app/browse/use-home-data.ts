/**
 * app/browse/use-home-data.ts — 홈 2·3차 자리 데이터: 기간을 따르는 것과 제 기간이 고정인 것을 나눠 읽는다 (5.2 4b-3, B1·D2)
 *
 * 책임:
 *  - 기간 단추를 따르는 것(B1): 모델별 사용량(/api/metrics/model-usage), 토큰 많이 쓴 요청(/api/requests/top 3건).
 *    (비싼 세션은 use-top-usage-sessions.)
 *  - 제 기간이 고정인 것(D2): 「자세히」 「요청」 칸 = 최근 30분 요약(/api/dashboard?from=지금-30분),
 *    「토큰」 칸 = 오늘 토큰 4종(/api/dashboard?from=오늘 자정)·캐시 적중률(/api/stats/cache?오늘).
 *    홈은 늘 모든 프로젝트(K2) — project 를 붙이지 않는다.
 *  - 다시 읽기: 기간이 바뀌면 기간 몫만, SSE 재연결(resyncs)이면 전부, 새 요청이 들어오면(liveKey) 1.5초 모아 전부.
 *  - 예전 useDashboardData(5.2 에서 걷어냄 — 기간 하나로 요약·캐시·도넛을 다 읽음)를 홈에서 쓰지 않는다 — 요약·캐시가 기간을 따라가
 *    머리의 「오늘」·「최근 30분」 과 어긋났다.
 *
 * 의존성: api/fetchers(fetchDashboard·fetchCacheStats), features/dashboard/metrics-fetchers(fetchModelUsage),
 *   app/compute-range(rangeToParams·rangeToMetricParams·buildModelUsageParams).
 * 호출 흐름: HomeLayout → useHomeData({ activeRange, resyncs, liveKey }) → ModelUsageBars · HomeDetail
 */
import { useEffect, useState } from 'react';
import type { ActiveRange } from '../../stores/app-store';
import { fetchCacheStats, fetchDashboard } from '../../api/fetchers';
import { fetchModelUsage } from '../../features/dashboard/metrics-fetchers';
import type { CacheStats } from '../../features/dashboard/cache-stats';
import { buildModelUsageParams, rangeToMetricParams, rangeToParams } from '../compute-range';

/** 「요청」 칸 기간 — 최근 30분(시안 「요청 최근 30분」). */
export const RECENT_WINDOW_MS = 30 * 60 * 1000;
/** 토큰 많이 쓴 요청 수(H17 — 3건 승인). */
export const TOP_REQUESTS_LIMIT = 3;
/** 새 요청 버스트를 모으는 시간. */
const LIVE_DEBOUNCE_MS = 1500;
const TIMEOUT_MS = 8000;

/** 「요청」 칸 — 최근 30분 요약. */
export interface RecentSummary {
  totalRequests: number;
  p95DurationMs: number | null;
  errorRate: number | null;
}

/** 「토큰」 칸 — 오늘 토큰 4종과 합. */
export interface TodayTokens {
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
  total: number;
  estimated: boolean;
}

/** 토큰 많이 쓴 요청 한 줄. */
export interface TopRequest {
  id: string;
  sessionId: string;
  tokens: number;
  /** 도구 이름 — 도구 호출이 아니면 null(호출처가 유형으로). */
  toolName: string | null;
  type: string | null;
}

export interface HomeData {
  modelUsage: unknown[];
  modelUsageReady: boolean;
  /** 첫 응답 전 undefined, 실패 null. */
  topRequests: TopRequest[] | null | undefined;
  recent: RecentSummary | null | undefined;
  todayTokens: TodayTokens | null | undefined;
  todayCache: CacheStats | null | undefined;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function localMidnight(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** /api/dashboard summary → 「요청」 칸. */
export function toRecentSummary(summary: unknown): RecentSummary | null {
  if (!isObj(summary)) return null;
  return { totalRequests: num(summary.totalRequests), p95DurationMs: numOrNull(summary.p95DurationMs), errorRate: numOrNull(summary.errorRate) };
}

/** /api/dashboard summary.tokenBreakdown → 「토큰」 칸. 옛 서버(분해 없음)면 null. */
export function toTodayTokens(summary: unknown): TodayTokens | null {
  if (!isObj(summary) || !isObj(summary.tokenBreakdown)) return null;
  const b = summary.tokenBreakdown;
  return {
    input: num(b.input), output: num(b.output), cacheCreation: num(b.cacheCreation), cacheRead: num(b.cacheRead),
    total: num(summary.totalTokens), estimated: summary.tokensEstimated === true,
  };
}

/** /api/requests/top data → 줄. */
export function toTopRequests(raw: unknown): TopRequest[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.filter(isObj)
    .filter((r) => typeof r.id === 'string' && typeof r.session_id === 'string')
    .map((r) => ({
      id: r.id as string,
      sessionId: r.session_id as string,
      tokens: num(r.tokens_total),
      toolName: typeof r.tool_name === 'string' && r.tool_name ? r.tool_name : null,
      type: typeof r.type === 'string' ? r.type : null,
    }));
}

async function fetchTopRequests(range: { from?: number; to?: number }, signal: AbortSignal): Promise<TopRequest[] | null> {
  const qs = new URLSearchParams();
  if (range.from != null) qs.set('from', String(range.from));
  if (range.to != null) qs.set('to', String(range.to));
  qs.set('limit', String(TOP_REQUESTS_LIMIT));
  try {
    const res = await fetch(`/api/requests/top?${qs}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) return null;
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    return json.success ? toTopRequests(json.data) : null;
  } catch {
    return null;
  }
}

export interface UseHomeDataOptions {
  activeRange: ActiveRange;
  /** SSE 재연결 횟수 — 바뀌면 전부 다시 읽는다. */
  resyncs: number;
  /** 새 요청 신호(피드 맨 앞 id). 빈 문자열이면 아직 없음. */
  liveKey: string;
}

export function useHomeData({ activeRange, resyncs, liveKey }: UseHomeDataOptions): HomeData {
  const [modelUsage, setModelUsage] = useState<unknown[]>([]);
  const [modelUsageReady, setModelUsageReady] = useState(false);
  const [topRequests, setTopRequests] = useState<TopRequest[] | null | undefined>(undefined);
  const [recent, setRecent] = useState<RecentSummary | null | undefined>(undefined);
  const [todayTokens, setTodayTokens] = useState<TodayTokens | null | undefined>(undefined);
  const [todayCache, setTodayCache] = useState<CacheStats | null | undefined>(undefined);
  // 새 요청 신호는 1.5초 모아 한 번 — 버스트마다 읽지 않는다. 첫 값(빈 문자열)은 신호가 아니다.
  const [liveTick, setLiveTick] = useState(0);
  useEffect(() => {
    if (!liveKey) return;
    const id = setTimeout(() => setLiveTick((n) => n + 1), LIVE_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [liveKey]);

  // 기간을 따르는 것 — 모델별 사용량·토큰 많이 쓴 요청.
  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    void fetchModelUsage(buildModelUsageParams(rangeToMetricParams(activeRange), null), signal).then((rows) => {
      if (signal.aborted) return;
      setModelUsage(Array.isArray(rows) ? rows : []);
      setModelUsageReady(true);
    });
    const p = rangeToParams(activeRange) as { from?: number; to?: number };
    void fetchTopRequests({ from: p.from, to: p.to }, signal).then((rows) => {
      if (!signal.aborted) setTopRequests(rows);
    });
    return () => ctrl.abort();
  }, [activeRange, resyncs, liveTick]);

  // 제 기간이 고정인 것 — 최근 30분 요약, 오늘 토큰·캐시. 기간 단추와 무관하다(D2).
  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const now = Date.now();
    void fetchDashboard({ from: now - RECENT_WINDOW_MS, to: now }, signal, null).then((d) => {
      if (!signal.aborted) setRecent(d ? toRecentSummary(d.summary) : null);
    });
    const today = { from: localMidnight(now), to: now };
    void fetchDashboard(today, signal, null).then((d) => {
      if (!signal.aborted) setTodayTokens(d ? toTodayTokens(d.summary) : null);
    });
    void fetchCacheStats(today, signal, null).then((c) => {
      if (!signal.aborted) setTodayCache((c as unknown as CacheStats | null) ?? null);
    });
    return () => ctrl.abort();
  }, [resyncs, liveTick]);

  return { modelUsage, modelUsageReady, topRequests, recent, todayTokens, todayCache };
}
