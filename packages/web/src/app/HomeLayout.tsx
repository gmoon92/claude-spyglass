/**
 * app/HomeLayout.tsx — 홈 화면('/'): 오늘 사용량 · 지금 볼 것 · 「자세히」(요청 추이·도넛·캐시) · 기간 선택 · 시작하기.
 *
 * 책임(5.2 4a-1 — BrowseLayout 을 홈·세션으로 가른 홈 쪽, 모양은 그대로):
 *  - 왼쪽 세션 목록·최근 요청 표는 없다. 표 대신 「모든 세션의 최근 요청」 링크 한 줄 → /sessions.
 *  - 홈은 늘 모든 프로젝트다(컨펌 K2·D11) — 세션 화면에서 고른 프로젝트(store selectedProject)를 읽지 않는다.
 *  - 데이터: useDashboardData({ feed:false }) — 숫자 묶음만(최근 요청 시드 200행은 읽지 않는다), useUsageToday, useStatus.
 *    세션 목록 시드(useSessionsSeed)는 비싼 세션 제목·시작하기 판정·지금 볼 것 다시 읽기 신호에 쓴다.
 *  - 요청 추이(30분)는 SSE 로 들어온 라이브 행만 센다(시드 없음 — 4b 에서 카드로 바뀌며 없어진다, K4).
 *
 * 의존성: app/browse(use-dashboard-data·use-sessions-seed·ChartActions·chart-tokens), features/dashboard(UsageInsights·HomePulse·
 *   CachePanel), features/getting-started, stores(app-store·sse-store).
 * 호출 흐름: App → AppRoutes → <Route index element={<HomeLayout/>}> (.main-layout 직계 — AppShell 이 홈에서는 1칸 그리드)
 */
import { useCallback, useEffect, useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { TimelineChart } from '../components/TimelineChart';
import { type DataByKind, type DonutDatum } from '../components/chart-data';
import { rangeLabel } from '../components/DateRangeDropdown';
import { TimelineMeta } from '../components/TimelineMeta';
import { Skeleton } from '../components/Skeleton';
import { useSSEStore } from '../stores/sse-store';
import { useAppStore } from '../stores/app-store';
import { usePersistentFlag } from '../lib/persistent-flag';
import { useRetention } from '../lib/retention';
import { useUsageToday } from '../lib/usage-insights-api';
import { useStatus } from '../lib/status-api';
import { fmtToken } from '../lib/formatters';
import { CachePanel } from '../features/dashboard/CachePanel';
import { UsageInsightsView, usageHasContent } from '../features/dashboard/UsageInsights';
import { HomePulse } from '../features/dashboard/HomePulse';
import { computeHitRateView, hasCacheRecords } from '../features/dashboard/cache-stats';
import { gettingStartedView } from '../features/getting-started/getting-started';
import { GettingStarted, FirstRecordNotice, useFirstRecordNotice } from '../features/getting-started/GettingStarted';
import { ShellIcon } from './shell/ShellIcon';
import { SESSIONS_PATH } from './browse-route';
import { useSessionsSeed } from './browse/use-sessions-seed';
import { useDashboardData } from './browse/use-dashboard-data';
import { ChartActions } from './browse/ChartActions';
import { FALLBACK_TOKENS } from './browse/chart-tokens';

/** 홈에는 세션 도넛(컨텍스트)이 없다 — 매 렌더 새 배열을 만들지 않게(memo(Chart) 보존). */
const NO_CACHE_DONUT: DonutDatum[] = [];

export function HomeLayout(): ReactElement {
  const { t: tBase } = useTranslation();
  // tx — react-i18next t 를 (key,vars)=>string 으로 래핑(데이터 라벨 등 비-JSX 호출처 시그니처 통일).
  const tx = useCallback(
    (key: string, vars?: Record<string, unknown>): string => tBase(key, vars) as unknown as string,
    [tBase],
  );
  const navigate = useNavigate();
  const sessions = useSSEStore((s) => s.sessions);
  // SSE 재연결 신호(ops #14) — 끊긴 동안 빠진 통계를 다시 읽는다.
  const sseResyncs = useSSEStore((s) => s.resyncs);
  const feed = useSSEStore((s) => s.feed);
  const donutMode = useAppStore((s) => s.donutMode);
  const setChartMode = useAppStore((s) => s.setChartMode);
  const setSelectedSession = useAppStore((s) => s.setSelectedSession);
  const setRightView = useAppStore((s) => s.setRightView);
  const setTurnFocus = useAppStore((s) => s.setTurnFocus);
  const activeRange = useAppStore((s) => s.activeRange);
  // 기간 필터 표시 라벨 — 품질·누적 숫자와 도넛이 따르는 기간(타임라인 '최근 30분' 과 구분, ux-clarity D2).
  const retention = useRetention();
  const periodLabel = useMemo(() => rangeLabel(activeRange, tx, retention?.days), [activeRange, tx, retention?.days]);

  // 홈 도넛은 종류·모델(상세의 컨텍스트 도넛과 다르다) — 세션 상세에서 돌아와도 모델로(레거시 setChartMode default→model).
  useEffect(() => { setChartMode('default'); }, [setChartMode]);

  // 세션 목록 시드 — 비싼 세션 제목·시작하기 판정·지금 볼 것 다시 읽기 신호가 쓴다(목록은 세션 화면에서 그린다).
  const { sessionsLoading } = useSessionsSeed(activeRange);
  // 숫자 묶음만 — 최근 요청 표는 세션 화면으로 갔다(feed:false). 홈은 늘 모든 프로젝트(K2).
  //   라이브 재조회 신호 — 피드 맨 앞 행 id. feed 스토어는 마운트 시 빈 배열이라 첫 SSE 요청부터 작동.
  const feedHeadId = feed.length > 0 ? String((feed[0] as { id?: unknown }).id ?? feed.length) : '';
  const { donutType, donutModel, feedLoadFailed, summary, cacheStats } = useDashboardData({
    activeRange, sseResyncs, projectFilter: null, feedHeadId, detailActive: false, feed: false,
  });
  const dataByKind: DataByKind = useMemo(
    () => ({ type: donutType, model: donutModel, cache: NO_CACHE_DONUT }),
    [donutType, donutModel],
  );
  // 요청 추이(최근 30분) 입력 — SSE 라이브 행의 시각. feed 가 바뀔 때만 다시 만든다(병목 #2).
  const feedTimestamps: number[] = useMemo(
    () => feed.map((r) => Number((r as { timestamp?: unknown }).timestamp)).filter((n) => Number.isFinite(n)),
    [feed],
  );

  // 시작하기(F07) — 서버가 받은 기록이 전혀 없을 때만 홈 대신 3단계. 상태는 진입·포커스 때만 다시 읽고(주기는 상단 줄 몫),
  //   첫 기록 도착은 SSE 로 세션·요청이 들어오는 순간 안다(liveCount). 보이다 사라지면 띠 '첫 기록이 들어왔습니다' 한 번.
  const { data: statusData } = useStatus({ intervalMs: 0 });
  const liveCount = sessions.length + feed.length;
  const setup = gettingStartedView(statusData, liveCount, tx);
  const showSetup = setup.show;
  const firstRecord = useFirstRecordNotice(showSetup);
  // 지금 볼 것 다시 읽기 신호 — 세션이 새로 열리거나 닫히면(SSE) 바로 활동 중을 다시 센다(F4).
  //   첫 시드 전에는 undefined — 시드 도착('0:0' → 'n:m')은 열리고 닫힌 것이 아니라 진입 읽기와 같은 상태다(두 번 읽지 않게).
  const openSessions = sessions.reduce((n, s) => n + ((s as { ended_at?: number | null }).ended_at == null ? 1 : 0), 0);
  const pulseKey = sessionsLoading ? undefined : `${sessions.length}:${openSessions}`;

  // 세션 열기 — store 를 바꾸면 BrowseRouteSync 가 /sessions/:id 로 옮긴다(세션 화면이 상세를 그린다).
  const openSession = useCallback(
    (id: string) => {
      setSelectedSession(id);
      setRightView('detail');
    },
    [setSelectedSession, setRightView],
  );
  // 홈 비싼 세션(4.17 AS-13) — 그 세션 상세를 가장 큰 턴을 고른 채로 연다(상세가 턴을 받으면 고르고 표지를 지운다).
  const openSessionLargestTurn = useCallback(
    (id: string) => {
      setTurnFocus('largest');
      openSession(id);
    },
    [setTurnFocus, openSession],
  );

  // 홈 '자세히'(5.0.0 홈 v4 H-5) — 원 토큰·캐시 적중률·요청 추이·모델 원형은 1차 자리(사용량 카드) 아래로 접는다.
  //   기본은 접힘, 펼친 상태는 기억한다. 세션 상세의 차트 접기(spyglass.chart-collapsed)와는 따로 둔다.
  const [homeDetailOpen, setHomeDetailOpen] = usePersistentFlag('spyglass.home-detail-open', false);
  const toggleDetail = useCallback(() => setHomeDetailOpen((v) => !v), [setHomeDetailOpen]);
  // 1차 자리 사용량 카드와 '자세히' 요약(원 토큰)이 같은 응답을 쓴다 — 한 번만 읽는다. 홈은 모든 프로젝트(K2).
  const usageToday = useUsageToday(null);
  // 대시보드 첫 응답 전 — 도넛이 "0건" 대신 스켈레톤(CON-019). 실패면(feedLoadFailed) 풀어 준다.
  const dashboardLoading = summary === null && !feedLoadFailed;

  return (
    <main className={showSetup ? 'right-panel right-panel--setup' : 'right-panel'} data-testid="home-main" tabIndex={-1}>
      {showSetup ? <GettingStarted view={setup} onGo={(path) => navigate(path)} /> : null}
      {firstRecord.visible && !showSetup ? <FirstRecordNotice onClose={firstRecord.dismiss} /> : null}
      {/* 홈 1차 자리(5.0.0 홈 v4 D1·H-1) — 사용량 카드(평소 대비·14일 막대·비싼 세션)와 지금 볼 것(활동 중·막힌 곳·손볼 문서).
          시작하기 상태(기록 0)에서는 그리지 않는다 — 0 세션·— 개 줄은 할 일이 아니다(F07 고친 뒤 확인 F2). */}
      {showSetup ? null : (
        <section className="home-primary" data-home-primary tabIndex={-1}>
          {/* 첫 응답 전에는 같은 높이의 스켈레톤 — 카드가 늦게 끼어들어 아래를 밀지 않게(layout-shift). */}
          {usageToday === undefined ? (
            <div className="usage-insights usage-insights--loading" aria-busy="true">
              <Skeleton variant="block" />
            </div>
          ) : usageHasContent(usageToday) ? (
            <UsageInsightsView data={usageToday} sessions={sessions} onOpenSession={openSessionLargestTurn} />
          ) : (
            /* 응답은 왔는데 쓸 것이 없으면(첫 기록 직후·빈 DB) 빈 카드로 자리를 지킨다 — 비우면 지금 볼 것이 왼쪽 1fr 칸에 홀로 섰다. */
            <div className="usage-insights usage-insights--empty" data-usage-empty>
              <span className="cache-panel-label">{tx('ui:usage-insights.label')}</span>
              <span className="usage-empty-text">{tx('ui:empty-state.no-records')}</span>
            </div>
          )}
          <HomePulse onOpenSession={openSession} refreshKey={pulseKey} />
        </section>
      )}
      {/* 「자세히」(#chartSection 홈 모드) — 접힘 머리에 원 토큰·캐시 적중률 요약, 펼치면 요청 추이·도넛·캐시. */}
      <div className={`view-section card card--compact${homeDetailOpen ? '' : ' chart-collapsed'}`} id="chartSection">
        <div className="view-section-header">
          <div className="chart-default-meta">
            <button
              type="button"
              className="home-detail-toggle"
              data-home-detail-toggle
              aria-expanded={homeDetailOpen}
              aria-controls="chartSection"
              onClick={toggleDetail}
            >
              {/* 시안: 접힘은 왼쪽 ⌄, 펼침은 ⌃(H2). 오른쪽 접기 단추는 세션 상세에서만 보인다. */}
              <ShellIcon name="chevron-down" className={homeDetailOpen ? 'home-detail-chevron is-open' : 'home-detail-chevron'} />
              <span className="panel-label">{tx('ui:home-detail.label')}</span>
              {usageToday ? <span className="home-detail-meta">{tx('ui:home-detail.raw', { tokens: usageToday.tokens ? fmtToken(usageToday.tokens) : '0' })}</span> : null}
              {/* 적중률 분모가 0 이면 '0%' 를 쓰지 않는다(E2). */}
              {cacheStats && hasCacheRecords(cacheStats)
                ? <span className="home-detail-meta">{tx('ui:home-detail.cache', { pct: computeHitRateView(cacheStats.hitRate).labelText })}</span>
                : null}
            </button>
          </div>
          <ChartActions collapsed={!homeDetailOpen} onToggle={toggleDetail} dateFilter />
        </div>
        {/* charts-inner(원본 default-view.css) — grid 2fr/1fr. Chart 가 .chart-wrap(timeline) + .donut-section 2-셀을 직접 출력한다
            (래핑하면 직계 자식이 1개 → 2fr/1fr grid 붕괴 — WP14 버그). 홈에는 컨텍스트 차트가 없다. */}
        <div className="charts-inner">
          <TimelineChart
            dataByKind={dataByKind}
            donutMode={donutMode}
            feedTimestamps={feedTimestamps}
            tokens={FALLBACK_TOKENS}
            donutPending={null}
            donutLoading={dashboardLoading}
            timelineMeta={<TimelineMeta summary={summary} periodLabel={periodLabel} />}
            donutPeriodLabel={periodLabel}
          />
          <CachePanel data={cacheStats} />
        </div>
      </div>
      {showSetup ? null : (
        <Link className="home-all-requests" data-home-all-requests to={SESSIONS_PATH}>
          {tx('ui:home-detail.all-requests')}
          <ShellIcon name="chevron-right" className="home-all-requests-icon" />
        </Link>
      )}
    </main>
  );
}
