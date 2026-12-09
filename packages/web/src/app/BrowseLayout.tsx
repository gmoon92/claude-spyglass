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
// 데이터 population:
//   - 마운트 시 fetchDashboard(projects/types) + fetchModelUsage(model 도넛) + fetchAllSessions(세션 시드)
//     + fetchRequests(피드 시드)를 호출해 컨트롤드 props 로 세팅한다.
//   - 좌측 세션 캐시는 sse-store.sessions(P4-05) 가 SSoT(라이브 갱신). 초기 history 는
//     fetchAllSessions → setSessions 로 시드하고, 이후 SSE 가 patch 한다.
//   - 피드(#requestsBody)는 sse-store.feed(라이브) + 초기 fetchRequests 시드를 id-dedup 병합해 렌더한다.
//     원본 feed-live.js prependRequest 의 DOM 행을 RequestRow(showSession:true) 선언적 렌더로 대체.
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
import type { ProjectLike } from '../features/browse/Sidebar';
import { BrowseSidebar } from '../features/browse';
import { type ChartTokens } from '../components/Chart';
import { TimelineChart } from '../components/TimelineChart';
import { useColResize } from '../components/use-col-resize';
import { type DataByKind, type DonutDatum } from '../components/chart-data';
import { RequestTableHead } from '../components/render/RequestTableHead';
import { RequestRow, buildSearchHaystack } from '../components/render/RequestRow';
import { SearchBox } from '../components/SearchBox';
import { FilterBar } from '../components/FilterBar';
import { subTypeOf, SUB_TYPES } from '../features/dashboard/request-types';
import { useFeedFreeze } from '../features/dashboard/use-feed-freeze';
import { SessionDetailContainer } from '../features/session-detail';
import type { TurnRow } from '../features/session-detail/turns-fetcher';
import { ContextChart } from '../features/dashboard/ContextChart';
import {
  toContextTurns,
  buildContextDonut,
  isAwaitingPostCompact,
  type SessionTurnLike,
} from '../features/dashboard/detail-chart-data';
import { DateRangeDropdown, rangeLabel } from '../components/DateRangeDropdown';
import { useInRouterContext } from 'react-router-dom';
import { StatusLine } from '../features/dashboard/StatusLine';
import { useFloatingMenuPosition } from '../components/use-floating-menu-position';
import { useSSEStore } from '../stores/sse-store';
import { useAppStore } from '../stores/app-store';
import type { PresetValue } from '../stores/app-store';
import { deriveBrowseData } from './browse-data';
import { rangeToParams, rangeToMetricParams, buildModelUsageParams } from './compute-range';
import {
  fetchDashboard,
  fetchAllSessions,
  fetchAllSessionsResult,
  fetchRequestsResult,
  fetchCacheStats,
  type RequestRow as RequestRowData,
} from '../api/fetchers';
import { fetchModelUsage } from '../features/dashboard/metrics-fetchers';
import { CachePanel } from '../features/dashboard/CachePanel';
import { LoadFailed } from '../components/LoadFailed';
import { mergeSessionLists, useProjectSessions } from '../features/browse/project-sessions';
import { ProjectFilterChip } from '../features/browse/ProjectFilterChip';
import { filterRowsByProject, projectFilterOf, projectSessionIds } from '../features/browse/project-filter';
import { UsageInsights } from '../features/dashboard/UsageInsights';
import { FrictionBadges } from '../features/session-detail/FrictionBadges';
import type { CacheStats } from '../features/dashboard/cache-stats';
import type { DashboardSummary } from '../schema/api-schema';
import { TimelineMeta } from '../components/TimelineMeta';
import { LangSwitcher } from '../components/LangSwitcher';

/**
 * Chart 색 토큰 폴백 — design-tokens.css 주입 전(SSR/초기) 안전 기본.
 */
const FALLBACK_TOKENS: ChartTokens = {
  modelTokens: { haiku: '#7dd3fc', sonnet: '#d97757', opus: '#a78bfa', fable: '#2dd4bf', mythos: '#a3e635', other: '#94a3b8', external: '#f472b6', synthetic: '#6e7681', unknown: '#6e7681' },
  cacheTokens: { read: '#10B981', creation: '#B794F6', others: '#6E7681' },
  typeColors: { prompt: '#d97757', tool_call: '#4ade80', system: '#f59e0b' },
};

/** RequestRow 가 받는 RowLike 최소 형태(피드 이벤트/REST 행 공용). */
type FeedRowLike = { id?: string | null; [k: string]: unknown };

/** 필터와 다른 시드 대신 쓰는 빈 배열 — 매 렌더 새 배열을 만들지 않게(memo 보존). */
const EMPTY_ROWS: RequestRowData[] = [];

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
  const setSessions = useSSEStore((s) => s.setSessions);
  // SSE 캐시미스 신호(sse-store) — true 면 좌측 세션 목록을 네트워크로 재시드해야 한다(기능 결함 #11).
  const needsSessionsRefetch = useSSEStore((s) => s.needsSessionsRefetch);
  // SSE 재연결 신호(ops #14) — 끊긴 동안 빠진 요청·세션·통계를 다시 읽는다(아래 population effect 의존성).
  const sseResyncs = useSSEStore((s) => s.resyncs);
  const markResync = useSSEStore((s) => s.markResync);
  // 좌측 세션 목록 초기/전환 로딩 — 첫 시드 fetch 전(또는 프로젝트 전환 중) 빈 목록을 "데이터 없음" 대신
  //   스켈레톤으로 보여주기 위한 표지. 초기값 true(마운트 직후 population fetch 예정).
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const feed = useSSEStore((s) => s.feed);

  const selectedProject = useAppStore((s) => s.selectedProject);
  const selectedSession = useAppStore((s) => s.selectedSession);
  const rightView = useAppStore((s) => s.rightView);
  const donutMode = useAppStore((s) => s.donutMode);
  const setChartMode = useAppStore((s) => s.setChartMode);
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
  const periodLabel = useMemo(() => rangeLabel(activeRange, tx), [activeRange, tx]);
  // 사용량 한 줄(F3)의 "토큰을 가장 많이 쓴 요청" 기간 — 날짜 필터를 바꿀 때만 다시 계산한다.
  const usageRange = useMemo(() => rangeToParams(activeRange), [activeRange]);
  // 선택 프로젝트 세션 따로 읽기(ops #26) — 전체 목록(최근 500건) 밖의 오래된 프로젝트 세션이 비어 보이지 않게.
  // 대시보드 프로젝트 필터 — 출처는 스토어 selectedProject 하나(미선택·메타 문서 가상 키 = 모든 프로젝트).
  //   지표·도넛·캐시·최근 요청 표·타임라인이 모두 이 값을 따른다(프로젝트 선택 전체 적용).
  const projectFilter = projectFilterOf(selectedProject);
  const projectSessions = useProjectSessions(projectFilter, usageRange, sseResyncs);
  // 사용량 한 줄(일별 추이·Top 요청)도 프로젝트 필터를 따른다.
  const usageInsightsRange = useMemo(() => ({ ...usageRange, project: projectFilter }), [usageRange, projectFilter]);
  const sidebarSessions = useMemo(() => mergeSessionLists(sessions, projectSessions), [sessions, projectSessions]);
  const setActiveRange = useAppStore((s) => s.setActiveRange);

  // 데이터 population 상태.
  const [projects, setProjects] = useState<ProjectLike[]>([]);
  const [donutType, setDonutType] = useState<DonutDatum[]>([]);
  const [donutModel, setDonutModel] = useState<DonutDatum[]>([]);
  // 피드 시드 — 초기 /api/requests. 이후 SSE feed 가 우선(id-dedup 병합).
  const [seedRequests, setSeedRequests] = useState<RequestRowData[]>([]);
  // 시드가 어느 필터로 받은 것인지 — 프로젝트를 바꾼 직후 이전 프로젝트 시드가 섞여 보이지 않게.
  const [seedProject, setSeedProject] = useState<string | null>(null);
  // 조회 실패 표시(ops #15) — 실제 0건과 구분해 "불러오기 실패 [다시 시도]" 를 보인다.
  const [feedLoadFailed, setFeedLoadFailed] = useState(false);
  const [sessionsLoadFailed, setSessionsLoadFailed] = useState(false);
  // 차트 헤더 timeline-meta 통계(/api/dashboard summary) — 레거시 fetchDashboard stat 쓰기 복원.
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  // cache-panel-overall(/api/stats/cache) — 레거시 fetchCacheStats→renderCachePanel 복원.
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);


  // detail 활성 판정 — rightView==='detail' && 선택 세션 존재.
  const detailActive = rightView === 'detail' && !!selectedSession;

  // ── 이슈1: detail 모드 차트 데이터 — 선택 세션 turns 에서 파생 ──
  //   레거시 setChartMode('detail')(chart-policy.ts) + flat-view.ts(DETAIL_FILTER_CHANGED)가
  //   세션 turns/requests 로 cache 도넛 + #contextGrowthChart 를 채우던 경로 복원.
  //   turns 의 fetch 소유자는 SessionDetailContainer(유일) — 동일 turns 를 onDetailData 콜백으로
  //   상향 수신한다. 과거 여기서 useSessionDetail 을 또 호출해 같은 세션 turns 를 2회 fetch 하던
  //   중복(주의 3)을 제거. selectedSession 없을 땐 컨테이너 미마운트 → 빈 기본값 유지.
  //   contextSaturation: 세션 단건 응답의 context_saturation — 세션 도넛(현재 컨텍스트 %) 입력(ux-clarity A5).
  type DetailData = { turns: TurnRow[]; loading: boolean; contextSaturation: unknown };
  const [detailData, setDetailData] = useState<DetailData>({
    turns: [],
    loading: false,
    contextSaturation: null,
  });
  const onDetailData = useCallback((d: DetailData) => setDetailData(d), []);
  const detailTurns = detailData.turns;
  const detailLoading = detailData.loading;

  // ContextChart 입력(누적 토큰) — turns 의 prompt 통과(toContextTurns). default 모드엔 빈 배열.
  const contextTurns = useMemo(
    () => (detailActive ? toContextTurns(detailTurns as unknown as SessionTurnLike[]) : []),
    [detailActive, detailTurns],
  );

  // 세션 도넛 — 현재 컨텍스트 사용률 2-슬라이스(사용 중 / 남은 한도). 서버 context_saturation.latest_* 기준이라
  //   /compact 뒤에는 따라 내려간다. 예전 '캐시 경유 비율' 도넛은 늘 99% 근처라 컨텍스트 %로 오해됐다(ux-clarity A5).
  //   데이터 키는 레거시 donutMode 'cache' 를 그대로 쓴다(Chart.tsx 가운데 % 산식 = _cacheCreation ÷ 슬라이스 합).
  const detailContextSaturation = detailData.contextSaturation;
  const donutCache: DonutDatum[] = useMemo(
    () =>
      detailActive
        ? buildContextDonut(detailContextSaturation, {
            used: tx('ui:chart.label.context-used'),
            free: tx('ui:chart.label.context-free'),
          })
        : [],
    [detailActive, detailContextSaturation],
  );
  // 압축 직후(다음 요청 전)에는 압축 전 값을 그리지 않고 '압축 후 측정 대기' 를 보인다(배지와 같은 문구 키).
  //   다음 요청이 오면 SessionDetailContainer 의 useSessionLoad 가 compactSignals·new_proxy_request 로 다시 받아 풀린다.
  const donutPending = useMemo(
    () =>
      detailActive && isAwaitingPostCompact(detailContextSaturation)
        ? {
            label: tx('ui:anomaly.context-saturation.awaiting.label'),
            title: tx('ui:anomaly.context-saturation.awaiting.tooltip'),
          }
        : null,
    [detailActive, detailContextSaturation, tx],
  );

  // 차트 모드 → 도넛 모드 SSoT 동기(레거시 setChartMode: detail→cache / default→model).
  //   store.donutMode 를 단일 진실로 유지하기 위해 detailActive 변화 시 setChartMode 로 흘린다
  //   (Chart 는 donutMode prop 컨트롤드 — dataByKind 와 함께 모드별 활성셋 선택).
  useEffect(() => {
    setChartMode(detailActive ? 'detail' : 'default');
  }, [detailActive, setChartMode]);

  const dataByKind: DataByKind = useMemo(
    () => ({ type: donutType, model: donutModel, cache: donutCache }),
    [donutType, donutModel, donutCache],
  );

  // 피드 행 — 라이브 feed(head=최신) + 초기 시드 병합. 동일 id 는 라이브 우선.
  //   프로젝트 필터가 있으면 그 프로젝트 세션 행만 — SSE 행에는 project_name 이 없어 세션 id 로 거른다
  //   (project-filter.ts). 타임라인 입력(feedTimestamps)도 이 행에서 나오므로 함께 좁혀진다.
  const seedForFilter = seedProject === projectFilter ? seedRequests : EMPTY_ROWS;
  const filterIds = useMemo(
    () => projectSessionIds(projectFilter, sidebarSessions, seedForFilter as ReadonlyArray<{ session_id?: unknown }>),
    [projectFilter, sidebarSessions, seedForFilter],
  );
  const feedRows: FeedRowLike[] = useMemo(() => {
    const liveIds = new Set(feed.map((r) => r.id));
    const seedTail = seedForFilter.filter((r) => !liveIds.has(r.id as string));
    const rows = [...(feed as unknown as FeedRowLike[]), ...(seedTail as unknown as FeedRowLike[])];
    return filterRowsByProject(rows as Array<FeedRowLike & { session_id?: unknown }>, filterIds);
  }, [feed, seedForFilter, filterIds]);

  // 타임라인 버킷 입력(feed timestamp epoch ms 배열) — feed 변경 시에만 갱신(ref 안정).
  //   30초 sliding window tick 과 bucketizeByMinute 파생은 TimelineChart 가 로컬 소유한다(병목 #2):
  //   tick state 를 여기서 빼내 30초 갱신이 BrowseLayout(=피드 테이블)을 재렌더하지 않게 한다.
  const feedTimestamps: number[] = useMemo(
    () =>
      feedRows
        .map((r) => (typeof r.timestamp === 'number' ? r.timestamp : Number(r.timestamp)))
        .filter((n) => Number.isFinite(n)) as number[],
    [feedRows],
  );

  // 피드 type 필터 + 검색 — 원본 feed-interactions.js: sub-type 키는 data-sub-type, 그 외는 data-type 매칭 + haystack.includes.
  const filteredFeedRows: FeedRowLike[] = useMemo(() => {
    const isSubType = (SUB_TYPES as readonly string[]).includes(feedFilter);
    const q = searchQuery; // app-store 가 이미 normalize(trim+lowercase) 한 값.
    return feedRows.filter((r) => {
      if (feedFilter !== 'all') {
        const ok = isSubType
          ? subTypeOf(r as never) === feedFilter
          : ((r.type as string) ?? '') === feedFilter;
        if (!ok) return false;
      }
      if (q && !buildSearchHaystack(r as never).includes(q)) return false;
      return true;
    });
  }, [feedRows, feedFilter, searchQuery]);

  // 표 위에 포인터가 있는 동안 행 순서를 고정 — 새 요청이 끼어들어 누르려던 행이 밀리지 않게(ux-clarity A10).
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
  );

  // 피드 테이블 컬럼 리사이즈(원본 col-resize.js) — useColResize 가 th 핸들 부착/드래그/영속.
  const feedTableRef = useRef<HTMLTableElement>(null);
  useColResize(feedTableRef, { storageKey: 'feed' });

  // ── 차트 헤더 chart-actions(원본 index.html chart-actions) ──
  // 차트 접기 토글(#btnToggleChart) — 로컬 state → #chartSection collapsed 클래스.
  const [chartCollapsed, setChartCollapsed] = useState(false);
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

  // population — activeRange 기준 로드. 마운트 1회 + activeRange 변경 시 재조회(date-filter-propagation).
  //   레거시 api.js: range 변경 → cs:active-range-changed → buildQuery(getDateRange()) 로 요청/통계/세션
  //   재조회. React 에선 activeRange 를 effect 의존성으로 두어 동일 재조회를 선언적으로 재현한다.
  //   range→params 변환은 compute-range(app 계층 어댑터, 레거시 computeRange/getMetricRangeParams 1:1):
  //     - REST(requests/dashboard/sessions/stats/cache): rangeToParams → {} | {from,to}
  //     - metrics(model-usage donut): rangeToMetricParams → {from,to} | {range:'all'}
  //   'all'/null 은 {} (전체) — 서버 기본. 재조회 결과가 빈 배열이어도 셸/피드 테이블 구조는 유지되어
  //   콘텐츠가 사라지지 않는다(행만 0개). fetcher 는 실패 시 안전 폴백([]/null)이라 throw 로 언마운트 없음.
  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const restRange = rangeToParams(activeRange);

    // 세션 목록 — 도착 즉시 setSessions + 로딩 해제(A4). 과거엔 5개 Promise.all 의 .finally 에서만
    //   sessionsLoading 을 풀어, 세션이 먼저 와도 가장 느린 요청(dashboard 등)이 끝날 때까지 좌측
    //   세션 스켈레톤이 유지됐다. 영역별 독립 로딩으로 분리 — 세션은 자기 응답 속도로 표시된다.
    fetchAllSessionsResult(restRange, 500, signal)
      .then(({ rows: allSessions, failed }) => {
        if (signal.aborted) return;
        // 실패면 직전 목록을 두고 실패만 표시한다(ops #15) — 빈 배열로 덮으면 "세션 없음" 으로 보였다.
        if (!failed) setSessions(allSessions as unknown as Parameters<typeof setSessions>[0]);
        setSessionsLoadFailed(failed);
        setSessionsLoading(false);
      })
      .catch(() => {
        if (!signal.aborted) setSessionsLoading(false);
      });
    return () => ctrl.abort();
    // sseResyncs: 재연결 뒤 다시 읽기(ops #14). 세션 목록은 프로젝트 필터와 무관(왼쪽은 모든 세션에서 고른다).
  }, [setSessions, activeRange, sseResyncs]);

  // 차트/통계/피드 시드 — 프로젝트 필터를 따른다(프로젝트 선택 전체 적용). 예전엔 진입 auto-select 가
  //   프로젝트를 채울 때 재발화하지 않도록 project 를 deps 에서 뺐지만, 이제 auto-select 가 없고
  //   필터를 바꾸면 이 4개 숫자 묶음을 다시 읽는 것이 맞다. projects(왼쪽 표)는 서버가 늘 전체로 준다.
  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const restRange = rangeToParams(activeRange);
    (async () => {
      const [dashboard, requests, cache] = await Promise.all([
        fetchDashboard(restRange, signal, projectFilter),
        fetchRequestsResult({ limit: 200, range: restRange, project: projectFilter }, signal),
        fetchCacheStats(restRange, signal, projectFilter),
      ]);
      if (signal.aborted) return;
      const derived = deriveBrowseData(dashboard);
      if (dashboard) setProjects(derived.projects);
      setDonutType(derived.donutType);
      // 실패면 직전 시드를 두고 실패만 표시한다(ops #15).
      if (!requests.failed) {
        setSeedRequests(requests.rows);
        setSeedProject(projectFilter);
      }
      setFeedLoadFailed(requests.failed);
      // timeline-meta 통계 — fetchDashboard summary 재사용(별도 /api/stats 불요, api.js 와 동일 SoT).
      setSummary((dashboard?.summary as DashboardSummary | undefined) ?? null);
      // cache-panel-overall — /api/stats/cache 응답(camelCase hitRate/cacheReadTokens/cacheCreationTokens).
      setCacheStats((cache as unknown as CacheStats | null) ?? null);
    })().catch(() => {
      /* silent — fetcher 가 이미 안전 폴백(null/[]). UI 는 빈 상태 유지(원본 silent catch 동치). */
    });
    return () => ctrl.abort();
    // sseResyncs: 재연결 뒤 다시 읽기(ops #14). 피드는 seed 를 새로 받아 live 와 id 로 합치므로 빈 구간이 메워진다.
  }, [activeRange, sseResyncs, projectFilter]);

  // 모델 도넛 — selectedProject 스코프 fetch 를 메인 population 에서 분리(A3 연쇄 리로드 방지).
  //   model-usage 만 selectedProject 에 의존하므로 별도 effect 로 떼어내, 프로젝트 전환/auto-select 시
  //   가벼운 이 요청만 재발화하고 dashboard/sessions/requests/cache(project 무관)는 건드리지 않는다.
  //   buildModelUsageParams 로 파라미터 합성(순수·테스트 가능). signal 로 stale 응답 덮어쓰기 차단.
  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const modelUsageParams = buildModelUsageParams(rangeToMetricParams(activeRange), projectFilter);
    (async () => {
      const modelUsage = await fetchModelUsage(modelUsageParams, signal);
      if (signal.aborted) return;
      setDonutModel((modelUsage as DonutDatum[]) ?? []);
    })().catch(() => {
      /* silent — fetchModelUsage 안전 폴백([]). 도넛은 직전 값 유지. */
    });
    return () => ctrl.abort();
  }, [activeRange, projectFilter]);

  // SSE 캐시미스 → 세션 목록 재시드(기능 결함 #11) — sse-store.needsSessionsRefetch 구독·처리.
  //   SSE 가 캐시에 없는 세션을 참조하면 store 가 needsSessionsRefetch=true 로 신호한다(sse-store).
  //   이를 관찰해 fetchAllSessions → setSessions 로 닫는다(setSessions 가 신호를 false 로 리셋 → 루프 없음).
  //   현재 activeRange 스코프를 그대로 사용(전체 population effect 와 동일 파라미터)해 일관 시드.
  useEffect(() => {
    if (!needsSessionsRefetch) return;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    (async () => {
      const allSessions = await fetchAllSessions(rangeToParams(activeRange), 500, signal);
      if (signal.aborted) return;
      setSessions(allSessions as unknown as Parameters<typeof setSessions>[0]);
    })().catch(() => {
      /* silent — fetcher 안전 폴백. 신호는 다음 setSessions(다른 경로) 또는 재신호 시 닫힘. */
    });
    return () => ctrl.abort();
  }, [needsSessionsRefetch, activeRange, setSessions]);

  // ── 브라우즈 차트 라이브 갱신(레거시 dashboard refresh on new_request, React 포트 미이식분 복원) ──
  //   진행 중 새 요청이 SSE 로 도착하면(feed prepend) 대시보드 파생 차트 — 도넛(type/model) · timeline-meta
  //   통계 · cache panel — 를 디바운스 재fetch 한다. feed 기반 타임라인은 이미 라이브지만, 이 차트들은
  //   fetchDashboard/fetchModelUsage/fetchCacheStats 로 마운트·activeRange 변경 시에만 받아 진행 중엔 stale 됐다.
  //   sessions/seed 는 SSE·needsSessionsRefetch 가 유지하므로 재fetch 제외. detail 모드 차트는 turns 파생
  //   (use-session-detail 이 SSE 로 갱신)이라 default 모드에서만 동작. feed 스토어는 마운트 시 빈 배열이라
  //   feedHeadId 가드로 초기 중복 fetch 도 자연 회피(첫 SSE 요청부터 작동).
  const feedHeadId = feed.length > 0 ? String((feed[0] as { id?: unknown }).id ?? feed.length) : '';
  useEffect(() => {
    if (detailActive || !feedHeadId) return;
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
  }, [feedHeadId, detailActive, activeRange, projectFilter]);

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
        onSelectProject={handleSelectProject}
        onSelectSession={handleSelectSession}
        sessionsLoadFailed={sessionsLoadFailed}
      />

      <main className="right-panel" data-testid="browse-main">
        {/* 상태 한 줄(ux-clarity D1) — 수집·업데이트·설정 누락을 한 줄로. 칸을 누르면 설정의 그 구역(/settings#hooks)으로
            가므로 라우터 안에서만 그린다(라우터 없이 BrowseLayout 만 렌더하는 테스트 호환). */}
        {inRouter ? <StatusLine /> : null}
        {/* ── chartSection(원본 :395) — 차트 섹션 카드. CSS 는 #chartSection/.view-section 키. ──
            이슈1: detail 모드(세션 선택) 시 chart-mode-detail 클래스 부여(레거시 setChartMode).
            CSS(default-view.css :88~95,:254~258)가 이 클래스로 timeline/timeline-meta/chart-default-meta 를
            숨기고 #contextGrowthChart 를 노출 + 도넛은 아래 donutMode(cache)로 전환. */}
        <div
          className={`view-section card card--compact${chartCollapsed ? ' chart-collapsed' : ''}${detailActive ? ' chart-mode-detail' : ''}`}
          id="chartSection"
        >
          <div className="view-section-header">
            {/* default-meta(원본 chart-default-meta) — 30분 sliding 타임라인 고정 라벨. */}
            <div className="chart-default-meta">
              <span className="panel-label">{tx('ui:html.chart-section.label')}</span>
              <span className="panel-hint" id="chartSubtitle">{tx('ui:html.chart-section.subtitle')}</span>
              <ProjectFilterChip project={detailActive ? null : projectFilter} onClear={() => setSelectedProject(null)} />
            </div>
            {/* detail-meta(원본 chart-detail-meta) — 세션 선택 시 세션ID/프로젝트 노출.
                레거시 setChartMode 가 hidden 속성을 토글(default-view.css :87 .chart-detail-meta[hidden]).
                default 모드에선 hidden 으로 숨기고 detail 모드에서 노출(chart-default-meta 와 자리 교대). */}
            <div className="chart-detail-meta" hidden={!detailActive}>
              <span className="detail-session-id" id="detailSessionId" data-tip={selectedSession ?? ''}>
                {selectedSession ? `${selectedSession.slice(0, 8)}…` : ''}
              </span>
              <span className="detail-project" id="detailProject">{selectedProject ?? ''}</span>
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
                onClick={() => setChartCollapsed((v) => !v)}
              >
                <svg className="ds-chevron" data-dir={chartCollapsed ? 'up' : 'down'} aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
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
            {/* 사용량 한 줄(ux-clarity F3) — 일별 추이·토큰 많이 쓴 요청. 기본 화면에서만(세션 상세엔 그 세션 기준 정보가 따로 있다). */}
            {detailActive ? null : <UsageInsights range={usageInsightsRange} onSelectSession={handleSelectSession} />}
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
