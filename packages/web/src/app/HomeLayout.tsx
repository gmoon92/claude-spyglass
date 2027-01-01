/**
 * app/HomeLayout.tsx — 홈 화면('/'): 머리(「홈」·기간 단추) · 오늘 사용량 · 지금 볼 것 · 모델별 사용량 · 비싼 세션 · 「자세히」 · 시작하기.
 *
 * 책임(5.2 4a-1 — BrowseLayout 을 홈·세션으로 가른 홈 쪽. 4b 에서 컨펌 시안 모양으로):
 *  - 왼쪽 세션 목록·최근 요청 표는 없다. 표 대신 「모든 세션의 최근 요청」 링크 한 줄 → /sessions.
 *  - 홈은 늘 모든 프로젝트다(컨펌 K2·D11) — 세션 화면에서 고른 프로젝트(store selectedProject)를 읽지 않는다.
 *  - 시안 순서(4b-3): 머리 → 1차(오늘 사용량·지금 볼 것) → 2차(모델별 사용량·비싼 세션) → 「자세히」(요청 최근 30분·
 *    토큰 오늘·토큰 많이 쓴 요청) → 「모든 세션의 최근 요청」. 기간 단추는 모델별 사용량·비싼 세션·토큰 많이 쓴 요청만 바꾸고,
 *    다른 칸은 머리에 제 기간(오늘·최근 14일·지금·최근 30분)을 적는다(B1·D2).
 *  - 데이터: useHomeData(기간 몫과 고정 기간 몫을 나눠 읽는다), useTopUsageSessions, useUsageToday, useStatus.
 *    세션 목록 시드(useSessionsSeed)는 세션 제목·시작하기 판정·지금 볼 것 다시 읽기 신호에 쓴다.
 *  - 모델 도넛·요청 추이(30분) 타임라인은 없앴다(4b-1, K4).
 *
 * 의존성: app/browse(HomeHeading·use-home-data·use-top-usage-sessions·use-sessions-seed), features/dashboard(UsageInsights·
 *   HomePulse·ModelUsageBars·ExpensiveSessions·HomeDetail), features/getting-started, stores(app-store·sse-store).
 * 호출 흐름: App → AppRoutes → <Route index element={<HomeLayout/>}> (.main-layout 직계 — AppShell 이 홈에서는 1칸 그리드)
 */
import { useCallback, useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { rangeLabel } from '../components/DateRangeDropdown';
import { formatP95 } from '../components/TimelineMeta';
import { AsOf } from '../components/AsOf';
import { useSSEStore } from '../stores/sse-store';
import { useAppStore } from '../stores/app-store';
import { usePersistentFlag } from '../lib/persistent-flag';
import { useRetention } from '../lib/retention';
import { useChangeCount } from '../lib/change-count';
import { useLastReady } from '../lib/use-last-ready';
import { useLate } from '../lib/use-late';
import { rangeKey } from './compute-range';
import { usageTodayView, useUsageToday } from '../lib/usage-insights-api';
import { useStatus } from '../lib/status-api';
import { fmtToken } from '../lib/formatters';
import { HomeDetail } from '../features/dashboard/HomeDetail';
import { UsageInsightsLoading, UsageInsightsView, usageHasContent } from '../features/dashboard/UsageInsights';
import { HomePulse } from '../features/dashboard/HomePulse';
import { ModelUsageBars } from '../features/dashboard/ModelUsageBars';
import { ExpensiveSessions } from '../features/dashboard/ExpensiveSessions';
import { topSessionsView, useTopUsageSessions } from './browse/use-top-usage-sessions';
import { computeHitRateView, hasCacheRecords } from '../features/dashboard/cache-stats';
import { gettingStartedView } from '../features/getting-started/getting-started';
import { GettingStarted, FirstRecordNotice, useFirstRecordNotice } from '../features/getting-started/GettingStarted';
import { ShellIcon } from './shell/ShellIcon';
import { SESSIONS_PATH } from './browse-route';
import { useSessionsSeed } from './browse/use-sessions-seed';
import { homeViews, useHomeData } from './browse/use-home-data';
import { HomeHeading } from './browse/HomeHeading';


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
  const setSelectedSession = useAppStore((s) => s.setSelectedSession);
  const setRightView = useAppStore((s) => s.setRightView);
  const setTurnFocus = useAppStore((s) => s.setTurnFocus);
  const activeRange = useAppStore((s) => s.activeRange);
  // 기간 단추의 지금 기간 이름 — 기간을 따르는 세 카드 머리에 적는다(B1·D2). 「전체」 는 카드마다 범위가 다르다:
  //   모델별 사용량·비싼 세션은 지워진 기간의 합계까지(「전체」), 토큰 많이 쓴 요청은 원본이 남은 기간만(「보관 기간 전체(n일)」).
  const retention = useRetention();
  const periodLabel = useMemo(() => rangeLabel(activeRange, tx, retention?.days), [activeRange, tx, retention?.days]);
  const isAll = activeRange == null || (activeRange.type === 'preset' && activeRange.value === 'all');
  const sumPeriodLabel = isAll ? tx('ui:home-period.all') : periodLabel;

  // 세션 목록 시드 — 비싼 세션 제목·시작하기 판정·지금 볼 것 다시 읽기 신호가 쓴다(목록은 세션 화면에서 그린다).
  const { sessionsLoading, sessionsFresh } = useSessionsSeed(activeRange, 'home');
  // 라이브 재조회 신호 — 피드 맨 앞 행 id. feed 스토어는 마운트 시 빈 배열이라 첫 SSE 요청부터 작동. 홈은 늘 모든 프로젝트(K2).
  const feedHeadId = feed.length > 0 ? String((feed[0] as { id?: unknown }).id ?? feed.length) : '';
  // 홈 '자세히'(5.0.0 홈 v4 H-5) — 요청(최근 30분)·토큰(오늘)·토큰 많이 쓴 요청은 2차 자리 아래로 접는다.
  //   기본은 접힘, 펼친 상태는 기억한다. 세션 상세의 차트 접기(spyglass.chart-collapsed)와는 따로 둔다.
  const [homeDetailOpen, setHomeDetailOpen] = usePersistentFlag('spyglass.home-detail-open', false);
  const toggleDetail = useCallback(() => setHomeDetailOpen((v) => !v), [setHomeDetailOpen]);
  const home = useHomeData({ activeRange, resyncs: sseResyncs, liveKey: feedHeadId, detailOpen: homeDetailOpen });
  // 「요청」 칸 막대 — SSE 라이브 행 시각(분 단위 서버 조회가 없다)과 끊긴 동안의 요청.
  const liveTimestamps = useMemo(
    () => home.missed && [...new Map([...home.missed, ...feed].map((r) => [String(r.id), Number(r.timestamp)])).values()].filter((n) => Number.isFinite(n)),
    [feed, home.missed],
  );
  // 끊긴 동안을 메우기 전에는 보던 막대를 그 시각 그대로 둔다 — 빈 구간이 일이 없던 것처럼 보이지 않게. 보던 것이 없으면 자리 표시.
  const spark = useLastReady(homeDetailOpen && liveTimestamps !== undefined, { timestamps: liveTimestamps, now: Date.now() });

  // 시작하기(F07) — 서버가 받은 기록이 전혀 없을 때만 홈 대신 3단계. 상태는 진입·포커스 때만 다시 읽고(주기는 상단 줄 몫),
  //   첫 기록 도착은 SSE 로 세션·요청이 들어오는 순간 안다(liveCount). 보이다 사라지면 띠 '첫 기록이 들어왔습니다' 한 번.
  const { data: statusData } = useStatus({ intervalMs: 0 });
  const liveCount = sessions.length + feed.length;
  const setup = gettingStartedView(statusData, liveCount, tx);
  const showSetup = setup.show;
  const firstRecord = useFirstRecordNotice(showSetup);
  // 지금 볼 것 다시 읽기 신호 — 세션이 새로 열리거나 닫히면(SSE) 바로 활동 중을 다시 센다(F4).
  //   목록은 기간을 따르고 「지금 볼 것」은 따르지 않는다 — 첫 시드나 다른 기간의 목록이 와서 수가 달라진 것은 세지 않는다.
  const openSessions = sessions.reduce((n, s) => n + ((s as { ended_at?: number | null }).ended_at == null ? 1 : 0), 0);
  const pulseKey = String(useChangeCount(rangeKey(activeRange), sessionsFresh ? `${sessions.length}:${openSessions}` : undefined));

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
      setTurnFocus({ sessionId: id, largest: true });
      openSession(id);
    },
    [setTurnFocus, openSession],
  );
  const openRequestTurn = useCallback(
    (id: string, turnId: string | null) => {
      if (turnId) setTurnFocus({ sessionId: id, turnId });
      openSession(id);
    },
    [setTurnFocus, openSession],
  );

  // 1차 자리 사용량 카드와 '자세히' 요약(원 토큰)이 같은 응답을 쓴다 — 한 번만 읽는다. 홈은 모든 프로젝트(K2).
  const usageToday = useUsageToday(null);
  // 비싼 세션은 기간 단추를 따른다(K3) — 오늘 고정 top_sessions 대신 기간 조회. SSE 재동기화 때 다시 읽는다.
  const topSessions = useTopUsageSessions(activeRange, sseResyncs);

  // 기간 단추를 누르면 새 기간의 값이 올 때까지 카드는 앞 기간의 값과 그 기간 이름을 함께 둔다 — 비었다가 다시 차지 않고,
  //   보이는 값과 머리의 기간 이름은 늘 짝이 맞는다.
  const models = useLastReady(home.modelUsageReady, { rows: home.modelUsage, ready: home.modelUsageReady, periodLabel: sumPeriodLabel, view: homeViews.modelUsage(activeRange) });
  const expensive = useLastReady(topSessions.data !== undefined, { top: topSessions.data, periodLabel: sumPeriodLabel, view: topSessionsView(activeRange) });
  const topRequests = useLastReady(home.topRequests !== undefined, { rows: home.topRequests, periodLabel, view: homeViews.topRequests(activeRange) });
  // 앞 기간의 값을 둔 채 0.3초 넘게 기다리면 누른 단추에 점을 보인다. 지난 값이 없는 카드는 스켈레톤이 대신 말하고,
  //   접힌 「자세히」의 표는 보이지 않으므로 기다림으로 치지 않는다.
  const ledgerHeld = models.view !== homeViews.modelUsage(activeRange) || expensive.view !== topSessionsView(activeRange);
  const detailHeld = homeDetailOpen && topRequests.view !== homeViews.topRequests(activeRange);
  const late = useLate(!showSetup && (ledgerHeld || detailHeld) ? rangeKey(activeRange) : null);
  // 제목을 찾는 목록도 기간이 바뀌면 잠깐 빈다 — 새 목록이 올 때까지 앞 목록에서 찾는다.
  const titleSessions = useLastReady(!sessionsLoading, sessions);
  // 접힘 머리의 요약은 셋이 다 온 뒤 한꺼번에 — 하나씩 끼어들며 옆 값을 밀지 않게.
  const summaryReady = home.todayTokens !== undefined && home.todayCache !== undefined && home.recent !== undefined;

  return (
    <main className={showSetup ? 'right-panel right-panel--setup' : 'right-panel'} data-testid="home-main" tabIndex={-1}>
      {/* 화면 머리 — 「홈」·지금 날짜와 시각·기간 단추(B3·H12). 시작하기 상태에서도 화면 이름은 「홈」. */}
      <HomeHeading late={late} />
      {showSetup ? <GettingStarted view={setup} onGo={(path) => navigate(path)} /> : null}
      {firstRecord.visible && !showSetup ? <FirstRecordNotice onClose={firstRecord.dismiss} /> : null}
      {/* 홈 1차 자리(5.0.0 홈 v4 D1·H-1) — 사용량 카드(평소 대비·14일 막대)와 지금 볼 것(활동 중·막힌 곳·손볼 문서).
          시작하기 상태(기록 0)에서는 그리지 않는다 — 0 세션·— 개 줄은 할 일이 아니다(F07 고친 뒤 확인 F2). */}
      {showSetup ? null : (
        <section className="home-primary" data-home-primary tabIndex={-1}>
          {/* 첫 응답 전에는 같은 틀의 스켈레톤 — 카드가 늦게 끼어들어 아래를 밀지 않게(layout-shift). */}
          {usageToday === undefined ? (
            <UsageInsightsLoading />
          ) : usageHasContent(usageToday) ? (
            <UsageInsightsView data={usageToday} asOf={<AsOf view={usageTodayView()} />} />
          ) : (
            /* 응답은 왔는데 쓸 것이 없으면(첫 기록 직후·빈 DB) 빈 카드로 자리를 지킨다 — 비우면 지금 볼 것이 왼쪽 1fr 칸에 홀로 섰다. */
            <section className="usage-insights usage-insights--empty" data-usage-empty>
              <header className="home-card-head usage-head">
                <h2 className="home-card-title">{tx('ui:usage-insights.title')}</h2>
                <span className="home-card-period">{tx('ui:usage-insights.trend')}</span>
              </header>
              <p className="usage-empty-text">{tx('ui:empty-state.no-records')}</p>
            </section>
          )}
          <HomePulse onOpenSession={openSession} refreshKey={pulseKey} />
        </section>
      )}
      {/* 2차 자리 — 기간 단추를 따르는 카드(B1). 모델별 사용량이 예전 「자세히」 모델 도넛을 대신한다(K4). */}
      {showSetup ? null : (
        <section className="home-ledger" data-home-ledger aria-busy={(late && ledgerHeld) || undefined}>
          <ModelUsageBars rows={models.rows} periodLabel={models.periodLabel} asOf={<AsOf view={models.view} />} loading={!models.ready} />
          <ExpensiveSessions top={expensive.top} sessions={titleSessions} titlesLoading={sessionsLoading} periodLabel={expensive.periodLabel} asOf={<AsOf view={expensive.view} />} onOpenSession={openSessionLargestTurn} onRetry={topSessions.reload} />
        </section>
      )}
      {/* 「자세히」(#chartSection 홈 모드) — 접힘 머리에 원 토큰·캐시 적중률(오늘)·P95(최근 30분) 요약, 펼치면 세 칸.
          원 토큰·캐시 적중률이 홈에서 보이는 곳은 여기뿐(D3). */}
      <div className={`view-section card card--compact${homeDetailOpen ? '' : ' chart-collapsed'}`} id="chartSection" aria-busy={(late && detailHeld) || undefined}>
        <div className="view-section-header">
          <div className="chart-default-meta">
            <button
              type="button"
              className="home-detail-toggle"
              data-home-detail-toggle
              aria-expanded={homeDetailOpen}
              aria-controls="homeDetailBody"
              onClick={toggleDetail}
            >
              {/* 시안: 접힘은 왼쪽 ⌄, 펼침은 ⌃(H2). 오른쪽 접기 단추는 세션 상세에서만 보인다. */}
              <ShellIcon name="chevron-down" className={homeDetailOpen ? 'home-detail-chevron is-open' : 'home-detail-chevron'} />
              <span className="panel-label">{tx('ui:home-detail.label')}</span>
              {/* 원 토큰은 펼친 「토큰 오늘」 합계와 같은 값·같은 반올림 — 한 패널 한 출처(/api/home/summary 오늘 totalTokens, 5.2 최종 검증 F2).
                  예전 /api/usage/today tokens 는 따로 읽어 0.3M 쯤 어긋났다. 합계가 「—」(0·실패)이면 머리에도 두지 않는다. */}
              {summaryReady && home.todayTokens && home.todayTokens.total > 0
                ? <span className="home-detail-meta">{tx('ui:home-detail.raw', { tokens: fmtToken(home.todayTokens.total) })}</span>
                : null}
              {/* 적중률 분모가 0 이면 '0%' 를 쓰지 않는다(E2). */}
              {summaryReady && home.todayCache && hasCacheRecords(home.todayCache)
                ? <span className="home-detail-meta">{tx('ui:home-detail.cache', { pct: computeHitRateView(home.todayCache.hitRate).labelText })}</span>
                : null}
              {summaryReady && home.recent && home.recent.totalRequests > 0 && home.recent.p95DurationMs != null
                ? <span className="home-detail-meta">{tx('ui:home-detail.p95', { value: formatP95(home.recent.p95DurationMs) })}</span>
                : null}
            </button>
          </div>
        </div>
        <div className="charts-inner home-detail-body" id="homeDetailBody">
          <HomeDetail
            recent={home.recent}
            todayTokens={home.todayTokens}
            todayCache={home.todayCache}
            topRequests={topRequests.rows}
            liveTimestamps={spark.timestamps}
            now={spark.now}
            periodLabel={topRequests.periodLabel}
            topRequestsAsOf={<AsOf view={topRequests.view} />}
            sessions={titleSessions}
            titlesLoading={sessionsLoading}
            onOpenRequest={openRequestTurn}
          />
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
