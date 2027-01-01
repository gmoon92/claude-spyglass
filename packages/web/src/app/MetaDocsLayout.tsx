// app/MetaDocsLayout.tsx — metadocs 모드 레이아웃 조립 (P4-06 셸 / P4-07 결선 / meta-docs-view 콘텐츠)
//
// 원본: index.html 의 좌측 .left-panel(metadocs 축약: 프로젝트 + 요약 카드) + #metaDocsRoot(:779).
//   #metaDocsRoot(48140f9:index.html :779~):
//     .meta-tabs(#metaTabBar) — .meta-tabs-list(docs/tools 탭) + .meta-tabs-actions(date/lang 슬롯)
//     #metaDocsBody(.meta-docs-body, role=tabpanel) — docs 탭 본문:
//       #metaDocsFlowRegion(ego-graph) + #metaDocsFlowHandle(resize) + .meta-docs-catalog-area(filters+search+table)
//     #metaToolStatsBody(.meta-tool-stats-body, role=tabpanel) — tools 탭 본문(매트릭스)
//   meta-docs-view.js renderHtml(:647)/renderFilters(:836)/initMetaSubTabs(:82)/applyMetaSubTab(:309)
//     /autoLoadFirstRowFlow(:557) 의 DOM 조립을 React 선언 렌더로 1:1 재현 — meta-docs.css/flow-diagram.css 적용.
//
// 결선:
//   - 카탈로그 population: 마운트/프로젝트 변경 시 fetchMetaDocs(project) → rows. SSR effect 미발화 → 빈 결정적 렌더.
//   - 좌측 패널(left-panel): browse 와 동형 Sidebar 를 isMetaMode=true 로. projects 는 use-projects(세션 화면과 같은 GET /api/projects),
//     metaCounts 는 카탈로그 rows 에서 동기 계산(원본 pushLeftCounts:580 동치 — source_root basename 그룹핑).
//   - 서브탭(docs/tools): app-store.metaSubTab SSoT. 탭 클릭 → setMetaSubTab. tools 본문은 hidden 토글(원본 applyMetaSubTab).
//   - 카탈로그 컨트롤(type/display/includeDeleted/sort/search/activeRow)은 레이아웃 로컬 상태(원본 모듈 state 동치).
//     정렬 클릭 → nextSort 전이. 검색 → searchText. 행 클릭 → activeRow(flow 재중심).
//   - flow ego-graph: 정렬 결과 첫 "초점" 행 자동 중심(원본 autoLoadFirstRowFlow:557 우선순위 — id!=null && inv>0 → id!=null).
//     행 클릭/재중심(onRecenter)으로 activeRow 갱신(loadFlow re-fetch 동치).
//
// tools 탭 결선(vanilla→React 배선 완료):
//   - 도구 통계 매트릭스: useToolStats(meta-docs, 지난 값은 view-store) → MetaDocsToolStats 주입.
//     탭 진입('tools')/프로젝트 변경 시 AbortController fetch(원본 loadProjectToolStats onActivate:311 동치).
//     정렬은 컨트롤드(toolSort + nextToolSort — tool-stats-sort SSoT).
//   - 좌측 요약 카드: MetaDocsSummaryCards(사용/미사용/orphan + behavior mini-bar). 카탈로그 rows 에서 파생
//     (computeRowCounts SSoT). 카드 클릭 → display 필터 전환(setDisplay).
//
// 비책임(후속 결선):
//   - date-filter/lang-switcher DOM 이동(원본 meta-tabs-actions 슬롯)은 별도 chrome(빈 슬롯 유지).
//   - tool-stats range 필터(원본 from/to)는 카탈로그 fetch 와 동형으로 전체 기간 — app-level range resolver 결선은 후속.
//
// 레이어(architecture.md §1.3): app → features(meta-docs/browse/dashboard) + stores 정방향.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useScreen, useScreenEffect, useWhenHidden } from '../lib/screen-visible';
import type { ReactElement, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MetaDocsCatalog,
  MetaDocsFilterBar,
  MetaDocsSearch,
  MetaDocsToolStats,
  MetaDocsBlockedCard,
  useBlockedRuns,
  MetaDocsSummaryCards,
  MetaDocsBehaviorBars,
  useToolStats,
  fetchSubagentModels,
  summarizeAgentModels,
  summarizeAgentTokens,
  nextSort,
  DEFAULT_SORT,
  computeRowCounts,
  countMetaDocsByProject,
  filterMetaDocsByProject,
  withoutCopyOnly,
  type MetaDocRow,
  type MetaDocSortKey,
  type SortDir,
  type DisplayFilter,
  type TypeFilter,
  type MetaFilterGroup,
  type FlowActiveRow,
} from '../features/meta-docs';
import { useColResize } from '../components/use-col-resize';
import { useMetaDocsPanelResize } from '../features/browse/use-panel-resize';
import {
  nextSort as nextToolSort,
  DEFAULT_SORT as DEFAULT_TOOL_SORT,
  type ToolStatsSortKey,
  type SortDir as ToolSortDir,
} from '../features/dashboard/tool-stats-sort';
import { MetaProjectList, type MetaCounts } from '../features/browse/Sidebar';
import { useAppStore, useFittedRange } from '../stores/app-store';
import type { PresetValue } from '../stores/app-store';
import { useSSEStore } from '../stores/sse-store';
import { useProjects } from './browse/use-projects';
import { readView, useKept, viewKey } from '../stores/view-store';
import { rangeKey, rangeToParams } from './compute-range';
import { fetchMetaDocs } from '../api/fetchers';
import { useLivePace } from '../lib/live-pace';
import { latestRead } from '../lib/latest-read';
import { readRereadingStale, type AnswerNote } from '../lib/reread-stale';
import { DateRangeDropdown } from '../components/DateRangeDropdown';
import { useFloatingMenuPosition } from '../components/use-floating-menu-position';
import { LangSwitcher } from '../components/LangSwitcher';
import { useLocation, useNavigate } from 'react-router-dom';
import { docRowsById, useDocsHealth, type DocHealthRow } from '../lib/docs-health-api';
import { useOldDocName } from '../lib/docs-health-cases-api';
import { DocsHealthOverview, type OpenDocTarget } from '../features/docs-health/DocsHealthOverview';
import { DocsHealthCleanup } from '../features/docs-health/DocsHealthCleanup';
import { DocsHealthDetail } from '../features/docs-health/DocsHealthDetail';
import { docDetailPath, docIdFromPath } from '../features/docs-health/doc-detail-model';
import { DocsHealthFlowSection, flowRowOfDoc } from '../features/docs-health/flow/DocsHealthFlowSection';
import { ROUTE_PATHS } from './app-mode-route';

/** GLOBAL_PROJECT_KEY(left-panel.js:17 / fetchers GLOBAL_PROJECT_KEY) — userSettings 글로벌 집계 키. */
const GLOBAL_PROJECT_KEY = '__global__';

/**
 * 정렬 결과 첫 "초점" 행 → flow activeRow 변환 — 원본 autoLoadFirstRowFlow(meta-docs-view.js:557) 우선순위.
 *   1) id!=null && invocations>0  2) id!=null. 둘 다 없으면 null(빈 flow).
 */
/** MetaDocRow.id(number|string|null) → FlowActiveRow.id(number|null) 정규화. 비수치/null → null. */
function toFlowId(id: number | string | null | undefined): number | null {
  if (typeof id === 'number') return Number.isFinite(id) ? id : null;
  if (typeof id === 'string') {
    const n = Number(id);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** 문서 번호의 행 — 이름당 하나라 같은 이름의 다른 위치(sources[].id)로 열어도 찾는다. 지워진 번호는 문서 건강이 아는 이름(doc)으로 찾는다. */
function rowOfDocId(rows: MetaDocRow[], docId: number, doc: DocHealthRow | undefined): MetaDocRow | undefined {
  return rows.find((r) => toFlowId(r.id) === docId || (r.sources ?? []).some((l) => toFlowId(l.id) === docId))
    ?? (doc && rows.find((r) => r.id != null && r.type === doc.kind && r.name === doc.name));
}

function pickFlowRow(rows: MetaDocRow[]): FlowActiveRow | null {
  let pick = rows.find((r) => r.id != null && (r.invocations ?? 0) > 0);
  if (!pick) pick = rows.find((r) => r.id != null);
  if (!pick || !pick.name || !pick.type) return null;
  return { type: pick.type, name: pick.name, id: toFlowId(pick.id) };
}

/**
 * 동기화 아이콘 — 원본 svgRefresh({size:12})(design-system/icons/refresh.ts) 1:1 JSX 이식.
 *   stroke-only currentColor, viewBox 0 0 16 16. is-loading 클래스에서 meta-docs-spin 회전(CSS).
 *   MetaDocsFilterBar.TrashIcon 선례와 동일하게 dangerouslySetInnerHTML 대신 선언 JSX.
 */
function RefreshIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      width={12}
      height={12}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2.5 8a5.5 5.5 0 0 1 9.4-3.9" />
      <path d="M13.5 8a5.5 5.5 0 0 1-9.4 3.9" />
      <path d="M9.5 4.5h2.5V2" />
      <path d="M6.5 11.5H4V14" />
    </svg>
  );
}

/**
 * 카탈로그 테이블 컬럼 리사이즈 결선기 — useColResize(`[]` deps, 마운트 1회 부착)를
 *   테이블이 실제 존재할 때만 마운트시키기 위한 얇은 래퍼. 호출처가 present(테이블 존재) 토글에
 *   따라 key 를 바꿔 remount → 테이블 등장/구조 변화 시 핸들을 재부착(레거시 매-렌더 initColResize 동치).
 *   storageKey='metadocs' 로 피드('feed')·syslib('syslib') 와 영속 분리.
 */
function MetaCatalogColResize({ tableRef }: { tableRef: RefObject<HTMLTableElement> }): null {
  useColResize(tableRef, { storageKey: 'metadocs' });
  return null;
}

/** [도구] 탭 주소(App 라우트 '/docs/*' 안 — 문서 상세 /docs/:id 는 숫자라 겹치지 않는다, docIdFromPath). */
const TOOLS_PATH = `${ROUTE_PATHS.metadocs}/tools`;

/** 카탈로그를 새 기록에 맞춰 다시 읽는 가장 짧은 간격. */
const CATALOG_MIN_GAP_MS = 10_000;

const NO_DOCS: MetaDocRow[] = [];

export function MetaDocsLayout(): ReactElement {
  // i18n — react-i18next 단일 경로. 자식 컴포넌트는 각자 useTranslation 으로 직접 구독한다(무전역).
  //   본 셸은 자기 JSX(프로젝트 테이블 헤더·탭 라벨·검색 placeholder 등)에서만 t 를 직접 쓴다. reload 불요.
  const { t: tBase, i18n } = useTranslation();
  // tx — react-i18next t 를 (key,vars)=>string 으로 래핑(비-JSX 호출처 시그니처 통일).
  const tx = useCallback(
    (key: string, vars?: Record<string, unknown>): string => tBase(key, vars) as unknown as string,
    [tBase],
  );
  // 라우팅/스코프 SSoT — app-store.
  // 탭은 그리는 중에 주소에서 정한다 — store 를 effect 로 맞춘 뒤 읽으면 /docs/tools 로 열 때 [문서] 가 한 번 보였다 바뀐다.
  const { pathname } = useLocation();
  const onToolsPath = pathname === TOOLS_PATH;
  const metaSubTab = onToolsPath ? 'tools' : 'docs';
  const setMetaSubTab = useAppStore((s) => s.setMetaSubTab);
  const selectedProject = useAppStore((s) => s.selectedProject);
  const setSelectedProject = useAppStore((s) => s.setSelectedProject);
  // 날짜 필터 SSoT — browse 차트 헤더와 동일 app-store.activeRange(persist cs.dateRange) 공유.
  //   과거 vanilla(e6ada2a)는 글로벌 #dateFilter 를 메타 모드에서도 노출(meta-tabs-actions 슬롯)했으나
  //   React 이식에서 슬롯이 빈 채로 남아 누락 — 카탈로그/도구 통계가 같은 기간 분모를 쓰도록 복원한다.
  const activeRange = useFittedRange();
  const setActiveRange = useAppStore((s) => s.setActiveRange);

  // SSE 라이브 피드(head=최신) — 새 도구 호출 도착 신호. 카탈로그/랭킹 라이브 재집계 트리거로만 사용.
  const feed = useSSEStore((s) => s.feed);
  // SSE 재연결 신호 — 끊긴 동안의 호출은 feed 로 오지 않으므로 이것으로도 다시 집계한다.
  const resyncs = useSSEStore((s) => s.resyncs);

  // flow 날짜 범위 — 카탈로그와 동일 activeRange→{from,to}. MetaDocsFlow 에 주입해 unified-flow
  //   fetch 의 fromTs/toTs 로 전파(폐기된 window.__getDateRange 전역 대체). activeRange 변경 시만 재계산.
  const flowRange = useMemo(() => rangeToParams(activeRange), [activeRange]);

  // 문서 건강(5.0) — 카탈로그와 같은 프로젝트·기간으로 읽는다.
  const docsHealth = useDocsHealth({ from: flowRange.from, to: flowRange.to, project: selectedProject }, rangeKey(activeRange));
  const copyOnly = docsHealth.data?.overview?.copy_only_docs;

  const [includeDeleted, setIncludeDeleted] = useState(false);
  // 카탈로그 데이터 + 좌측 프로젝트 시드.
  const catalogView = (project: string | null): string => viewKey('catalog', rangeKey(activeRange), project === GLOBAL_PROJECT_KEY ? null : project, includeDeleted);
  const rowsView = catalogView(selectedProject);
  const allView = catalogView(null);
  const [keptRows, putRows] = useKept<MetaDocRow[]>(rowsView);
  // 작업 복사본에만 있는 문서는 여기서 뺀다 — 줄과 모든 수(왼쪽·요약·거르기)가 이 목록에서 나와 서로 맞는다.
  const rows = useMemo(() => withoutCopyOnly(keptRows ?? NO_DOCS, copyOnly), [keptRows, copyOnly]);
  // 왼쪽 프로젝트 표 수의 근거 — 프로젝트 없이 받은 전체 카탈로그. rows 는 고른 프로젝트로 좁혀 받으므로 그걸로 세면
  //   프로젝트를 골랐다 '전체'로 돌아와도 그 프로젝트 값이 남았다(5.0.1 디자이너 3 대조 #7). allKey = 받은 조건(기간·삭제 포함·동기화).
  const [keptAll, putAll] = useKept<MetaDocRow[]>(allView);
  const allRows = useMemo(() => (keptAll ? withoutCopyOnly(keptAll, copyOnly) : null), [keptAll, copyOnly]);
  const allKeyRef = useRef<string | null>(null);
  // 카탈로그 첫 응답 대기 — true 면 빈 상태 대신 스켈레톤(프로젝트 전환/초기 로딩 오해 방지). 받은 적이 있는 조건이면 다시 읽는 동안에도 false.
  // 조건(열쇠)으로 그리는 중에 정한다 — effect 에서 켜면 그 전 한 프레임 동안 빈 표와 0 이 보인다(검증 DH-5).
  const [catalogReadFor, setCatalogReadFor] = useState<string | null>(null);
  const catalogLoading = keptRows === undefined && catalogReadFor !== rowsView;
  // 에이전트 행 실제 모델 칩(F4)·하위 작업 실사용 토큰(M-6) — /api/stats/subagents 한 응답에서 파생. 지난 값부터 보여 칸이 늦게 차지 않는다.
  //   받은 적이 없으면 null(칩 없음).
  const agentsView = viewKey('subagents', rangeKey(activeRange), selectedProject);
  const [keptAgents, putAgents] = useKept<Awaited<ReturnType<typeof fetchSubagentModels>>>(agentsView);
  const agentModels = useMemo(() => (keptAgents ? summarizeAgentModels(keptAgents) : null), [keptAgents]);
  const agentTokens = useMemo(() => (keptAgents ? summarizeAgentTokens(keptAgents) : null), [keptAgents]);

  // 카탈로그 컨트롤 — 원본 모듈 state(meta-docs-view.js:46) 동치(레이아웃 로컬).
  const [type, setType] = useState<TypeFilter>('all');
  const [display, setDisplay] = useState<DisplayFilter>('all');
  const [sort, setSort] = useState<{ key: MetaDocSortKey; dir: SortDir }>(DEFAULT_SORT);
  // 검색 — 입력(searchInput, SearchBox 즉시 반영)과 카탈로그 적용(searchTerm, 디바운스)을 분리한다.
  //   매 키 입력이 곧장 searchTerm 으로 가면 MetaDocsLayout 전체(+카탈로그 hidden 재계산, flow 등)가
  //   글자마다 재렌더된다. 입력 반응성은 searchInput 으로 즉시 유지하되, 무거운 하위 갱신은 디바운스한다.
  const [searchInput, setSearchInput] = useState('');
  const searchFocusSignal = useAppStore((s) => s.searchFocusSignal);
  const [searchTerm, setSearchTerm] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setSearchTerm(searchInput), 180);
    return () => clearTimeout(id);
  }, [searchInput]);
  // flow 활성 행 — null 이면 첫 행 자동 중심(pickFlowRow). 행 클릭/재중심 시 명시 지정.
  const [activeRow, setActiveRow] = useState<FlowActiveRow | null>(null);

  // 동기화(재스캔) 트리거 — 원본 thead-sync-btn[data-meta-left-refresh] runRefresh(meta-docs-view.js:1001).
  //   레거시는 POST /api/meta-docs/refresh(재스캔) 후 loadMetaDocsLibrary(카탈로그 재조회). fetchers.ts 는
  //   본 작업 범위 밖(수정 금지)이라 refresh 엔드포인트 호출은 두지 않고, 카탈로그 재fetch 만 동치로 결선한다
  //   (refreshKey 증가 → 카탈로그 useEffect 재실행 = "알려진 cwd 재조회" 동등 — CLAUDE 지침).
  //   syncing 은 in-flight 동안 버튼 disabled + .is-loading(스피너) 표시(레거시 runRefresh 의 disabled/is-loading 동치).
  const [refreshKey, setRefreshKey] = useState(0);
  const [syncing, setSyncing] = useState(false);
  // 왼쪽 프로젝트 목록 — 기간과 무관하게 전체(null)로 받는다. 예전엔 목록만 쓰려고 홈 숫자 묶음(/api/dashboard, 전체 기간)을 불렀다.
  const { projects, projectsLoading } = useProjects(null, resyncs + refreshKey);

  // tools 탭 도구 통계 — 다시 들어오면 지난 값부터(use-tool-stats). 정렬은 컨트롤드(원본 tool-stats.js 전역 폐기).
  const tools = useToolStats(metaSubTab === 'tools', selectedProject, activeRange);
  const [toolSort, setToolSort] = useState<{ key: ToolStatsSortKey; dir: ToolSortDir }>(DEFAULT_TOOL_SORT);
  // 도구 탭 맨 위 '막힌 곳' 카드(5.2 C8) — 도구 탭이고 프로젝트를 골랐을 때만 읽는다. 상태 넷은 카드가 가른다.
  const blocked = useBlockedRuns(metaSubTab === 'tools' ? selectedProject : null);


  // date-filter 드롭다운 열림(트리거 토글 + 바깥클릭 닫기) — BrowseLayout 과 동일 패턴.
  const [dateOpen, setDateOpen] = useState(false);
  // 메뉴(fixed) 위치 계산 — 트리거 기준 우측 정렬. #metaDocsRoot overflow:hidden 클리핑 회피용 fixed.
  const dateTriggerRef = useRef<HTMLButtonElement>(null);
  const dateMenuRef = useRef<HTMLDivElement>(null);
  const dateMenuStyle = useFloatingMenuPosition(dateOpen, dateTriggerRef, dateMenuRef);
  useWhenHidden(() => setDateOpen(false));
  useScreenEffect(() => {
    if (!dateOpen) return undefined;
    const onDocDown = (e: MouseEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && !t.closest('#dateFilter')) setDateOpen(false);
    };
    const doc = (globalThis as { document?: Document }).document;
    doc?.addEventListener('mousedown', onDocDown);
    return () => doc?.removeEventListener('mousedown', onDocDown);
  }, [dateOpen]);

  // 리사이저 결선(레거시 미결선 갭 — react-resize.md §2.2) — browse 와 동일 메커니즘 재사용.
  //   vTopHandleRef → #panelVerticalHandle(프로젝트 ↔ 요약카드), flowHandleRef → #metaDocsFlowHandle
  //   (flow ↔ 카탈로그), catalogAreaRef → .meta-docs-catalog-area. vProjectsRef → #browserProjectsSection.
  const { panelRef, widthHandleRef, vTopHandleRef, vProjectsRef, flowHandleRef, catalogAreaRef } =
    useMetaDocsPanelResize();
  // 카탈로그 테이블 컬럼 리사이즈(원본 col-resize.js, storageKey='metadocs') — 테이블 ref 는 레이아웃 소유.
  const catalogTableRef = useRef<HTMLTableElement>(null);

  // 프로젝트(source_root) 필터 — 좌측에서 특정 프로젝트 선택 시 그 경로 문서로 좁힌다.
  //   서버 project 파라미터는 usage 집계만 좁히고 행 목록은 전체 source_root 를 반환하므로
  //   (다른 프로젝트의 동명 문서 혼입), 행 자체를 source_root basename 기준으로 추가로 좁힌다.
  //   전체/전역키 선택 시 통과(filterMetaDocsByProject SSoT).
  const projectFiltered = useMemo(
    () => filterMetaDocsByProject(rows, selectedProject, GLOBAL_PROJECT_KEY),
    [rows, selectedProject],
  );

  // 타입 필터 적용 — 원본 state.type(meta-docs-view.js:858) 동치. all 이면 통과.
  const typeFiltered = useMemo(
    () => (type === 'all' ? projectFiltered : projectFiltered.filter((r) => String(r.type ?? '') === type)),
    [projectFiltered, type],
  );

  // 좌측 카운트 — 전체 카탈로그(프로젝트/type 필터 전) 기준. 이름당 1행이라도 정의가 있는 경로마다 센다
  //   (countMetaDocsByProject — 우측 필터와 같은 위치 판정, project-filter SSoT).
  //   전체를 아직 못 받았으면 null — 왼쪽 수를 비워 둔다(프로젝트 목록이 먼저 와서 모두 0 으로 보였다).
  const metaCounts: MetaCounts | null = useMemo(() => (allRows ? countMetaDocsByProject(allRows) : null), [allRows]);

  // orphan(미등록 호출) 필터를 누를 수 있나 — 전체 카탈로그 기준 orphan 0건이면 흐리게 둔다.
  //   단 현재 orphan 필터가 활성이면 0건이어도 눌린 모양을 그대로 둔다.
  //   카운트 SSoT 는 computeRowCounts(요약 카드와 동일 출처).
  const hasOrphan = useMemo(
    () => computeRowCounts(rows).orphan > 0 || display === 'orphan',
    [rows, display],
  );

  // flow 활성 행이자 카탈로그의 고른 줄. 상세가 열려 있으면 주소의 문서다 — 주소로 바로 열거나 뒤로 가도 맞는다.
  //   목록에 아직 없거나 거르기에 걸렸으면 고른 줄이 없다. 그래프에서 가운데를 바꾸면 그 상세에 있는 동안은 바꾼 문서가 우선이고,
  //   기간·프로젝트를 바꿔 그것이 풀리면 다시 주소의 문서다.
  //   상세가 없으면 명시 지정 우선, 없으면 정렬 대상 첫 초점 행 자동 선택.
  const detailDocId = docIdFromPath(pathname);
  const healthDocs = docsHealth.data?.overview?.docs;
  const listedDoc = useMemo(() => (detailDocId === null || !healthDocs ? undefined : docRowsById(healthDocs).get(detailDocId)), [detailDocId, healthDocs]);
  const oldDocId = healthDocs && !listedDoc ? detailDocId : null;
  const oldName = useOldDocName(oldDocId);
  const detailDoc = listedDoc ?? (oldName ? healthDocs?.find((d) => d.kind === oldName.kind && d.name === oldName.name) : undefined);
  const [recenteredAt, setRecenteredAt] = useState<number | null>(null);
  useEffect(() => setRecenteredAt((at) => (at === detailDocId ? at : null)), [detailDocId]);
  const flowRow = useMemo((): FlowActiveRow | null => {
    if (detailDocId === null) return activeRow ?? pickFlowRow(typeFiltered);
    if (activeRow && recenteredAt === detailDocId) return activeRow;
    const row = rowOfDocId(typeFiltered, detailDocId, detailDoc);
    return row?.name && row.type ? { type: row.type, name: row.name, id: toFlowId(row.id) } : null;
  }, [activeRow, typeFiltered, detailDocId, detailDoc, recenteredAt]);

  // 상세는 주소 /docs/:docId 가 출처(ADR-001): 새로고침해도 같은 상세, 닫기·Esc 는 /docs. 문서 행을 누르면 그래프 중심도 그 문서로 옮긴다.
  const navigate = useNavigate();
  // [문서]/[도구] 탭의 출처는 주소 — /docs/tools 면 [도구], 그 밖(/docs·/docs/:id 상세)은 [문서](5.1 C9).
  //   예전엔 탭이 store 에만 있어 /docs/tools 로 열어도 [문서] 였고, [도구] 를 눌러도 주소가 /docs 그대로였다.
  useEffect(() => {
    const want = onToolsPath ? 'tools' : 'docs';
    if (useAppStore.getState().metaSubTab !== want) setMetaSubTab(want);
  }, [onToolsPath, setMetaSubTab]);
  // 상세를 옆에 붙일지(본문 폭 DOCK_MIN_BODY_PX 이상) 서랍으로 띄울지 — 본문 폭을 재서 dh-drawer 를 붙인다(meta-docs.css 설명).
  const docsBodyRef = useRef<HTMLDivElement>(null);
  const drawer = useNarrowerThan(docsBodyRef, DOCK_MIN_BODY_PX);
  // 상세 패널 '문서 정보' 의 토큰 — 문서 표에서 토큰 칸을 빼며 옮겼다(5.0.1 대조 #2).
  const detailTokens = useMemo(() => {
    if (detailDocId === null) return null;
    const row = rowOfDocId(rows, detailDocId, detailDoc);
    if (!row) return null;
    return { total: row.total_tokens ?? 0, agentRun: row.type === 'agent' ? agentTokens?.get(String(row.name ?? '')) ?? null : null };
  }, [detailDocId, detailDoc, rows, agentTokens]);
  const openHealthDoc = useCallback(
    (doc: OpenDocTarget) => {
      setActiveRow(flowRowOfDoc(doc));
      if (doc.id !== null) navigate(docDetailPath(doc.id));
    },
    [navigate],
  );
  // 상세를 열면 초점을 패널로(좁은 폭 서랍에서 키보드가 뒤 화면에 남지 않게), 닫으면 연 자리로 돌려준다(시안 대조 #1).
  const detailDockRef = useRef<HTMLElement | null>(null);
  const detailOpenerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (detailDocId === null) return;
    const dock = detailDockRef.current;
    if (!dock || dock.contains(document.activeElement)) return;
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      detailOpenerRef.current = document.activeElement;
    }
    const heading = dock.querySelector<HTMLElement>('h2[tabindex]');
    (heading ?? dock).focus({ preventScroll: true });
  }, [detailDocId]);
  const closeHealthDoc = useCallback(() => {
    navigate(ROUTE_PATHS.metadocs);
    const opener = detailOpenerRef.current;
    detailOpenerRef.current = null;
    if (opener?.isConnected) requestAnimationFrame(() => opener.focus({ preventScroll: true }));
  }, [navigate]);
  const openHealthDocById = useCallback((id: number) => navigate(docDetailPath(id)), [navigate]);

  const feedHeadId = feed.length > 0 ? String((feed[0] as { id?: unknown }).id ?? feed.length) : '';
  const live = useLivePace(feedHeadId, '', CATALOG_MIN_GAP_MS);
  const beginRead = live.begin;

  // 다시 읽을 신호 — 새 기록, 재연결, 화면이 다시 보임.
  const liveKey = `${live.tick}|${resyncs}|${useScreen().visit}`;
  const liveSeen = useRef('');
  // 카탈로그 population — 프로젝트 변경/동기화 클릭(refreshKey) 시 재조회(전체 기간).
  //   SSR 미발화 → 빈 rows 결정적 렌더. refreshKey 증가도 본 effect 를 재실행해 카탈로그를 재조회한다
  //   (원본 runRefresh→loadMetaDocsLibrary 동치 — 재스캔 결과를 카탈로그/좌측 카운트에 반영).
  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    liveSeen.current = liveKey; // 이 읽기가 맡는다
    setActiveRow(null); // 조건이 바뀌면 자동 첫 행 중심으로. 답이 온 뒤에 지우면 그사이 고른 문서가 풀려 그래프가 다시 그려진다.
    (async () => {
      const range = rangeToParams(activeRange);
      const allKey = JSON.stringify([refreshKey, activeRange, includeDeleted]);
      // 프로젝트를 골랐고 같은 조건의 전체 카탈로그가 없을 때만 전체를 한 번 더 받는다(왼쪽 수). 표는 그것을 기다리지 않는다.
      const whole = selectedProject == null || selectedProject === GLOBAL_PROJECT_KEY;
      const keepAll = (list: unknown): void => {
        if (signal.aborted) return;
        const all = list as MetaDocRow[];
        if (all.length > 0 || !readView(allView)) putAll(all); // 실패도 빈 배열로 온다 — 보던 것을 지우지 않는다
        allKeyRef.current = allKey;
      };
      const all = !whole && allKeyRef.current !== allKey ? fetchMetaDocs({ project: null, range, includeDeleted, signal }).then(keepAll) : null;
      const answered = beginRead(signal);
      const list = await fetchMetaDocs({ project: selectedProject, range, includeDeleted, signal });
      answered();
      if (signal.aborted) return;
      if (whole) keepAll(list);
      else if (list.length > 0 || !readView(rowsView)) putRows(list as unknown as MetaDocRow[]);
      setCatalogReadFor(rowsView);
      await all;
    })()
      .catch(() => {
        /* silent — fetcher 가 이미 안전 폴백([]/null). 빈 카탈로그 유지(원본 silent catch 동치). */
      })
      .finally(() => {
        if (!signal.aborted) {
          setSyncing(false); // in-flight 완료 → 버튼 복원(레거시 finally 동치).
          setCatalogReadFor(rowsView);
        }
      });
    return () => ctrl.abort();
  }, [beginRead, selectedProject, refreshKey, activeRange, includeDeleted, rowsView, allView, putRows, putAll]);

  // 에이전트 실제 모델(F4) — 카탈로그와 같은 프로젝트·기간·동기화 시점으로 조회. 칩은 보조 정보라 실패는 조용히 숨긴다.
  //   답이 오기 전에 떠나도 그 답은 받아 둔다(lib/latest-read). 다시 읽기는 보일 때만 한다.
  useScreenEffect(() => {
    const ctrl = new AbortController();
    const range = rangeToParams(activeRange);
    void readRereadingStale(
      async (onNote) => {
        const read = await latestRead('subagents', `${agentsView}#${refreshKey}`, async (signal) => {
          let note: AnswerNote | undefined;
          const list = await fetchSubagentModels({ project: selectedProject, from: range.from, to: range.to, signal, onNote: (n) => { note = n; } });
          if (list.length > 0) putAgents(list);
          return { list, note };
        });
        if (read?.note) onNote(read.note);
        return read?.list ?? [];
      },
      (list) => {
        if (list.length > 0 || !readView(agentsView)) putAgents(list); // 실패도 빈 배열로 온다 — 보던 것을 지우지 않는다
      },
      ctrl.signal,
    );
    return () => ctrl.abort();
  }, [selectedProject, refreshKey, activeRange, agentsView, putAgents]);

  // ── 카탈로그/랭킹 SSE 라이브 갱신(BrowseLayout 차트 라이브 갱신:417 선례 차용) ──
  //   진행 중 새 도구 호출이 SSE(new_request)로 도착하면(feed prepend) 카탈로그 rows 를 간격을 두고 재조회한다.
  //   rows 는 좌측 behavior 랭킹 mini-bar(MetaDocsBehaviorBars) + 요약 카드 + 카탈로그 테이블의 공통 입력이라
  //   재조회 한 번으로 invocations 집계가 모두 라이브 반영된다. 집계 SSoT 는 서버(listMetaDocsWithUsage, project
  //   스코프)이므로 클라이언트는 재계산하지 않고 재조회만 한다(파생 중복 방지).
  //   activeRow 는 리셋하지 않는다(프로젝트/동기화 effect 와 달리 사용자의 flow 선택을 보존). 간격은
  //   lib/live-pace 가 정한다.
  // 도구 호출은 듬성하게도 이어지므로 가장 짧은 간격을 10초로 둔다(가려진 창에서는 쉰다).
  useEffect(() => {
    if (liveSeen.current === liveKey) return undefined; // 조건이 바뀐 것은 위 effect 가 읽는다
    liveSeen.current = liveKey;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const answered = beginRead(signal);
    void fetchMetaDocs({ project: selectedProject, range: rangeToParams(activeRange), includeDeleted, signal }).then((list) => {
      answered();
      if (signal.aborted || list.length === 0) return; // 실패(빈 배열)면 보던 표를 둔다
      putRows(list as unknown as MetaDocRow[]); // 전체를 보고 있으면 왼쪽 수도 같은 열쇠라 함께 바뀐다
    });
    return () => ctrl.abort();
  }, [liveKey, beginRead, selectedProject, activeRange, includeDeleted, putRows]);

  // 핸들러 — useCallback 으로 안정화해 memo 된 자식(MetaDocsCatalog/MetaDocsToolStats/MetaDocsFilterBar)의
  //   shallow 비교를 보존한다(검색 키 입력 등 셸 재렌더가 자식 재렌더로 번지지 않게 함, C3).
  //   setState 함수·모듈 함수(nextSort/nextToolSort/toFlowId)는 안정 ref 라 deps 에서 제외 가능.
  // 정렬 헤더 클릭 → nextSort 전이(meta-docs-sort SSoT).
  const onSort = useCallback((key: MetaDocSortKey): void => setSort((prev) => nextSort(prev, key)), []);

  // tools 매트릭스 정렬 헤더 클릭 → nextSort 전이(tool-stats-sort SSoT).
  const onToolSort = useCallback(
    (key: ToolStatsSortKey): void => setToolSort((prev) => nextToolSort(prev, key)),
    [],
  );

  // 요약 배지 클릭 → 그 배지의 표시 필터 + 타입 '전체'. 배지는 타입과 무관하게 projectFiltered 전체를 세므로,
  //   타입 필터가 걸려 있으면 배지 숫자와 표 행 수가 달라진다 — 배지 숫자 = 누른 뒤 행 수가 되게 타입을 푼다.
  const onSelectBadge = useCallback((value: DisplayFilter): void => {
    setType('all');
    setDisplay(value);
  }, []);

  // 필터 버튼 클릭 → 그룹별 상태 갱신(원본 onMetaContainerClick 분기 동치).
  const onFilterChange = useCallback((group: MetaFilterGroup, value: string): void => {
    if (group === 'type') setType(value as TypeFilter);
    else setDisplay(value as DisplayFilter);
  }, []);

  // 행 클릭 → 그 문서 상세(/docs/:docId)를 열고 flow 중심도 옮긴다(검증 DH-1, 시안 문서 표 행 → 상세 서랍).
  //   카탈로그 id 와 문서 건강 id 는 같은 meta_docs id 다. orphan(id null)은 catalog 가 무시한다.
  const onRowClick = useCallback((row: MetaDocRow): void => {
    if (row.id == null || !row.name || !row.type) return;
    openHealthDoc({ id: toFlowId(row.id), kind: row.type, name: row.name });
  }, [openHealthDoc]);

  // 동기화 버튼 클릭 → 카탈로그 재조회 트리거(원본 runRefresh 재스캔+재조회 동치).
  //   in-flight(syncing) 중 중복 클릭은 무시(레거시 buttonEl.disabled 가드 동치).
  const onSync = useCallback((): void => {
    if (syncing) return;
    setSyncing(true);
    setRefreshKey((k) => k + 1);
  }, [syncing]);

  const showTools = metaSubTab === 'tools';

  return (
    // Fragment — .main-layout grid 직계 자식으로 left-panel·metaDocsRoot 전개(원본 grid-column 3/4).
    <>
      {/* 좌측 패널(left-panel) — metadocs 모드 grid 골격을 레거시 index.html(:167~) 과 1:1 정합.
          left-panel.css 의 .left-panel 은 6-row CSS grid 이고, meta-docs.css(:688) 가 metadocs 모드에서
          grid-template-rows 를 `var(--projects-panel-height,220px) auto auto auto 1fr auto` 로 재정의한다.
          이 grid 는 위치형(positional) 자식 6벌(프로젝트섹션 → 핸들 → 요약카드 → 툴스탯 → filler → footer)을
          전제하므로, 자식이 2개뿐이면(이전 회귀) 테이블이 220px 트랙에 잘리고 요약카드가 auto 트랙에서 stretch 된다.
          따라서 레거시와 동일하게 #browserProjectsSection(panel-section flex-section > panel-body) +
          #panelVerticalHandle + #metaDocsSummaryCards 순서로 조립한다. */}
      <aside className="left-panel" data-testid="meta-docs-sidebar" ref={panelRef}>
        {/* 수평 너비 드래그 핸들(absolute) — useMetaDocsPanelResize 가 mousedown/dblclick 결선.
            browse 사이드바와 동일한 .panel-resize-handle(좌측 패널 너비 resize) — metadocs 모드에서
            누락됐던 회귀를 복원. layout.css 가 --left-panel-width 를 모드 무관 적용한다. */}
        <div
          className="panel-resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label={tx('ui:html.left-panel.resize-title')}
          ref={widthHandleRef}
        />

        {/* ── 프로젝트 섹션(원본 #browserProjectsSection) — panel-body 가 flex:1 + overflow-y:auto 로
            220px 고정 트랙 안에서 자체 스크롤(레거시 동치). 테이블을 직접 grid 자식으로 두면 self-scroll 이
            사라지고 row1 에 박혀 잘리던 회귀를 본 래퍼가 해소. ── */}
        <div className="panel-section flex-section" id="browserProjectsSection" ref={vProjectsRef}>
          <div className="panel-body">
            <table className="browser-projects-table">
              {/* colgroup — 3컬럼(이름 가변 | 항목 | 동기화). 너비는 left-panel.css(.proj-col-*)(D7). */}
              <colgroup>
                <col />
                <col className="proj-col-count" />
                <col className="proj-col-sync" />
              </colgroup>
              {/* metadocs thead(원본 tr.thead-metadocs, index.html:192) — [프로젝트 | 항목 | 동기화].
                  browse thead 는 metadocs 전용 레이아웃이라 미렌더(원본은 body[data-app-mode] CSS 로 단일 행만
                  노출했지만 본 컴포넌트는 metadocs 모드 전용이므로 metadocs thead 만 직접 렌더). 마지막 th 가
                  동기화 셀(.thead-sync-cell) — 재스캔/재조회 버튼(원본 data-meta-left-refresh runRefresh). */}
              <thead>
                <tr className="thead-metadocs">
                  <th data-tip={tx('ui:html.left-panel.th-project-tip')}>{tx('ui:html.left-panel.th-project') || 'Project'}</th>
                  {/* 항목 = 이 프로젝트 경로에 정의된 문서 수(countMetaDocsByProject). 오른쪽 '전체' 는 이 프로젝트에서 호출한
                      전역 문서·미등록 호출까지 더해(filterMetaDocsByProject) 더 클 수 있다 — 기준 차이를 툴팁으로 밝힌다. */}
                  <th style={{ textAlign: 'right' }} data-tip={tx('ui:html.left-panel.th-item-title')}>
                    {tx('ui:html.left-panel.th-item') || 'Items'}
                  </th>
                  <th className="thead-sync-cell">
                    <button
                      type="button"
                      className={syncing ? 'thead-sync-btn is-loading' : 'thead-sync-btn'}
                      data-meta-left-refresh="1"
                      data-tip={tx('ui:html.left-panel.sync-title')}
                      aria-label={tx('ui:html.left-panel.sync-title')}
                      disabled={syncing}
                      onClick={onSync}
                    >
                      <span className="thead-sync-icon" aria-hidden="true">
                        <RefreshIcon />
                      </span>
                      <span className="thead-sync-label">{tx('ui:html.left-panel.sync-label') || 'Sync'}</span>
                    </button>
                  </th>
                </tr>
              </thead>
              {/* metadocs 전용 프로젝트 리스트 — 가상 global 행 + MetaProjectRow 만(SessionList 없음).
                  공유 Sidebar(ProjectList+SessionList)를 쓰면 SessionList 의 colSpan=4 빈 행이
                  3-col colgroup 의 fixed 레이아웃에 phantom 컬럼을 끼워 이름 col 을 절반으로 깎아
                  'claude-code-system' 이 잘렸다. 세션 행이 없는 metadocs 좌측을 전용 컴포넌트로 분리해
                  이름 col 이 가변 폭(나머지 전부)을 그대로 차지하도록 한다(레거시 1:1, browse 불변). */}
              <tbody>
                <MetaProjectList
                  projects={projects}
                  selectedProject={selectedProject}
                  metaCounts={metaCounts}
                  loading={projectsLoading}
                  onSelectProject={(p) => setSelectedProject(p)}
                />
              </tbody>
            </table>
          </div>
        </div>

        {/* ── 프로젝트 ↔ 요약카드 상하 분할 핸들(원본 #panelVerticalHandle, :260). metadocs grid row2(8px).
            useMetaDocsPanelResize(vTopHandleRef)가 드래그 결선 — --projects-panel-height + spyglass:panel-split,
            computeAvailable metadocs 분기로 .left-panel 전체 높이 clamp(원본 initPanelVerticalResize 동치). ── */}
        <div
          className="panel-vertical-handle"
          id="panelVerticalHandle"
          role="separator"
          aria-orientation="horizontal"
          aria-label={tx('ui:html.left-panel.vertical-handle-title')}
          ref={vTopHandleRef}
        />

        {/* 좌측 요약 카드(원본 #metaDocsSummaryCards / renderLeftSummaryCards:399) — 사용/미사용/orphan + behavior mini-bar.
            카드 클릭 → display 필터 전환(원본 data-meta-filter="display" 동치). 카운트는 카탈로그 표·랭킹과 같은
            projectFiltered 로 센다 — 전체 rows 를 세면 다른 프로젝트 문서까지 '미사용'으로 잡혀 표와 어긋났다(ux-clarity A9).
            컴포넌트 root 가 id=metaDocsSummaryCards 를 부여 — meta-docs.css 의 #metaDocsSummaryCards{display:flex}
            (id 셀렉터) 가 가로 1줄 배치를 적용하므로 grid row3(auto) 에 콘텐츠 높이만 차지. */}
        <MetaDocsSummaryCards rows={projectFiltered} loading={catalogLoading} onSelectDisplay={onSelectBadge} />

        {/* behavior 랭킹 mini-bar(원본 #metaDocsToolStats / cardToolCategories, :274) — grid row4(auto).
            선택 프로젝트의 문서별 invocations 랭킹(projectFiltered 주입 — 다른 프로젝트 동명 문서 혼입 차단).
            요약 카드와 별도 컨테이너여야 가로폭 전체를 써 막대가 노출된다. 사용 문서 0건이면 미렌더(트랙 0px). */}
        <MetaDocsBehaviorBars rows={projectFiltered} loading={catalogLoading} />
      </aside>

      {/* ── metaDocsRoot(원본 :779) — Behavior Definitions 카탈로그 컨테이너(grid-column 2/3 — 레일은 셸로 갔다). ── */}
      <section
        id="metaDocsRoot"
        className="meta-docs-root"
        aria-label={tx('ui:html.meta-docs.root-aria')}
        data-testid="meta-docs-root"
        data-meta-subtab={metaSubTab}
      >
        {/* meta-tabs(원본 :794 / initMetaSubTabs:82) — docs/tools 서브탭 + actions 슬롯. */}
        <div className="meta-tabs" role="tablist" aria-label={tx('ui:html.meta-docs.tabs-aria')} id="metaTabBar">
          <div className="meta-tabs-list" role="presentation">
            <button
              type="button"
              className={metaSubTab === 'docs' ? 'ds-tab meta-tab active' : 'ds-tab meta-tab'}
              id="metaTabDocs"
              role="tab"
              aria-selected={metaSubTab === 'docs' ? 'true' : 'false'}
              aria-controls="metaDocsBody"
              data-meta-subtab="docs"
              data-tab-value="docs"
              onClick={() => { if (onToolsPath) navigate(ROUTE_PATHS.metadocs); }}
            >
              {tx('ui:meta-docs-view.tab-docs-label') || 'Behavior Definitions'}
            </button>
            <button
              type="button"
              className={metaSubTab === 'tools' ? 'ds-tab meta-tab active' : 'ds-tab meta-tab'}
              id="metaTabToolStats"
              role="tab"
              aria-selected={metaSubTab === 'tools' ? 'true' : 'false'}
              aria-controls="metaToolStatsBody"
              data-meta-subtab="tools"
              data-tab-value="tools"
              onClick={() => { if (!onToolsPath) navigate(TOOLS_PATH); }}
            >
              {tx('ui:meta-docs-view.tab-tools-label') || 'Tools'}
            </button>
          </div>
          <div className="meta-tabs-actions">
            {/* date-filter(원본 meta-tabs-shared-date-filter, e6ada2a) — 글로벌 activeRange 를 메타 모드에서도
                노출. 카탈로그/도구 통계가 같은 기간 분모를 쓴다(위 fetch effect 에 range 전달). */}
            <div
              id="dateFilter"
              className="meta-tabs-date-range"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('.ds-dropdown-trigger')) setDateOpen((v) => !v);
              }}
            >
              <DateRangeDropdown
                triggerId="docs-date-range-trigger"
                menuId="docs-date-range-menu"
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
            {/* lang-switcher — BrowseLayout 과 동일 컴포넌트(LangSwitcher). 메타 탭 액션 슬롯에 직접 렌더. */}
            <div id="metaTabsLangSwitcher" className="meta-tabs-lang-switcher">
              <LangSwitcher />
            </div>
          </div>
        </div>

        {/* docs 본문(원본 :797) — flow region + 핸들 + .meta-docs-catalog-area(filters+search+table). */}
        <div
          id="metaDocsBody"
          ref={docsBodyRef}
          className={`meta-docs-body${detailDocId !== null ? ' dh-with-detail' : ''}${drawer ? ' dh-drawer' : ''}`}
          role="tabpanel"
          aria-labelledby="metaTabDocs"
          aria-label={tx('ui:html.meta-docs.body-aria')}
          {...(showTools ? { hidden: true } : {})}
        >
          {/* 5.0 문서 건강: 위 절반을 차지하던 관계 그래프와 리사이즈 핸들은 빼고(시안 D4), 한 스크롤 안에
              개요(요약 띠·손볼 문서) → 카탈로그 → 연계 흐름(3차) → 정리 후보 순서로 둔다. */}
          {/* 카탈로그 영역(원본 .meta-docs-catalog-area:673) — 1fr + overflow-y:auto. */}
          <div className="meta-docs-catalog-area" ref={catalogAreaRef}>
            <DocsHealthOverview health={docsHealth} onOpenDoc={openHealthDoc} frameName={viewKey(rangeKey(activeRange), selectedProject)} />
            {/* 필터·표를 한 덩어리로 감싼다 — sticky 필터가 표 아래 연계 흐름 절 제목을 덮지 않게(시안 대조 #14). */}
            <div className="dh-catalog-block">
            {/* 필터 바(원본 renderFilters:836) — type/display/includeDeleted + 검색(.meta-docs-filters 내부). */}
            <div className="meta-docs-filters">
              <MetaDocsFilterBar
                type={type}
                display={display}
                includeDeleted={includeDeleted}
                hasOrphan={hasOrphan}
                onFilterChange={onFilterChange}
                onIncludeDeletedChange={setIncludeDeleted}
              />
              <MetaDocsSearch
                value={searchInput}
                placeholder={tx('ui:meta-docs-view.search-placeholder')}
                clearLabel={tx('ui:meta-docs-view.search-placeholder')}
                onSearch={setSearchInput}
                focusSignal={searchFocusSignal}
              />
            </div>
            {/* 카탈로그 테이블(원본 head:680) — 정렬/표시필터/검색 위임(meta-docs-sort).
                tableRef 로 컬럼 리사이즈(useColResize) 부착(원본 col-resize.js, storageKey='metadocs'). */}
            <MetaDocsCatalog
              frameKey={rowsView}
              rows={typeFiltered}
              sort={sort}
              display={display}
              searchTerm={searchTerm}
              project={selectedProject}
              matched={typeFiltered.length > 0}
              onSort={onSort}
              onRowClick={onRowClick}
              activeRow={flowRow}
              tableRef={catalogTableRef}
              loading={catalogLoading}
              agentModels={agentModels}
              healthDocs={healthDocs ?? null}
              interruptsSince={docsHealth.data?.overview?.interrupts_since ?? null}
            />
            {/* col-resize 결선기 — 표 머리는 늘 있으므로 처음부터 붙인다(값이 올 때 열 폭이 바뀌지 않는다). */}
            <MetaCatalogColResize tableRef={catalogTableRef} />
            </div>
            <DocsHealthFlowSection
              activeRow={flowRow}
              project={selectedProject}
              dateRange={flowRange}
              rangeName={rangeKey(activeRange)}
              onRecenter={(row: FlowActiveRow) => { setActiveRow(row); setRecenteredAt(detailDocId); }}
              docCount={catalogLoading ? undefined : projectFiltered.length}
              pending={catalogLoading}
              projectAliasNo={docsHealth.data?.project_alias_no}
            />
            {docsHealth.status === 'unreadable' ? null : <DocsHealthCleanup data={docsHealth.data} />}
          </div>
          {detailDocId !== null ? (
            <aside className="dh-detail-dock" aria-label={tx('ui:docs-health.section.aria')} tabIndex={-1} ref={detailDockRef}>
              <DocsHealthDetail
                data={oldDocId !== null && oldName === undefined ? null : docsHealth.data}
                docId={listedDoc ? detailDocId : detailDoc?.id ?? detailDocId}
                tokens={detailTokens}
                project={selectedProject}
                dateRange={flowRange}
                rangeName={rangeKey(activeRange)}
                onClose={closeHealthDoc}
                onOpenDoc={openHealthDocById}
                renderFlow={(row) => (
                  <DocsHealthFlowSection
                    variant="panel"
                    activeRow={flowRowOfDoc(row)}
                    project={selectedProject}
                    dateRange={flowRange}
                    rangeName={rangeKey(activeRange)}
                    projectAliasNo={docsHealth.data?.project_alias_no}
                  />
                )}
              />
            </aside>
          ) : null}
        </div>

        {/* tools 본문(원본 :809) — 도구 통계 매트릭스. stats=null(미로드) — fetcher 미존재(후속 결선). */}
        <div
          id="metaToolStatsBody"
          className="meta-tool-stats-body"
          role="tabpanel"
          aria-labelledby="metaTabToolStats"
          aria-label={tx('ui:html.meta-docs.tool-stats-aria')}
          {...(showTools ? {} : { hidden: true })}
        >
          {showTools ? (
            <>
              <MetaDocsBlockedCard project={selectedProject} runs={blocked.runs} loading={blocked.loading} failed={blocked.failed} onRetry={blocked.retry} />
              <MetaDocsToolStats stats={tools.stats} sort={toolSort} onSort={onToolSort} loading={tools.loading} failed={tools.failed} onRetry={tools.retry} view={tools.view} />
            </>
          ) : null}
        </div>
      </section>
    </>
  );
}

/** 상세 패널을 옆에 붙이는 최소 본문 폭 — 패널 340 + 표 영역 530(meta-docs.css .dh-detail-dock). */
export const DOCK_MIN_BODY_PX = 870;

/** 요소 폭이 min 보다 좁은가 — ResizeObserver 로 잰다. 잴 수 없으면(테스트 환경 등) false(CSS 의 화면 폭 기준이 대신한다). */
function useNarrowerThan(ref: { current: HTMLElement | null }, min: number): boolean {
  const [narrow, setNarrow] = useState(false);
  // 그리기 전에 한 번 잰다 — 뒤에 재면 상세가 옆에 붙었다가 서랍으로 바뀌는 모습이 보인다.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    setNarrow(el.clientWidth > 0 && el.clientWidth < min);
    const ro = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width ?? el.clientWidth;
      setNarrow(w > 0 && w < min);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, min]);
  return narrow;
}
