/**
 * app/SessionsLayout.tsx — 세션 화면('/sessions'·'/sessions/:id'): 왼쪽 프로젝트·세션 목록 + 오른쪽 「모든 세션」 최근 요청 표 또는 세션 상세.
 *
 * 책임(5.2 4a-1 — BrowseLayout 을 홈·세션으로 가른 세션 쪽, 모양은 그대로):
 *  - 상세인지는 주소로 정한다(/sessions/:id, ADR-417 ADR-001 — 주소가 출처). store(selectedSession·rightView)는 BrowseRouteSync 가
 *    주소에 맞춰 따라오지만 첫 렌더에는 아직 비어 있어, 주소로 먼저 판단해야 직접 진입이 목록 표를 한 번 그리고 바뀌지 않는다.
 *  - 홈 칸·홈 훅(숫자 묶음·사용량·지금 볼 것)은 마운트하지 않는다 — 세션 상세로 바로 들어와도 홈 조회가 돌지 않는다.
 *  - 목록 모드: 최근 요청 표(useFeedSeed → useFeedRows → useFeedFreeze). 상세 모드: #chartSection 상세
 *    (컨텍스트 추이·세션 컨텍스트 도넛) + SessionDetailContainer. 상세에서는 표 시드(/api/requests)를 읽지 않는다.
 *  - 프로젝트 선택(store selectedProject)은 이 화면의 목록·「모든 세션」 표만 좁힌다(컨펌 K2 — 홈은 읽지 않는다).
 *  - '/sessions' ↔ '/sessions/:id' 는 같은 Route element 를 공유해 다시 마운트되지 않는다(App.tsx).
 *
 * 의존성: app/browse(use-sessions-seed·use-projects·use-feed-seed·use-detail-chart-data·use-feed-rows·ChartActions·chart-tokens),
 *   features/browse(BrowseSidebar·project-sessions·project-filter), features/session-detail, features/dashboard(ContextChart·use-feed-freeze).
 * 호출 흐름: App → AppRoutes → <Route element={<SessionsLayout/>}> → sessions · sessions/:id (.main-layout 직계 — left-panel·right-panel)
 */
import { useCallback, useMemo, useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { BrowseSidebar } from '../features/browse';
import { FeedSkeletonRows } from '../features/browse/skeleton-rows';
import { TimelineChart } from '../components/TimelineChart';
import { useColResize } from '../components/use-col-resize';
import { type DataByKind, type DonutDatum } from '../components/chart-data';
import { RequestTableHead } from '../components/render/RequestTableHead';
import { RequestRow } from '../components/render/RequestRow';
import { SearchBox } from '../components/SearchBox';
import { FilterBar } from '../components/FilterBar';
import { LoadFailed } from '../components/LoadFailed';
import { ReadingPlace, useUnseenRows } from '../lib/reading-place';
import { NewRowsBanner } from '../components/NewRowsBanner';
import { useFeedFreeze } from '../features/dashboard/use-feed-freeze';
import { ContextChart } from '../features/dashboard/ContextChart';
import { SessionDetailContainer } from '../features/session-detail';
import { CleanedNotice } from '../features/session-detail/CleanedNotice';
import { SessionDetailHead } from '../features/session-detail/SessionDetailHead';
import { sessionAliasOf, sessionTitleOf } from '../features/session-detail/session-title';
import { ContextSummary } from '../features/session-detail/ContextSummary';
import { useChangeCount } from '../lib/change-count';
import { useSessionSummary } from '../lib/session-summary-api';
import { mergeSessionLists, projectSessionsView, useProjectSessions } from '../features/browse/project-sessions';
import { resetPages } from '../features/browse/session-pages';
import { projectFilterOf } from '../features/browse/project-filter';
import { useSSEStore } from '../stores/sse-store';
import { useAppStore, type ActiveRange } from '../stores/app-store';
import { usePersistentFlag } from '../lib/persistent-flag';
import { rangeKey, rangeToParams } from './compute-range';
import { SESSIONS_PATH, sessionIdFromPath, sessionPath } from './browse-route';
import { useSessionsSeed } from './browse/use-sessions-seed';
import { useProjects } from './browse/use-projects';
import { useFeedSeed } from './browse/use-feed-seed';
import { useDetailChartData } from './browse/use-detail-chart-data';
import { useFeedRows } from './browse/use-feed-rows';
import { ChartActions } from './browse/ChartActions';
import { FALLBACK_TOKENS } from './browse/chart-tokens';

/** 세션 화면 기간 — 늘 전체(보관 기간 안). 상수라 데이터 훅이 기간 때문에 다시 읽지 않는다. */
const SESSIONS_RANGE: ActiveRange = { type: 'preset', value: 'all' };
const SESSIONS_RANGE_PARAMS = rangeToParams(SESSIONS_RANGE);

/** 상세에는 요청 추이(타임라인)·종류/모델 도넛이 없다 — 매 렌더 새 배열을 만들지 않게(memo(Chart) 보존). */
const NO_DONUT: DonutDatum[] = [];
const NO_TIMESTAMPS: number[] = [];

export function SessionsLayout(): ReactElement {
  const { t: tBase } = useTranslation();
  const tx = useCallback(
    (key: string, vars?: Record<string, unknown>): string => tBase(key, vars) as unknown as string,
    [tBase],
  );
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // 상세 = 주소(/sessions/:id). 첫 렌더부터 맞다 — store 는 BrowseRouteSync 가 마운트 뒤 맞춘다.
  const openSession = sessionIdFromPath(pathname);
  const detailActive = openSession != null;

  // 왼쪽 세션 캐시 + 라이브 피드 — sse-store SSoT.
  const sessions = useSSEStore((s) => s.sessions);
  // SSE 재연결 신호(ops #14) — 끊긴 동안 빠진 요청·세션을 다시 읽는다(데이터 훅 의존성).
  const sseResyncs = useSSEStore((s) => s.resyncs);
  const markResync = useSSEStore((s) => s.markResync);
  const feed = useSSEStore((s) => s.feed);

  const selectedProject = useAppStore((s) => s.selectedProject);
  const donutMode = useAppStore((s) => s.donutMode);
  const setSelectedProject = useAppStore((s) => s.setSelectedProject);
  // 피드 type 필터 / 검색 질의 — app-store SSoT(P2-08).
  const feedFilter = useAppStore((s) => s.feedFilter);
  const searchQuery = useAppStore((s) => s.searchQuery);
  const setFeedFilter = useAppStore((s) => s.setFeedFilter);
  const setSearchQuery = useAppStore((s) => s.setSearchQuery);
  // 검색 포커스 신호(keyboard-shortcuts `/`·⌘F) — feed SearchBox 가 이 값 증가 시 자기 input 을 focus.
  const searchFocusSignal = useAppStore((s) => s.searchFocusSignal);

  // 프로젝트 선택 — 이 화면의 목록·「모든 세션」 표만 좁힌다(미선택·메타 문서 가상 키 = 모든 프로젝트, 홈은 읽지 않는다 K2).
  const projectFilter = projectFilterOf(selectedProject);
  // 기간 — 세션 화면은 늘 「전체(보관 기간 안)」 로 읽는다(5.2 4c-2 팀장 결정). 홈 기간 단추(store activeRange)를 따르면
  //   홈에서 「오늘」 을 고른 뒤 세션 화면이 보이지 않는 채로 오늘 세션만 남았다. 이 화면엔 기간 단추가 없다(시안).
  const activeRange = SESSIONS_RANGE;
  const usageRange = SESSIONS_RANGE_PARAMS;
  // 선택 프로젝트 세션 따로 읽기(ops #26) — 전체 목록(최근 500건부터) 밖의 오래된 프로젝트 세션이 비어 보이지 않게.
  const projectSessions = useProjectSessions(projectFilter, usageRange, sseResyncs);
  const sidebarSessions = useMemo(() => mergeSessionLists(sessions, projectSessions.rows, projectFilter), [sessions, projectSessions.rows, projectFilter]);

  // ── 데이터 훅 — 세션 화면 것만 ──
  const { sessionsLoading, sessionsLoadFailed, moreSessions } = useSessionsSeed(activeRange, 'sessions');
  const { projects } = useProjects(activeRange, sseResyncs);
  // 「모든 세션」 표 시드 — 상세에서는 표가 안 보이므로 읽지 않는다.
  const { seedRequests, feedBeforeSeed, seedProject, feedLoadFailed, feedLoading } = useFeedSeed({
    activeRange, sseResyncs, projectFilter, enabled: !detailActive,
  });
  // 세션 상세 차트(컨텍스트 추이·세션 도넛) — turns 는 SessionDetailContainer 가 받아 onDetailData 로 올린다.
  const {
    onDetailData, detailLoading, detailFailed, contextTurns, donutCache, donutPending, detailTitle, detailAlias, detailTurnCount, detailContextSaturation,
  } = useDetailChartData(openSession, tx);
  // 열린 세션의 목록 행(프로젝트·진행 상태) — 프로젝트를 고르지 않고 열어도 빵부스러기에 그 세션 프로젝트가 보인다.
  const openRow = useMemo(() => (openSession ? sidebarSessions.find((s) => s.id === openSession) ?? null : null), [openSession, sidebarSessions]);
  // 상세 응답 전에는 목록 행의 제목을 쓴다 — 세션 ID 로 보였다가 제목으로 바뀌지 않게.
  const headRow = detailTitle.state === 'unknown' ? openRow : null;
  // 사실 줄 값(모델·시작·사용량·캐시 적중률) — 새 턴이 쌓이면 다시 읽는다.
  const facts = useSessionSummary(openSession, useChangeCount(openSession, detailTurnCount ?? undefined));
  // 원본이 정리된 세션 — 차트·탭 대신 까닭과 남은 합계를 보인다.
  const cleaned = facts?.cleaned ?? null;
  // 마찰 카드 [오류 요청] → [요청] 탭.
  const setDetailTab = useAppStore((s) => s.setDetailTab);
  const showRequests = useCallback(() => setDetailTab('requests'), [setDetailTab]);
  const dataByKind: DataByKind = useMemo(() => ({ type: NO_DONUT, model: NO_DONUT, cache: donutCache }), [donutCache]);

  // 최근 요청 표 행 — 라이브 feed + 시드 병합, 프로젝트·종류·검색 필터(app/browse/use-feed-rows).
  const { filteredFeedRows } = useFeedRows({
    feed, seedRequests, feedBeforeSeed, seedProject, projectFilter, sidebarSessions, feedFilter, searchQuery,
  });
  // 표 위에 포인터가 있는 동안 행 순서를 고정 — 새 요청이 끼어들어 누르려던 행이 밀리지 않게(ux-clarity A10).
  const feedBodyRef = useRef<HTMLDivElement>(null);
  const feedKey = JSON.stringify([feedFilter, searchQuery, projectFilter]);
  const feedFreeze = useFeedFreeze(filteredFeedRows, JSON.stringify([feedFilter, searchQuery, feedLoading]));
  // 새 요청 알림 — 내려 읽는 중이면 위에 더해진 것과 멈춰 둔 것을 함께 센다. 맨 위에서는 포인터가 멈춰 둔 것만이다.
  const unseen = useUnseenRows(feedBodyRef, feedFreeze.rows, feedKey);
  const newRequests = unseen.count + feedFreeze.newCount;
  const newRequestsText = newRequests === 0 ? null : tx(unseen.reading ? 'ui:infra.new-requests-above' : 'ui:infra.new-requests-banner', { count: newRequests });
  const showNewRequests = (): void => {
    if (feedBodyRef.current) feedBodyRef.current.scrollTop = 0; // 내려 읽던 중이면 새 행은 위에 있다
    feedFreeze.jumpToLatest();
  };

  // 세션 열기 — 주소가 출처라 주소를 옮긴다(BrowseRouteSync 가 store 를 따라 맞춘다).
  //   프로젝트 필터는 바꾸지 않는다 — "모든 프로젝트" 에서 세션 하나를 열고 돌아왔을 때 표가 그 프로젝트로 좁혀져 있지 않게.
  const handleSelectSession = useCallback((id: string) => navigate(sessionPath(id)), [navigate]);
  // 피드 Session 셀(sess-id-link) 클릭 → 상세 이동(원본 feed-interactions.js#wireDefaultViewClicks).
  const onGotoSession = useCallback((id: string, _project: string) => handleSelectSession(id), [handleSelectSession]);
  // RequestRow opts — 안정 ref(useMemo)로 묶어 RequestRow(memo)의 shallow 비교를 보존한다.
  //   인라인 `opts={{...}}` 리터럴은 매 렌더 새 신원이라 SSE new_request 1건마다 피드 200행 전부가 재렌더된다.
  const feedRowOpts = useMemo(() => ({ showSession: true, onGotoSession }), [onGotoSession]);
  // BrowseSidebar 콜백 — useCallback 으로 안정화해 행(memo)을 보호한다.
  //   목록 머리의 프로젝트 선택 상자가 고른 값(빈 값 = 모든 프로젝트)을 그대로 넣는다(4c-1 — 프로젝트 표를 대신함).
  const handleSelectProject = useCallback((p: string | null) => {
    resetPages(p ? projectSessionsView(p, SESSIONS_RANGE_PARAMS) : rangeKey(SESSIONS_RANGE)); // 바꾼 목록은 처음 길이부터
    setSelectedProject(p);
  }, [setSelectedProject]);
  // 「모든 세션 · 최근 요청」 행 — 상세를 닫는 것과 같은 주소(/sessions, D1).
  const handleSelectAll = useCallback(() => navigate(SESSIONS_PATH), [navigate]);

  // 피드 테이블 컬럼 리사이즈(원본 col-resize.js) — useColResize 가 th 핸들 부착/드래그/영속.
  const feedTableRef = useRef<HTMLTableElement>(null);
  useColResize(feedTableRef, { storageKey: 'feed' });

  // 상세 차트 접기 — 접힘 상태는 브라우저에 기억한다(5.0 AS-20). 홈 「자세히」(spyglass.home-detail-open)와는 따로 둔다.
  const [chartCollapsed, setChartCollapsed] = usePersistentFlag('spyglass.chart-collapsed', false);
  const toggleChart = useCallback(() => setChartCollapsed((v) => !v), [setChartCollapsed]);

  return (
    // Fragment — .main-layout(AppShell) grid 직계 자식으로 left-panel·right-panel 전개.
    <>
      <BrowseSidebar
        projects={projects}
        sessions={sidebarSessions}
        more={projectFilter ? projectSessions.more : moreSessions}
        selectedProject={projectFilter}
        selectedSession={openSession}
        sessionsLoading={projectFilter ? projectSessions.loading : sessionsLoading}
        onSelectProject={handleSelectProject}
        onSelectSession={handleSelectSession}
        onSelectAll={handleSelectAll}
        sessionsLoadFailed={projectFilter ? projectSessions.failed : sessionsLoadFailed}
      />

      <main className="right-panel" data-testid="sessions-main" tabIndex={-1}>
        {/* 화면 머리 — 레일과 같은 이름(B3). 같은 키(ui:rail.sessions)를 써서 두 이름이 어긋날 수 없다.
            오른쪽 칸 안에 둔다 — 두 칸 위에 두면 왼쪽 패널의 시작 높이가 문서 건강과 달라 오갈 때 칸이 움직인다. */}
        <h1 className="screen-title">{tx('ui:rail.sessions')}</h1>
        {/* 상세 차트 칸(#chartSection 상세 모드) — 세션 머리(제목·ID·프로젝트·마찰 배지)와 컨텍스트 추이·세션 컨텍스트 도넛.
            CSS(default-view.css)가 chart-mode-detail 로 타임라인을 숨기고 #contextGrowthChart 를 보인다. */}
        {detailActive ? (
          <div className={`view-section card card--compact chart-mode-detail${chartCollapsed ? ' chart-collapsed' : ''}`} id="chartSection" data-cleaned={cleaned ? '' : undefined}>
            {/* 세션 머리(S11~S14) — 빵부스러기 · 제목 · 상태 · 마찰 배지 · 사실 줄 6칸. */}
            <SessionDetailHead
              sessionId={openSession}
              title={headRow ? sessionTitleOf(headRow) : detailTitle}
              alias={cleaned ? { session: null, project: cleaned.projectAliasNo } : headRow ? sessionAliasOf(headRow) : detailAlias}
              projectName={openRow?.project_name ?? cleaned?.projectName ?? null}
              liveState={openRow?.live_state ?? (facts ? (facts.endedAt ? 'ended' : 'live') : null)}
              turnCount={cleaned ? null : detailTurnCount}
              facts={facts}
              onBack={handleSelectAll}
              onShowRequests={showRequests}
            />
              <div className="view-section-header">
                {/* 컨텍스트 차트 머리 — 현재 %와 남은 한도(S15). 세션 화면에서 이 %는 여기 한 곳(D3). */}
                <ContextSummary saturation={detailContextSaturation} live={openRow ? openRow.live_state !== 'ended' && !openRow.ended_at : !facts?.endedAt} />
                {/* 상세는 세션 단위 값이라 기간 선택이 없다(detail-filter-scope). */}
                <ChartActions collapsed={chartCollapsed} onToggle={toggleChart} />
              </div>
              <div className="charts-inner" id="sessionChartBody">
                <TimelineChart
                  dataByKind={dataByKind}
                  donutMode={donutMode}
                  feedTimestamps={NO_TIMESTAMPS}
                  tokens={FALLBACK_TOKENS}
                  donutPending={donutPending}
                  donutLoading={detailLoading && contextTurns.length === 0}
                  contextSlot={
                    <ContextChart
                      turns={contextTurns}
                      loading={detailLoading && contextTurns.length === 0}
                      failed={detailFailed && !chartCollapsed}
                      onRetry={markResync}
                      sessionKey={openSession}
                    />
                  }
                />
                {cleaned && !chartCollapsed ? <CleanedNotice cleaned={cleaned} /> : null}
              </div>
          </div>
        ) : null}

        {/* ── content-switcher(원본 :547) — 「모든 세션」 표 ↔ 세션 상세 전환 컨테이너. ── */}
        <div className="content-switcher">
          {/* defaultView(원본 :549) — 「모든 세션」 최근 요청 표. 상세를 닫으면 스크롤·열 너비가 그대로 남게 숨기기만 한다. */}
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
                    <FilterBar dataAttr="feed-filter" active={feedFilter} onChange={setFeedFilter} />
                  </div>
                </div>
              </div>
              <div className="feed-body" id="feedBody" ref={feedBodyRef} {...feedFreeze.bind}>
                <NewRowsBanner id="scrollLockBanner" text={newRequestsText} onClick={showNewRequests} />
                <table ref={feedTableRef}>
                  {/* 기본 열 너비는 default-view.css(.feed-col-*)가 정한다 — 피드 영역이 좁으면 컨테이너 쿼리로 너비를 줄이고
                      in/out/cache 를 숨긴다. 인라인 style 로 두면 CSS 가 덮지 못하므로 넣지 않는다(드래그로 바꾼 너비만 인라인). */}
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
                      <RequestRow key={(r.id as string) ?? i} r={r} opts={feedRowOpts} />
                    ))}
                    {/* 첫 답 전 — 먼저 온 라이브 행 아래를 같은 모양의 행으로 채운다. */}
                    {feedLoading ? <FeedSkeletonRows /> : null}
                  </tbody>
                </table>
                <ReadingPlace box={feedBodyRef} rowsIn="tbody" resetKey={feedKey} />
              </div>
            </div>
          </div>

          {/* detailView(원본 :644) — 세션 상세(턴뷰/로그). 주소가 세션을 가리킬 때 마운트. */}
          <div id="detailView" className={detailActive ? 'right-view card active' : 'right-view card'}>
            {openSession && cleaned ? (
              // 차트를 접어 두었으면 그 자리가 없어 여기서 알린다.
              chartCollapsed ? <CleanedNotice cleaned={cleaned} /> : null
            ) : openSession ? (
              <SessionDetailContainer
                sessionId={openSession}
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
