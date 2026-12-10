// app/BrowseLayout.tsx — browse 모드 레이아웃 셸 + 우측 콘텐츠 조립 (P4-06 셸 / P4-07 결선 / right-panel content-switcher)
//
// 원본: index.html 의 .left-panel + .right-panel 골격.
//   right-panel(2ae3c39:index.html :269~):
//     #chartSection(.view-section.card.card--compact) — 헤더 + .charts-inner(타임라인/도넛/캐시)
//     .content-switcher
//       #defaultView(.right-view.active) — .view-section.fill.card → .feed-body#feedBody → table#requestsBody
//       #detailView(.right-view.card)    — 세션 상세(턴뷰/로그)
//   본 파일은 그 구조/클래스를 그대로 재현해 default-view.css / detail-view.css / table.css 가 적용되게 한다.
//
// 데이터 population — app/browse/ 의 훅 넷이 맡는다(4.17 P4, 동작 그대로 분리):
//   - use-sessions-seed: 세션 목록 시드(/api/sessions 500) + SSE 캐시미스 재시드. 좌측 세션 캐시 SSoT 는 sse-store.sessions.
//   - use-dashboard-data: /api/dashboard·/api/requests(피드 시드)·/api/stats/cache 묶음, 모델 도넛, SSE 라이브 재조회.
//   - use-detail-chart-data: 세션 상세 차트(컨텍스트 추이·세션 도넛) — turns 는 SessionDetailContainer 가 올려 준다.
//   - use-feed-rows: sse-store.feed(라이브) + 시드를 id-dedup 병합·필터해 RequestRow(showSession:true) 로 렌더.
//   - default↔detail 전환은 app-store.rightView/selectedSession. Sidebar 세션 클릭 →
//     setSelectedSession + setRightView('detail'). 프로젝트 클릭 → setSelectedProject.
//
// 비책임(후속 결선):
//   - DetailView 의 턴/로그 데이터(turns/activeTurn) population — 세션 단건 turns fetch + useSessionLoad
//     오케스트레이션은 후속. 본 페이즈는 detailView 구조 마운트 + default↔detail 전환까지.
//   - 타임라인 버킷(30분 sliding SSE 버퍼) / 도넛 cache 셋 / date-filter 전파는 별도 소스(빈 값 유지).
//
// 레이어(architecture.md §1.3): app → features(browse/dashboard/session-detail) + stores 정방향.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReactElement } from 'react';
import { BrowseSidebar } from '../features/browse';
import { type ChartTokens } from '../components/Chart';
import { TimelineChart } from '../components/TimelineChart';
import { useColResize } from '../components/use-col-resize';
import { type DataByKind } from '../components/chart-data';
import { RequestTableHead } from '../components/render/RequestTableHead';
import { RequestRow } from '../components/render/RequestRow';
import { SearchBox } from '../components/SearchBox';
import { FilterBar } from '../components/FilterBar';
import { useFeedFreeze } from '../features/dashboard/use-feed-freeze';
import { SessionDetailContainer } from '../features/session-detail';
import { ContextChart } from '../features/dashboard/ContextChart';
import { DateRangeDropdown, rangeLabel } from '../components/DateRangeDropdown';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { useFloatingMenuPosition } from '../components/use-floating-menu-position';
import { useSSEStore } from '../stores/sse-store';
import { useAppStore } from '../stores/app-store';
import type { PresetValue } from '../stores/app-store';
import { rangeToParams } from './compute-range';
import { useSessionsSeed } from './browse/use-sessions-seed';
import { usePersistentFlag } from '../lib/persistent-flag';
import { useRetention } from '../lib/retention';
import { useDashboardData } from './browse/use-dashboard-data';
import { useDetailChartData } from './browse/use-detail-chart-data';
import { useFeedRows } from './browse/use-feed-rows';
import { CachePanel } from '../features/dashboard/CachePanel';
import { LoadFailed } from '../components/LoadFailed';
import { mergeSessionLists, useProjectSessions } from '../features/browse/project-sessions';
import { ProjectFilterChip } from '../features/browse/ProjectFilterChip';
import { projectFilterOf } from '../features/browse/project-filter';
import { UsageInsightsView, usageHasContent } from '../features/dashboard/UsageInsights';
import { HomePulse } from '../features/dashboard/HomePulse';
import { ShellIcon } from './shell/ShellIcon';
import { Skeleton } from '../components/Skeleton';
import { useUsageToday } from '../lib/usage-insights-api';
import { computeHitRateView, hasCacheRecords } from '../features/dashboard/cache-stats';
import { fmtToken } from '../lib/formatters';
import { FrictionBadges } from '../features/session-detail/FrictionBadges';
import { TimelineMeta } from '../components/TimelineMeta';
import { LangSwitcher } from '../components/LangSwitcher';
import { SessionTitleText } from '../features/session-detail/SessionTitleText';
import { useStatus } from '../lib/status-api';
import { gettingStartedView, type GettingStartedView } from '../features/getting-started/getting-started';
import { GettingStarted, FirstRecordNotice, useFirstRecordNotice } from '../features/getting-started/GettingStarted';
import { PrivacyGuard } from '../components/PrivacyGuard';

/**
 * Chart 색 토큰 폴백 — design-tokens.css 주입 전(SSR/초기) 안전 기본.
 */
const FALLBACK_TOKENS: ChartTokens = {
  modelTokens: { haiku: '#7dd3fc', sonnet: '#d97757', opus: '#a78bfa', fable: '#2dd4bf', mythos: '#a3e635', other: '#94a3b8', external: '#f472b6', synthetic: '#6e7681', unknown: '#6e7681' },
  cacheTokens: { read: '#10B981', creation: '#B794F6', others: '#6E7681' },
  typeColors: { prompt: '#d97757', tool_call: '#4ade80', system: '#f59e0b' },
};

/** 시작하기 — [연결하기] 가 설정의 그 줄로 가야 해서 라우터 안에서만 그린다(라우터 없이 BrowseLayout 만 렌더하는 테스트 호환). */
function GettingStartedRouted({ view }: { view: GettingStartedView }): ReactElement {
  const navigate = useNavigate();
  return <GettingStarted view={view} onGo={(path) => navigate(path)} />;
}

export function BrowseLayout(): ReactElement {
  // i18n — react-i18next 단일 경로. 자식 컴포넌트는 각자 useTranslation 으로 직접 구독한다(무전역).
  //   본 셸은 자기 JSX(차트 섹션 라벨·donutCache 데이터 라벨·SearchBox clearLabel)에서만 t 를 직접 쓴다.
  const { t: tBase, i18n } = useTranslation();
  // tx — react-i18next t 를 (key,vars)=>string 으로 래핑(데이터 라벨/clearLabel 등 비-JSX 호출처 시그니처 통일).
  const tx = useCallback(
    (key: string, vars?: Record<string, unknown>): string => tBase(key, vars) as unknown as string,
    [tBase],
  );
  // 좌측 세션 캐시 + 라이브 피드 — sse-store SSoT.
  const sessions = useSSEStore((s) => s.sessions);
  // SSE 재연결 신호(ops #14) — 끊긴 동안 빠진 요청·세션·통계를 다시 읽는다(데이터 훅 의존성).
  const sseResyncs = useSSEStore((s) => s.resyncs);
  const markResync = useSSEStore((s) => s.markResync);
  const feed = useSSEStore((s) => s.feed);

  const selectedProject = useAppStore((s) => s.selectedProject);
  const selectedSession = useAppStore((s) => s.selectedSession);
  const rightView = useAppStore((s) => s.rightView);
  const donutMode = useAppStore((s) => s.donutMode);
  const setSelectedProject = useAppStore((s) => s.setSelectedProject);
  const setSelectedSession = useAppStore((s) => s.setSelectedSession);
  const setRightView = useAppStore((s) => s.setRightView);
  // 피드 type 필터 / 검색 질의 — app-store SSoT(P2-08). 빈 div 였던 #feedSearchContainer·#typeFilterBtns 결선.
  const feedFilter = useAppStore((s) => s.feedFilter);
  const searchQuery = useAppStore((s) => s.searchQuery);
  const setFeedFilter = useAppStore((s) => s.setFeedFilter);
  const setSearchQuery = useAppStore((s) => s.setSearchQuery);
  // 검색 포커스 신호(keyboard-shortcuts `/`·⌘F) — feed SearchBox 가 이 값 증가 시 자기 input 을 focus.
  const searchFocusSignal = useAppStore((s) => s.searchFocusSignal);
  // 차트 헤더 date-filter — activeRange SSoT(app-store, persist cs.dateRange).
  const activeRange = useAppStore((s) => s.activeRange);
  const inRouter = useInRouterContext();
  // 기간 필터 표시 라벨 — 품질·누적 숫자와 도넛이 따르는 기간(타임라인 '최근 30분' 과 구분, ux-clarity D2).
  const retention = useRetention();
  const periodLabel = useMemo(() => rangeLabel(activeRange, tx, retention?.days), [activeRange, tx, retention?.days]);
  // 날짜 필터 기간(REST 매개변수) — 선택 프로젝트 세션 읽기가 쓴다. 날짜 필터를 바꿀 때만 다시 계산한다.
  const usageRange = useMemo(() => rangeToParams(activeRange), [activeRange]);
  // 선택 프로젝트 세션 따로 읽기(ops #26) — 전체 목록(최근 500건) 밖의 오래된 프로젝트 세션이 비어 보이지 않게.
  // 대시보드 프로젝트 필터 — 출처는 스토어 selectedProject 하나(미선택·메타 문서 가상 키 = 모든 프로젝트).
  //   지표·도넛·캐시·최근 요청 표·타임라인이 모두 이 값을 따른다(프로젝트 선택 전체 적용).
  const projectFilter = projectFilterOf(selectedProject);
  const projectSessions = useProjectSessions(projectFilter, usageRange, sseResyncs);
  // 사용량 한 줄(일별 추이·Top 요청)도 프로젝트 필터를 따른다.
  const sidebarSessions = useMemo(() => mergeSessionLists(sessions, projectSessions), [sessions, projectSessions]);
  const setActiveRange = useAppStore((s) => s.setActiveRange);

  // detail 활성 판정 — rightView==='detail' && 선택 세션 존재.
  const detailActive = rightView === 'detail' && !!selectedSession;

  // ── 데이터 훅(ux-clarity 4.17 P4 — 홈·세션 화면으로 나누기 전 동작 그대로 분리) ──
  // 왼쪽 세션 목록 시드 + SSE 캐시미스 재시드(app/browse/use-sessions-seed).
  const { sessionsLoading, sessionsLoadFailed } = useSessionsSeed(activeRange);
  // 대시보드 숫자 묶음 + 피드 시드 + 라이브 재조회(app/browse/use-dashboard-data).
  //   라이브 재조회 신호 — 피드 맨 앞 행 id. feed 스토어는 마운트 시 빈 배열이라 첫 SSE 요청부터 작동.
  const feedHeadId = feed.length > 0 ? String((feed[0] as { id?: unknown }).id ?? feed.length) : '';
  const {
    projects, donutType, donutModel, seedRequests, seedProject, feedLoadFailed, summary, cacheStats,
  } = useDashboardData({ activeRange, sseResyncs, projectFilter, feedHeadId, detailActive });
  // 세션 상세 차트(컨텍스트 추이·세션 도넛) — turns 는 SessionDetailContainer 가 받아 onDetailData 로 올린다.
  const { onDetailData, detailLoading, contextTurns, donutCache, donutPending, detailTitle, detailAlias } = useDetailChartData(detailActive, tx);

  const dataByKind: DataByKind = useMemo(
    () => ({ type: donutType, model: donutModel, cache: donutCache }),
    [donutType, donutModel, donutCache],
  );

  // 최근 요청 표 행 — 라이브 feed + 시드 병합, 프로젝트·종류·검색 필터(app/browse/use-feed-rows).
  const { feedTimestamps, filteredFeedRows } = useFeedRows({
    feed, seedRequests, seedProject, projectFilter, sidebarSessions, feedFilter, searchQuery,
  });

  // 표 위에 포인터가 있는 동안 행 순서를 고정 — 새 요청이 끼어들어 누르려던 행이 밀리지 않게(ux-clarity A10).
  // 시작하기(F07) — 서버가 받은 기록이 전혀 없을 때만 홈 대신 3단계. 상태는 진입·포커스 때만 다시 읽고(주기는 상단 줄 몫),
  //   첫 기록 도착은 SSE 로 세션·요청이 들어오는 순간 안다(liveCount). 보이다 사라지면 띠 '첫 기록이 들어왔습니다' 한 번.
  const { data: statusData } = useStatus({ intervalMs: 0 });
  const liveCount = sessions.length + feed.length + seedRequests.length;
  const setup = gettingStartedView(statusData, liveCount, tx);
  const showSetup = setup.show && !detailActive && inRouter;
  const firstRecord = useFirstRecordNotice(showSetup);
  // 지금 볼 것 다시 읽기 신호 — 세션이 새로 열리거나 닫히면(SSE) 바로 활동 중을 다시 센다(F4).
  const openSessions = sessions.reduce((n, s) => n + ((s as { ended_at?: number | null }).ended_at == null ? 1 : 0), 0);
  const pulseKey = `${sessions.length}:${openSessions}`;

  const feedFreeze = useFeedFreeze(filteredFeedRows, JSON.stringify([feedFilter, searchQuery]));

  // 피드 Session 셀(sess-id-link) 클릭 → 상세 이동(원본 feed-interactions.js#wireDefaultViewClicks).
  //   프로젝트 전환 분기 포함(레거시: data-goto-project 가 현재와 다르면 프로젝트도 전환).
  const onGotoSession = useMemo(
    // 프로젝트 필터는 바꾸지 않는다 — 예전엔 행의 프로젝트로 전환했는데, 이제 선택이 대시보드 전체 필터라
    //   "모든 프로젝트" 에서 세션 하나를 열면 돌아왔을 때 대시보드가 그 프로젝트로 좁혀져 있었다.
    () => (id: string, _project: string) => {
      setSelectedSession(id);
      setRightView('detail');
    },
    [setSelectedSession, setRightView],
  );

  // RequestRow opts — 안정 ref(useMemo)로 묶어 RequestRow(memo)의 shallow 비교를 보존한다.
  //   인라인 `opts={{...}}` 리터럴은 매 렌더 새 신원이라 memo 를 항상 깨뜨려, SSE new_request 1건마다
  //   피드 200행 전부가 재렌더된다(opts ref 불변 시 in-place upsert 된 1행만 재렌더). onGotoSession 은
  //   이미 useMemo 안정이므로 deps 는 그것 하나 — 라이브 갱신 비용의 지배 항목을 제거한다.
  const feedRowOpts = useMemo(
    () => ({ showSession: true, onGotoSession }),
    [onGotoSession],
  );

  // BrowseSidebar 콜백 — useCallback으로 안정화해 MemoProjectList/SessionList 의 memo를 보호.
  // 고른 프로젝트를 다시 누르면 풀린다(모든 프로젝트).
  const handleSelectProject = useCallback(
    (p: string) => setSelectedProject(useAppStore.getState().selectedProject === p ? null : p),
    [setSelectedProject],
  );
  const handleSelectSession = useCallback(
    (id: string) => {
      setSelectedSession(id);
      setRightView('detail');
    },
    [setSelectedSession, setRightView],
  );  // 홈 비싼 세션(4.17 AS-13) — 그 세션 상세를 가장 큰 턴을 고른 채로 연다(상세가 턴을 받으면 고르고 표지를 지운다).
  const setTurnFocus = useAppStore((s) => s.setTurnFocus);
  const openSessionLargestTurn = useCallback(
    (id: string) => {
      setTurnFocus('largest');
      handleSelectSession(id);
    },
    [setTurnFocus, handleSelectSession],
  );


  // 피드 테이블 컬럼 리사이즈(원본 col-resize.js) — useColResize 가 th 핸들 부착/드래그/영속.
  const feedTableRef = useRef<HTMLTableElement>(null);
  useColResize(feedTableRef, { storageKey: 'feed' });

  // ── 차트 헤더 chart-actions(원본 index.html chart-actions) ──
  // 차트 접기 토글(#btnToggleChart) — 로컬 state → #chartSection collapsed 클래스.
  // 접힘 상태는 브라우저에 기억한다(5.0 AS-20) — 다시 열어도 접은 그대로.
  const [chartCollapsed, setChartCollapsed] = usePersistentFlag('spyglass.chart-collapsed', false);
  // 홈 '자세히'(5.0.0 홈 v4 H-5) — 원 토큰·캐시 적중률·요청 추이·모델 원형은 1차 자리(사용량 카드) 아래로 접는다.
  //   기본은 접힘, 펼친 상태는 기억한다. 세션 상세의 차트 접기(spyglass.chart-collapsed)와는 따로 둔다.
  const [homeDetailOpen, setHomeDetailOpen] = usePersistentFlag('spyglass.home-detail-open', false);
  // 세션 주소(/sessions/:id)로 바로 열면 첫 렌더에는 아직 세션이 고르지 않은 상태(BrowseRouteSync 가 마운트 뒤 맞춘다)라
  //   홈 접힘(기본 접힘)으로 그렸다가 상세로 바뀌며 차트 칸이 펼쳐지는 애니메이션이 아래 로그를 밀었다 — 주소로 먼저 판단한다.
  const detailByUrl = typeof window !== 'undefined' && window.location.pathname.startsWith('/sessions/');
  const detailLike = detailActive || detailByUrl;
  const sectionCollapsed = detailLike ? chartCollapsed : !homeDetailOpen;
  const toggleSection = (): void => (detailLike ? setChartCollapsed((v) => !v) : setHomeDetailOpen((v) => !v));
  // 1차 자리 사용량 카드와 '자세히' 요약(원 토큰)이 같은 응답을 쓴다 — 한 번만 읽는다.
  const usageToday = useUsageToday(detailActive ? undefined : projectFilter);
  // 대시보드 첫 응답 전 — 프로젝트 목록·도넛이 "데이터가 없습니다·0건" 대신 스켈레톤(CON-019). 세션 목록 시드가 먼저
  //   끝나도 프로젝트·도넛은 대시보드 응답에서 오므로 sessionsLoading 으로는 모자랐다. 실패면(feedLoadFailed) 풀어 준다.
  const dashboardLoading = summary === null && !feedLoadFailed;
  // date-filter 드롭다운 열림(트리거 클릭 토글 + 바깥클릭 닫기). 데이터 refilter 는 store activeRange 소비처 책임.
  const [dateOpen, setDateOpen] = useState(false);
  // 메뉴(fixed) 위치 계산 — 트리거 기준 우측 정렬. 조상 overflow:hidden 클리핑 회피용 fixed.
  const dateTriggerRef = useRef<HTMLButtonElement>(null);
  const dateMenuRef = useRef<HTMLDivElement>(null);
  const dateMenuStyle = useFloatingMenuPosition(dateOpen, dateTriggerRef, dateMenuRef);

  // date-filter 바깥 클릭 시 닫기(원본 dropdown outside-close).
  useEffect(() => {
    if (!dateOpen) return;
    const onDocDown = (e: MouseEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && !t.closest('#dateFilter')) setDateOpen(false);
    };
    const doc = (globalThis as { document?: Document }).document;
    doc?.addEventListener('mousedown', onDocDown);
    return () => doc?.removeEventListener('mousedown', onDocDown);
  }, [dateOpen]);

  // 진입 시 프로젝트 auto-select 는 없앴다 — 선택이 대시보드 전체 필터가 되면서, 자동으로 고르면 대시보드가
  //   늘 한 프로젝트로 좁혀졌다. 미선택 = 모든 프로젝트이고, 왼쪽 세션 목록도 모든 세션을 최근순으로 보인다.

  return (
    // Fragment — .main-layout(AppShell) grid 직계 자식으로 left-panel·right-panel 전개.
    <>
      <BrowseSidebar
        projects={projects}
        sessions={sidebarSessions}
        selectedProject={projectFilter}
        selectedSession={selectedSession}
        sessionsLoading={sessionsLoading}
        projectsLoading={dashboardLoading}
        onSelectProject={handleSelectProject}
        onSelectSession={handleSelectSession}
        sessionsLoadFailed={sessionsLoadFailed}
      />

      <main className={showSetup ? 'right-panel right-panel--setup' : 'right-panel'} data-testid="browse-main" tabIndex={-1}>
        {showSetup ? <GettingStartedRouted view={setup} /> : null}
        {firstRecord.visible && !showSetup ? <FirstRecordNotice onClose={firstRecord.dismiss} /> : null}
        {/* 상태 한 줄(ux-clarity D1) — 수집·업데이트·설정 누락을 한 줄로. 칸을 누르면 설정의 그 구역(/settings#hooks)으로
            가므로 라우터 안에서만 그린다(라우터 없이 BrowseLayout 만 렌더하는 테스트 호환). */}
        {/* ── chartSection(원본 :395) — 차트 섹션 카드. CSS 는 #chartSection/.view-section 키. ──
            이슈1: detail 모드(세션 선택) 시 chart-mode-detail 클래스 부여(레거시 setChartMode).
            CSS(default-view.css :88~95,:254~258)가 이 클래스로 timeline/timeline-meta/chart-default-meta 를
            숨기고 #contextGrowthChart 를 노출 + 도넛은 아래 donutMode(cache)로 전환. */}
        {/* 홈 1차 자리(5.0.0 홈 v4 D1·H-1) — 사용량 카드(평소 대비·14일 막대·비싼 세션)와 지금 볼 것(활동 중·막힌 곳·손볼 문서).
            옛 요약(요청 추이·모델 원형·캐시)은 아래 '자세히' 로 접힌다. 세션 상세에서는 그 세션 정보가 따로 있어 그리지 않는다. */}
        {/* 시작하기 상태(기록 0)에서는 그리지 않는다 — 0 세션·0 세션·— 개 줄은 할 일이 아니다(F07 고친 뒤 확인 F2). */}
        {detailActive || showSetup ? null : (
          <section className="home-primary" data-home-primary tabIndex={-1}>
            {/* 첫 응답 전에는 같은 높이의 스켈레톤 — 카드가 늦게 끼어들어 아래 표를 밀지 않게(layout-shift). */}
            {usageToday === undefined ? (
              <div className="usage-insights usage-insights--loading" aria-busy="true">
                <Skeleton variant="block" />
              </div>
            ) : usageHasContent(usageToday) ? (
              <UsageInsightsView data={usageToday} sessions={sidebarSessions} onOpenSession={openSessionLargestTurn} />
            ) : (
              /* 응답은 왔는데 쓸 것이 없으면(첫 기록 직후·빈 DB) 빈 카드로 자리를 지킨다 — 비우면 지금 볼 것이 왼쪽 1fr 칸에 홀로 섰다. */
              <div className="usage-insights usage-insights--empty" data-usage-empty>
                <span className="cache-panel-label">{tx('ui:usage-insights.label')}</span>
                <span className="usage-empty-text">{tx('ui:empty-state.no-records')}</span>
              </div>
            )}
            <HomePulse onOpenSession={handleSelectSession} refreshKey={pulseKey} />
          </section>
        )}
        <div
          className={`view-section card card--compact${sectionCollapsed ? ' chart-collapsed' : ''}${detailActive ? ' chart-mode-detail' : ''}`}
          id="chartSection"
        >
          <div className="view-section-header">
            {/* default-meta(원본 chart-default-meta) — 홈에서는 '자세히' 접힘 머리: 접혀 있어도 원 토큰·캐시 적중률을 요약해 보인다. */}
            <div className="chart-default-meta">
              <button
                type="button"
                className="home-detail-toggle"
                data-home-detail-toggle
                aria-expanded={homeDetailOpen}
                aria-controls="chartSection"
                onClick={() => setHomeDetailOpen((v) => !v)}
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
              <ProjectFilterChip project={detailActive ? null : projectFilter} onClear={() => setSelectedProject(null)} />
            </div>
            {/* detail-meta(원본 chart-detail-meta) — 세션 선택 시 세션ID/프로젝트 노출.
                레거시 setChartMode 가 hidden 속성을 토글(default-view.css :87 .chart-detail-meta[hidden]).
                default 모드에선 hidden 으로 숨기고 detail 모드에서 노출(chart-default-meta 와 자리 교대). */}
            <div className="chart-detail-meta" hidden={!detailActive}>
              {/* 세션 제목 = 첫 사람 입력(4.17 F31). 없으면 '자동 입력만 있는 세션', 모르면(옛 서버) 그리지 않고 ID 만. */}
              <SessionTitleText title={detailTitle} aliasNo={detailAlias.session} className="detail-session-title" />
              <span className="detail-session-id" id="detailSessionId" data-tip={selectedSession ?? ''}>
                {selectedSession ? `${selectedSession.slice(0, 8)}…` : ''}
              </span>
              <span className="detail-project" id="detailProject"><PrivacyGuard kind="project" aliasNo={detailAlias.project}>{selectedProject ?? ''}</PrivacyGuard></span>
              <span className="detail-tokens" id="detailTokens" />
              <span className="detail-ended-at" id="detailEndedAt" />
              <div className="detail-agg-badges" id="detailBadges" />
              {/* 마찰 신호(ux-clarity F2) — 같은 도구 연속 실패·권한 거부. #detailBadges 안쪽은 건드리지 않는다. */}
              <FrictionBadges sessionId={detailActive ? selectedSession : null} />
            </div>
            {/* actions(원본 chart-actions) — date-filter + lang-switcher + 차트 접기. */}
            <div className="chart-actions">
              <div
                className="date-filter"
                id="dateFilter"
                onClick={(e) => {
                  // 트리거 클릭 → 열림 토글(원본 dropdown trigger). 메뉴 내부 클릭은 토글하지 않음.
                  if ((e.target as HTMLElement).closest('.ds-dropdown-trigger')) setDateOpen((v) => !v);
                }}
              >
                <DateRangeDropdown
                  activeRange={activeRange}
                  open={dateOpen}
                  triggerRef={dateTriggerRef}
                  menuRef={dateMenuRef}
                  menuStyle={dateMenuStyle}
                  onSelectPreset={(v: PresetValue) => {
                    setActiveRange({ type: 'preset', value: v });
                    setDateOpen(false);
                  }}
                  onApplyCustom={(from, to) => {
                    setActiveRange({ type: 'custom', from, to });
                    setDateOpen(false);
                  }}
                />
              </div>
              {/* lang-switcher — react-i18next 단일 진입점(LangSwitcher). 과거 classic island +
                  lang-switcher.js + DOM 이동(LangSwitcherSlot) 결선을 대체한다. */}
              <LangSwitcher />
              <button
                className="btn-toggle"
                id="btnToggleChart"
                type="button"
                data-tip={tx('ui:html.chart-section.toggle-title')}
                aria-label={tx('ui:html.chart-section.toggle-aria')}
                aria-expanded={!sectionCollapsed}
                aria-controls="chartSection"
                onClick={toggleSection}
              >
                <svg className="ds-chevron" data-dir={sectionCollapsed ? 'up' : 'down'} aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M2 4.5L6 8.5L10 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </div>
          </div>
          {/* charts-inner(원본 default-view.css) — grid 2fr/1fr. Chart 가 .chart-wrap(timeline) +
              .donut-section>.donut-wrap(donut) 2-셀을 직접 출력하므로 여기서 추가 래핑하지 않는다
              (래핑하면 직계 자식이 1개 → 2fr/1fr grid 붕괴, 도넛이 타임라인 아래로 어긋남 — WP14 버그). */}
          <div className="charts-inner">
            <TimelineChart
              dataByKind={dataByKind}
              donutMode={donutMode}
              feedTimestamps={feedTimestamps}
              tokens={FALLBACK_TOKENS}
              donutPending={donutPending}
              donutLoading={detailActive ? detailLoading && contextTurns.length === 0 : dashboardLoading}
              timelineMeta={<TimelineMeta summary={summary} periodLabel={periodLabel} />}
              donutPeriodLabel={detailActive ? undefined : periodLabel}
              contextSlot={
                <ContextChart
                  turns={contextTurns}
                  loading={detailActive && detailLoading && contextTurns.length === 0}
                  sessionKey={selectedSession}
                />
              }
            />
            {/* cache-panel-overall(원본 index.html :520~543) — charts-inner 3번째 행(.cache-panel grid 1/-1 전체폭).
                fetchCacheStats 결과 결선. CachePanel 이 .cache-panel 래퍼까지 출력하므로 추가 래핑하지 않는다. */}
            <CachePanel data={cacheStats} />
          </div>
        </div>

        {/* ── content-switcher(원본 :547) — default ↔ detail 뷰 전환 컨테이너. ── */}
        <div className="content-switcher">
          {/* defaultView(원본 :549) — 통계 차트(상단 chartSection) + 최근 요청 피드 테이블. */}
          <div id="defaultView" className={detailActive ? 'right-view' : 'right-view active'}>
            <div className="view-section fill card">
              <div className="view-section-header">
                <span className="panel-label">{tx('ui:html.requests-panel.label')}</span>
                <div className="feed-controls">
                  <div id="feedSearchContainer" className="feed-search">
                    <SearchBox
                      value={searchQuery}
                      placeholder={tx('ui:html.requests-panel.search-placeholder')}
                      clearLabel={tx('ui:search-box.clear-label')}
                      onSearch={setSearchQuery}
                      focusSignal={searchFocusSignal}
                    />
                  </div>
                  <div id="typeFilterBtns" className="type-filter-btns">
                    <FilterBar
                      dataAttr="feed-filter"
                      active={feedFilter}
                      onChange={setFeedFilter}
                    />
                  </div>
                </div>
              </div>
              <div className="feed-body" id="feedBody" {...feedFreeze.bind}>
                <div
                  className={feedFreeze.newCount > 0 ? 'scroll-lock-banner visible' : 'scroll-lock-banner'}
                  id="scrollLockBanner"
                >
                  {feedFreeze.newCount > 0 ? (
                    <button type="button" className="scroll-lock-banner-btn" onClick={feedFreeze.jumpToLatest}>
                      {tx('ui:infra.new-requests-banner', { count: feedFreeze.newCount })}
                    </button>
                  ) : null}
                </div>
                <table ref={feedTableRef}>
                  {/* 기본 열 너비는 default-view.css(.feed-col-*)가 정한다 — 피드 영역이 좁으면(1024px 화면 등)
                      컨테이너 쿼리로 너비를 줄이고 in/out/cache 를 숨겨 MESSAGE·SESSION 이 화면 안에 남게 한다.
                      인라인 style 로 두면 CSS 가 덮지 못하므로 넣지 않는다(드래그로 바꾼 너비만 인라인으로 붙는다). */}
                  <colgroup>
                    <col className="feed-col-time" />
                    <col className="feed-col-action" />
                    <col className="feed-col-target" />
                    <col className="feed-col-model" />
                    <col className="feed-col-msg" />
                    <col className="feed-col-in" />
                    <col className="feed-col-out" />
                    <col className="feed-col-cache" />
                    <col className="feed-col-duration" />
                    <col className="feed-col-sess" />
                  </colgroup>
                  <RequestTableHead showSession />
                  <tbody id="requestsBody">
                    {/* 불러오기 실패(ops #15) — 보일 행이 없을 때만. 실제 0건은 지금처럼 빈 표. */}
                    {feedLoadFailed && feedFreeze.rows.length === 0 ? (
                      <tr className="feed-load-failed">
                        <td colSpan={10}>
                          <LoadFailed onRetry={markResync} />
                        </td>
                      </tr>
                    ) : null}
                    {feedFreeze.rows.map((r, i) => (
                      <RequestRow
                        key={(r.id as string) ?? i}
                        r={r}
                        opts={feedRowOpts}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* detailView(원본 :644) — 세션 상세(헤더 + 턴뷰/로그). selectedSession 있을 때 마운트. */}
          <div id="detailView" className={detailActive ? 'right-view card active' : 'right-view card'}>
            {selectedSession ? (
              <SessionDetailContainer
                sessionId={selectedSession}
                projectName={selectedProject ?? ''}
                onDetailData={onDetailData}
              />
            ) : null}
          </div>
        </div>
      </main>
    </>
  );
}
