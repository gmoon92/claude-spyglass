/**
 * app/browse/use-home-data.ts — 홈 2·3차 자리 데이터: 기간을 따르는 것과 제 기간이 고정인 것을 나눠 읽는다 (5.2 4b-3, B1·D2)
 *
 * 책임:
 *  - 기간 단추를 따르는 것(B1): 모델별 사용량(/api/metrics/model-usage), 토큰 많이 쓴 요청(/api/requests/top 3건).
 *    (비싼 세션은 use-top-usage-sessions.)
 *  - 제 기간이 고정인 것(D2): 「자세히」 「요청」 칸 = 최근 30분 요약, 「토큰」 칸 = 오늘 토큰 4종(둘 다 /api/home/summary 한 번)·
 *    캐시 적중률(/api/stats/cache?오늘). 예전에는 숫자 몇 개를 얻으려고 /api/dashboard 전체를 두 번 불렀다(5.3.2).
 *    홈은 늘 모든 프로젝트(K2) — project 를 붙이지 않는다.
 *  - 다시 읽기: 기간이 바뀌면 기간 몫만, SSE 재연결(resyncs)이면 전부, 새 요청이 들어오면(liveKey) 간격을 두고 전부(lib/live-pace).
 *  - 30분 막대의 빈 구간: 끊긴 동안의 요청은 라이브로 오지 않으므로 다시 이을 때마다 최근 30분 요청을 한 번 받는다(missed).
 *    수천 건일 수 있어 막대가 보일 때만(detailOpen) 읽는다.
 *  - 예전 useDashboardData(5.2 에서 걷어냄 — 기간 하나로 요약·캐시·도넛을 다 읽음)를 홈에서 쓰지 않는다 — 요약·캐시가 기간을 따라가
 *    머리의 「오늘」·「최근 30분」 과 어긋났다.
 *
 * 의존성: api/fetchers(fetchCacheStats), lib/reread-stale·live-pace, features/dashboard/metrics-fetchers(fetchModelUsage),
 *   app/compute-range(rangeToParams·rangeToMetricParams·buildModelUsageParams·rangeKey), stores/view-store(받은 값).
 * 호출 흐름: HomeLayout → useHomeData({ activeRange, resyncs, liveKey, detailOpen }) → ModelUsageBars · HomeDetail
 */
import { useState } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import type { ActiveRange } from '../../stores/app-store';
import { fetchCacheStats, fetchRequestsResult } from '../../api/fetchers';
import { useLivePace } from '../../lib/live-pace';
import { noteAnswer, noteBusy, readRereadingStale, type OnNote } from '../../lib/reread-stale';
import { fetchModelUsage } from '../../features/dashboard/metrics-fetchers';
import type { CacheStats } from '../../features/dashboard/cache-stats';
import { useKept, viewKey } from '../../stores/view-store';
import { buildModelUsageParams, dayKey, rangeKey, rangeToMetricParams, rangeToParams } from '../compute-range';

/** 토큰 많이 쓴 요청 수(H17 — 3건 승인). */
export const TOP_REQUESTS_LIMIT = 3;
/** 막대가 보이는 기간. */
const RECENT_MS = 30 * 60_000;
/** 그 기간의 요청을 다 받는 수(서버 상한) — 모자라면 막대 가운데가 비어 일이 없던 것처럼 보인다. */
const MISSED_LIMIT = 5000;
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
  /** 그 요청이 든 턴 — 모르면 null(세션만 연다). */
  turnId: string | null;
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
  /** 다시 이은 뒤 받은 최근 30분 요청 — 라이브 행과 겹칠 수 있어 id 로 합친다. 아직 받지 않았으면 undefined. */
  missed: MissedRows | undefined;
}

type MissedRows = ReadonlyArray<{ id: string; timestamp: number }>;
const NONE: MissedRows = [];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function localMidnight(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** /api/home/summary recent → 「요청」 칸. */
export function toRecentSummary(summary: unknown): RecentSummary | null {
  if (!isObj(summary)) return null;
  return { totalRequests: num(summary.totalRequests), p95DurationMs: numOrNull(summary.p95DurationMs), errorRate: numOrNull(summary.errorRate) };
}

/** /api/home/summary today → 「토큰」 칸. 분해가 없으면 null. */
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
      turnId: typeof r.turn_id === 'string' && r.turn_id ? r.turn_id : null,
      tokens: num(r.tokens_total),
      toolName: typeof r.tool_name === 'string' && r.tool_name ? r.tool_name : null,
      type: typeof r.type === 'string' ? r.type : null,
    }));
}

/** 집계 한 건 — 실패는 null. 지난 값·바쁨은 onNote 로 알린다. */
async function getData(url: string, signal: AbortSignal, onNote: OnNote): Promise<unknown> {
  try {
    const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) {
      await noteBusy(res, onNote);
      return null;
    }
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    noteAnswer(json, onNote);
    return json.success ? json.data : null;
  } catch {
    return null;
  }
}

/** 「요청」·「토큰」 칸 — 최근 30분과 오늘(자정은 이 컴퓨터의 시간대라 화면이 준다). */
async function fetchHomeSummary(now: number, signal: AbortSignal, onNote: OnNote): Promise<{ recent: RecentSummary | null; today: TodayTokens | null } | null> {
  const data = await getData(`/api/home/summary?today=${localMidnight(now)}`, signal, onNote);
  return isObj(data) ? { recent: toRecentSummary(data.recent), today: toTodayTokens(data.today) } : null;
}

async function fetchTopRequests(range: { from?: number; to?: number }, signal: AbortSignal, onNote: OnNote): Promise<TopRequest[] | null> {
  const qs = new URLSearchParams();
  if (range.from != null) qs.set('from', String(range.from));
  if (range.to != null) qs.set('to', String(range.to));
  qs.set('limit', String(TOP_REQUESTS_LIMIT));
  return toTopRequests(await getData(`/api/requests/top?${qs}`, signal, onNote));
}

export interface UseHomeDataOptions {
  activeRange: ActiveRange;
  /** SSE 재연결 횟수 — 바뀌면 전부 다시 읽는다. */
  resyncs: number;
  /** 새 요청 신호(피드 맨 앞 id). 빈 문자열이면 아직 없음. */
  liveKey: string;
  /** 「자세히」가 펼쳐져 막대가 보이나. */
  detailOpen: boolean;
}

/** 화면 저장소 열쇠 — 카드가 언제 센 값인지(components/AsOf) 읽을 때도 쓴다. */
export const homeViews = {
  modelUsage: (range: ActiveRange) => viewKey('model-usage', rangeKey(range)),
  topRequests: (range: ActiveRange) => viewKey('top-requests', rangeKey(range)),
  recent: () => viewKey('recent'),
  todayTokens: () => viewKey('today-tokens', dayKey()),
  todayCache: () => viewKey('today-cache', dayKey()),
};

export function useHomeData({ activeRange, resyncs, liveKey, detailOpen }: UseHomeDataOptions): HomeData {
  // 받은 값은 화면 저장소에 둔다 — 홈을 다시 열면 지난 값이 바로 보이고 새 값이 오면 바뀐다.
  const [modelUsage, putModelUsage] = useKept<unknown[]>(homeViews.modelUsage(activeRange));
  const [topRequests, putTopRequests] = useKept<TopRequest[]>(homeViews.topRequests(activeRange));
  const [recent, putRecent] = useKept<RecentSummary>(homeViews.recent());
  const [todayTokens, putTodayTokens] = useKept<TodayTokens>(homeViews.todayTokens());
  const [todayCache, putTodayCache] = useKept<CacheStats>(homeViews.todayCache());
  const { tick, begin } = useLivePace(liveKey);

  // 기간을 따르는 것 — 모델별 사용량·토큰 많이 쓴 요청.
  useScreenEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const usageParams = buildModelUsageParams(rangeToMetricParams(activeRange), null);
    void readRereadingStale((onNote) => fetchModelUsage(usageParams, signal, onNote), putModelUsage, signal, begin(signal));
    const p = rangeToParams(activeRange) as { from?: number; to?: number };
    void readRereadingStale((onNote) => fetchTopRequests({ from: p.from, to: p.to }, signal, onNote), putTopRequests, signal, begin(signal));
    return () => ctrl.abort();
  }, [activeRange, begin, putModelUsage, putTopRequests, resyncs, tick]);

  // 제 기간이 고정인 것 — 최근 30분 요약, 오늘 토큰·캐시. 기간 단추와 무관하다(D2).
  useScreenEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const now = Date.now();
    void readRereadingStale((onNote) => fetchHomeSummary(now, signal, onNote), (d, at) => {
      putRecent(d?.recent ?? null, at);
      putTodayTokens(d?.today ?? null, at);
    }, signal, begin(signal));
    const today = { from: localMidnight(now), to: now };
    void readRereadingStale((onNote) => fetchCacheStats(today, signal, null, onNote), (c, at) => {
      putTodayCache((c as unknown as CacheStats | null) ?? null, at);
    }, signal, begin(signal));
    return () => ctrl.abort();
    // 날이 바뀌면(putToday… 가 바뀐다) 다시 읽는다.
  }, [begin, putRecent, putTodayTokens, putTodayCache, resyncs, tick]);

  // 몇 번째 이음까지 메웠나 — 접었다 펴거나 화면을 오가도 같은 이음을 다시 받지 않는다.
  const [filled, setFilled] = useState({ resyncs: 0, rows: NONE });
  useScreenEffect(() => {
    if (!detailOpen || filled.resyncs === resyncs) return undefined;
    const ctrl = new AbortController();
    void fetchRequestsResult({ limit: MISSED_LIMIT, range: { from: Date.now() - RECENT_MS } }, ctrl.signal).then(({ rows, failed }) => {
      if (failed || ctrl.signal.aborted) return; // 실패는 적지 않는다 — 다시 펴거나 이을 때 읽는다
      setFilled({ resyncs, rows: rows.map((r) => ({ id: String(r.id), timestamp: Number(r.timestamp) })) });
    });
    return () => ctrl.abort();
  }, [detailOpen, resyncs]);

  return { modelUsage: modelUsage ?? [], modelUsageReady: modelUsage !== undefined, topRequests, recent, todayTokens, todayCache, missed: filled.resyncs === resyncs ? filled.rows : undefined };
}
