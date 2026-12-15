/**
 * app/browse/use-dashboard-data.ts — 대시보드 숫자 묶음(프로젝트 표·도넛·기간 통계·캐시)과 피드 시드 받기.
 *
 * 책임:
 *  - 마운트·기간·프로젝트 필터·SSE 재연결 때 /api/dashboard · /api/requests(200) · /api/stats/cache 를 동시에 요청하고 도착한 순서대로 반영한다.
 *    홈은 숫자 묶음만(feed:false), 세션 화면은 표 시드만(stats:false) 읽는다(5.2 홈·세션 분리).
 *  - 모델 도넛(/api/metrics/model-usage)은 프로젝트 전환 때 이 요청만 다시 보내도록 따로 받는다(A3).
 *  - 진행 중 새 요청이 SSE 로 오면(feedHeadId 변화) 기본 화면에서만 차트 묶음을 1.5초 디바운스로 다시 받는다.
 *  - 피드 시드가 어느 프로젝트 필터로 받은 것인지(seedProject)와 조회 실패(feedLoadFailed, ops #15)를 돌려준다.
 *
 * 의존성: api/fetchers, features/dashboard/metrics-fetchers, app/browse-data(deriveBrowseData), app/compute-range.
 * 호출 흐름: HomeLayout → useDashboardData({ feed:false }) → 차트·요약 / SessionsLayout → useDashboardData({ stats:false }) → 표 시드.
 */
import { useEffect, useState } from 'react';
import type { ProjectLike } from '../../features/browse/Sidebar';
import type { DonutDatum } from '../../components/chart-data';
import {
  fetchCacheStats,
  fetchDashboard,
  fetchRequestsResult,
  type RequestRow as RequestRowData,
} from '../../api/fetchers';
import { fetchModelUsage } from '../../features/dashboard/metrics-fetchers';
import type { CacheStats } from '../../features/dashboard/cache-stats';
import type { DashboardSummary } from '../../schema/api-schema';
import type { ActiveRange } from '../../stores/app-store';
import { deriveBrowseData } from '../browse-data';
import { buildModelUsageParams, rangeToMetricParams, rangeToParams } from '../compute-range';

export interface DashboardDataArgs {
  activeRange: ActiveRange;
  /** SSE 재연결 횟수(ops #14) — 바뀌면 다시 읽는다. */
  sseResyncs: number;
  /** 대시보드 프로젝트 필터(미선택 = null, 모든 프로젝트). */
  projectFilter: string | null;
  /** 라이브 피드 맨 앞 행 id — 바뀌면 차트 묶음을 디바운스로 다시 받는다(빈 문자열이면 아직 SSE 행 없음). */
  feedHeadId: string;
  /** 세션 상세가 열려 있으면 라이브 재조회를 하지 않는다(상세 차트는 turns 파생). */
  detailActive: boolean;
  /**
   * 숫자 묶음(/api/dashboard·/api/stats/cache·모델 도넛·라이브 재조회)을 읽나 — 홈만 true(5.2 홈·세션 분리).
   * 세션 화면은 숫자를 그리지 않으므로 false — 세션 상세로 바로 들어와도 홈 조회가 돌지 않는다. 기본 true.
   */
  stats?: boolean;
  /** 최근 요청 표 시드(/api/requests 200)를 읽나 — 세션 화면 「모든 세션」 표가 보일 때만 true. 기본 true. */
  feed?: boolean;
}

export interface DashboardData {
  projects: ProjectLike[];
  donutType: DonutDatum[];
  donutModel: DonutDatum[];
  /** 피드 시드 — 초기 /api/requests. 이후 SSE feed 가 우선(id-dedup 병합). */
  seedRequests: RequestRowData[];
  /** 시드가 어느 필터로 받은 것인지 — 프로젝트를 바꾼 직후 이전 프로젝트 시드가 섞여 보이지 않게. */
  seedProject: string | null;
  feedLoadFailed: boolean;
  /** 차트 헤더 timeline-meta 통계(/api/dashboard summary). */
  summary: DashboardSummary | null;
  /** cache-panel-overall(/api/stats/cache). */
  cacheStats: CacheStats | null;
  /** 모델 사용량(/api/metrics/model-usage) 첫 응답이 왔나 — 홈 「모델별 사용량」 이 빈 자리와 '기록 없음' 을 가른다. */
  modelUsageReady: boolean;
}

export function useDashboardData({
  activeRange,
  sseResyncs,
  projectFilter,
  feedHeadId,
  detailActive,
  stats = true,
  feed = true,
}: DashboardDataArgs): DashboardData {
  const [projects, setProjects] = useState<ProjectLike[]>([]);
  const [donutType, setDonutType] = useState<DonutDatum[]>([]);
  const [donutModel, setDonutModel] = useState<DonutDatum[]>([]);
  const [seedRequests, setSeedRequests] = useState<RequestRowData[]>([]);
  const [seedProject, setSeedProject] = useState<string | null>(null);
  // 조회 실패 표시(ops #15) — 실제 0건과 구분해 "불러오기 실패 [다시 시도]" 를 보인다.
  const [feedLoadFailed, setFeedLoadFailed] = useState(false);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [modelUsageReady, setModelUsageReady] = useState(false);

  // 차트/통계/피드 시드 — 프로젝트 필터를 따른다(프로젝트 선택 전체 적용). 예전엔 진입 auto-select 가
  //   프로젝트를 채울 때 재발화하지 않도록 project 를 deps 에서 뺐지만, 이제 auto-select 가 없고
  //   필터를 바꾸면 이 4개 숫자 묶음을 다시 읽는 것이 맞다. projects(왼쪽 표)는 서버가 늘 전체로 준다.
  //   range→params: REST 는 rangeToParams → {} | {from,to}, 'all'/null 은 {}(전체) — 서버 기본.
  //   fetcher 는 실패 시 안전 폴백([]/null)이라 throw 로 언마운트 없음.
  useEffect(() => {
    if (!feed) return;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const restRange = rangeToParams(activeRange);
    void fetchRequestsResult({ limit: 200, range: restRange, project: projectFilter }, signal).then((requests) => {
      if (signal.aborted) return;
      // 실패면 직전 시드를 두고 실패만 표시한다(ops #15).
      if (!requests.failed) {
        setSeedRequests(requests.rows);
        setSeedProject(projectFilter);
      }
      setFeedLoadFailed(requests.failed);
    });
    return () => ctrl.abort();
    // sseResyncs: 재연결 뒤 다시 읽기(ops #14). 피드는 seed 를 새로 받아 live 와 id 로 합치므로 빈 구간이 메워진다.
  }, [feed, activeRange, sseResyncs, projectFilter]);

  // 숫자 묶음 — 피드와 따로 취소·반영한다. 느린 통계가 피드 표시를 막지 않게 한다.
  useEffect(() => {
    if (!stats) return;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const restRange = rangeToParams(activeRange);
    void fetchDashboard(restRange, signal, projectFilter).then((dashboard) => {
      if (signal.aborted) return;
      const derived = deriveBrowseData(dashboard);
      if (dashboard) setProjects(derived.projects);
      setDonutType(derived.donutType);
      setSummary((dashboard?.summary as DashboardSummary | undefined) ?? null);
    });

    void fetchCacheStats(restRange, signal, projectFilter).then((cache) => {
      if (signal.aborted) return;
      setCacheStats((cache as unknown as CacheStats | null) ?? null);
    });
    return () => ctrl.abort();
  }, [stats, activeRange, sseResyncs, projectFilter]);

  // 모델 도넛 — selectedProject 스코프 fetch 를 메인 population 에서 분리(A3 연쇄 리로드 방지).
  //   buildModelUsageParams 로 파라미터 합성(순수·테스트 가능). signal 로 stale 응답 덮어쓰기 차단.
  useEffect(() => {
    if (!stats) return;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const modelUsageParams = buildModelUsageParams(rangeToMetricParams(activeRange), projectFilter);
    (async () => {
      const modelUsage = await fetchModelUsage(modelUsageParams, signal);
      if (signal.aborted) return;
      setDonutModel((modelUsage as DonutDatum[]) ?? []);
      setModelUsageReady(true);
    })().catch(() => {
      /* silent — fetchModelUsage 안전 폴백([]). 도넛은 직전 값 유지. */
    });
    return () => ctrl.abort();
  }, [stats, activeRange, projectFilter]);

  // ── 브라우즈 차트 라이브 갱신(레거시 dashboard refresh on new_request) ──
  //   진행 중 새 요청이 SSE 로 도착하면(feed prepend) 도넛(type/model) · timeline-meta 통계 · cache panel 을
  //   디바운스 재fetch 한다. sessions/seed 는 SSE·needsSessionsRefetch 가 유지하므로 재fetch 제외.
  //   detail 모드 차트는 turns 파생이라 default 모드에서만 동작. feed 스토어는 마운트 시 빈 배열이라
  //   feedHeadId 가드로 초기 중복 fetch 도 자연 회피(첫 SSE 요청부터 작동).
  useEffect(() => {
    if (!stats || detailActive || !feedHeadId) return;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const restRange = rangeToParams(activeRange);
    const modelUsageParams = buildModelUsageParams(rangeToMetricParams(activeRange), projectFilter);
    // SSE 버스트 합치기(차트는 즉시성 less 중요) — 1.5s 디바운스.
    const id = setTimeout(() => {
      (async () => {
        const [dashboard, modelUsage, cache] = await Promise.all([
          fetchDashboard(restRange, signal, projectFilter),
          fetchModelUsage(modelUsageParams, signal),
          fetchCacheStats(restRange, signal, projectFilter),
        ]);
        if (signal.aborted) return;
        const derived = deriveBrowseData(dashboard);
        setDonutType(derived.donutType);
        setDonutModel((modelUsage as DonutDatum[]) ?? []);
        setSummary((dashboard?.summary as DashboardSummary | undefined) ?? null);
        setCacheStats((cache as unknown as CacheStats | null) ?? null);
      })().catch(() => {
        /* silent — fetcher 안전 폴백(null/[]). 차트는 직전 값 유지. */
      });
    }, 1500);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [stats, feedHeadId, detailActive, activeRange, projectFilter]);

  return { projects, donutType, donutModel, seedRequests, seedProject, feedLoadFailed, summary, cacheStats, modelUsageReady };
}
