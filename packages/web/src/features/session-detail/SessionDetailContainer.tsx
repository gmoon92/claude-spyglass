/**
 * features/session-detail/SessionDetailContainer.tsx — 세션 상세 데이터 배선 컨테이너 (P3-07)
 *
 * 책임(vanilla→React 마이그레이션의 누락된 "데이터 배선"):
 *  - turns fetch + 활성 턴 + 파생 메타(useSessionDetail) → DetailView 에 주입.
 *  - 단건 anomaly fetch(detail-view.ts#useSessionLoad) → 헤더 뱃지(bloatedSys/contextSaturation/turnCount).
 *  - 상세 탭바(로그/API 페이로드/System 라이브러리) — 원본 turn-views.js#initDetailTabBar/setDetailView
 *    (turn-views.js:529-585) 의 view-tab 3종 + 탭별 본문 스위치를 선언적으로 재현.
 *      · log    → DetailView(턴뷰)
 *      · llm    → LLMInput(API 페이로드)
 *      · syslib → SystemPromptLibrary(System 프롬프트 라이브러리)
 *    탭 상태는 app-store 의 detailTab(기본 'log', state.js:23) + setDetailTab(기존 action) 재사용.
 *
 * 보조 탭 데이터 결선(레거시 동작 복원):
 *  - LLMInput payload(messages/system)·SystemPromptLibrary rows 는 colocated fetcher
 *    (detail-aux-fetcher.ts) + 오케스트레이션 훅(use-detail-aux.ts)으로 결선한다. 탭이 활성일
 *    때만 lazy fetch(원본 setDetailView('llm')/('syslib') 진입 시 showLatestLlmInput/
 *    loadSystemPromptLibrary 와 동치). 공유 api/fetchers.ts 는 수정 금지라 보조 탭 전용 fetcher 는
 *    features/session-detail 안에 colocate 한다.
 *  - 탭 본문 컨테이너는 원본 index.html:668/725/744 구조(#detailTurnView/#detailLlmInputView/
 *    #detailSysLibView + inner #llmInputBody.llm-input-body / #sysLibBody.syslib-body)를 복원한다
 *    — CSS 스크롤/레이아웃 SSoT 가 이 셀렉터에 걸려 있다.
 *
 * 셀렉터 계약: 탭바는 레거시 detail-view.css 클래스(.view-tab-bar/.view-tab-group/.view-tab/
 *   .view-tab-bar-controls, index.html:646-657) + design-system Tab(ds-tab) 을 재사용.
 *
 * @module features/session-detail/SessionDetailContainer
 * @see packages/web/assets/js/session-detail/turn-views.js#initDetailTabBar (원본 탭바, :529-547)
 * @see packages/web/assets/js/session-detail/turn-views.js#setDetailView (원본 탭 스위치, :569-585)
 * @see packages/web/assets/js/views/detail-view.js#loadSession (원본 세션 로드)
 */
import { focusNeedsRest, useTurnFocus } from './turn-focus';
import { Fragment, useCallback, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../../stores/app-store';
import { LLMInput } from '../llm-input/LLMInput';
import { SystemPromptLibrary } from '../dashboard/SystemPromptLibrary';
import { SystemPromptDetailModal } from '../dashboard/SystemPromptDetailModal';
import type { SysLibSortKey, SortDir, SysLibRow } from '../dashboard/syslib-sort';
import { Tab } from '../../components/design-system/primitives/Tab';
import { useColResize } from '../../components/use-col-resize';
import { DetailView } from './DetailView';
import { useChangeCount } from '../../lib/change-count';
import { scrollBehavior } from '../../lib/reduced-motion';
import { useSessionDetail } from './use-session-detail';
import { SubagentRunsContext, useSubagentRuns } from './use-subagent-runs';
import type { SessionAlias, SessionTitle } from './session-title';
import { AsOf } from '../../components/AsOf';
import { LoadFailed } from '../../components/LoadFailed';
import { useSSEStore } from '../../stores/sse-store';
import type { TurnRow } from './turns-fetcher';
import { useSessionLoad, type SessionAnomalies } from './detail-view';
import { llmBodyView, useLlmInput, useSystemPromptLibrary, useSysLibDetail } from './use-detail-aux';
import { SessionRequests } from './SessionRequests';
import { SkeletonRows } from '../../components/Skeleton';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { BeforeHide, useWhenHidden } from '../../lib/screen-visible';
import { useTabScroll } from './use-tab-scroll';
import { useKept, viewKey } from '../../stores/view-store';

/**
 * System 프롬프트 라이브러리 표 + 컬럼 리사이즈 결선(원본 system-prompt-library.js:107 initColResize 동치).
 *  - SystemPromptLibrary(dashboard 소유)는 tableRef 를 받지 않으므로 #sysLibBody 안의 `.syslib-table` 를
 *    셀렉터로 resolve 하는 RefObject 를 useColResize 에 전달한다(SystemPromptLibrary 마크업 .syslib-table 계약).
 *  - 표는 rows>0 일 때만 렌더되므로(빈 상태 분기), 본 래퍼는 rows 가 있을 때만 마운트해 핸들이 thead 에 붙게 한다.
 *    storageKey='syslib' 로 피드('feed')·metadocs('metadocs') 와 영속 분리.
 */
function SysLibPane({
  rows,
  sort,
  onSort,
  onOpenRow,
}: {
  rows: SysLibRow[] | null;
  sort: { key: SysLibSortKey; dir: SortDir };
  onSort: (key: SysLibSortKey) => void;
  /** 행 클릭 → 본문 상세 모달(원본 .syslib-row 클릭 → showDetailModal). */
  onOpenRow: (hash: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const bodyRef = useRef<HTMLDivElement>(null);
  // useColResize 가 effect 안에서 1회 읽는 tableRef.current 를 #sysLibBody 내부 .syslib-table 로 lazy resolve.
  const tableRef = useMemo<RefObject<HTMLTableElement>>(
    () => ({
      get current(): HTMLTableElement | null {
        return bodyRef.current?.querySelector<HTMLTableElement>('.syslib-table') ?? null;
      },
    }),
    [],
  );
  const hasRows = !!rows && rows.length > 0;
  return (
    <div id="sysLibBody" className="syslib-body" role="region" aria-label={t('ui:html.syslib-body-aria')} ref={bodyRef}>
      {rows ? <SystemPromptLibrary rows={rows} sort={sort} onSort={onSort} onOpenRow={onOpenRow} /> : <SkeletonRows rows={12} />}
      {hasRows ? <SysLibColResize key={`syslib-colresize-${String(hasRows)}`} tableRef={tableRef} /> : null}
    </div>
  );
}

/** useColResize(`[]` deps)를 표 존재 시점에 마운트하기 위한 얇은 결선기(MetaCatalogColResize 선례). */
function SysLibColResize({ tableRef }: { tableRef: RefObject<HTMLTableElement> }): null {
  useColResize(tableRef, { storageKey: 'syslib' });
  return null;
}

/** 탭 정의 — 원본 initDetailTabBar TABS(turn-views.js:534-538) 1:1(value/i18n 키/title). */
interface TabDef {
  value: string;
  labelKey: string;
  titleKey?: string;
}
// 5.2 4c-2(S16) — 흐름 / 요청 / 원본. 「원본」 은 예전 「대화」(프록시가 받은 API 페이로드)이고,
//   시스템 프롬프트 라이브러리는 원본 탭 아래 표로 옮겼다(S25 — 「라이브러리에서 보기」 로 내려간다).
//   값 'log'·'llm' 은 그대로 둔다(store·단축키·테스트 계약). 옛 값 'syslib' 은 원본 탭으로 읽는다.
const TABS: TabDef[] = [
  { value: 'log', labelKey: 'session:session-detail.turn-views.tab-flow' },
  { value: 'requests', labelKey: 'session:session-detail.turn-views.tab-requests' },
  {
    value: 'llm',
    labelKey: 'session:session-detail.turn-views.tab-raw',
    titleKey: 'session:session-detail.turn-views.tab-llm-title',
  },
];

export interface SessionDetailContainerProps {
  /** 선택 세션 id(falsy 면 빈 상태). */
  sessionId: string;
  /** 헤더 project 라벨. */
  projectName?: string | null;
  /** 헤더 total-tokens 라벨(세션 목록 메타). */
  totalTokens?: number | null;
  /** 헤더 ended-at 라벨. */
  endedAt?: string | number | null;
  /**
   * 로드된 turns 상향 보고(성능 — turns API 중복 fetch 제거).
   *   BrowseLayout 은 detail 모드 차트(ContextChart/cache 도넛)에 turns 가 필요하나, 본 컨테이너가
   *   이미 useSessionDetail 로 fetch 한다. 별도로 useSessionDetail 을 또 호출하면 같은 세션 turns 를
   *   2회 fetch 하게 되므로(주의 3), 본 컨테이너가 유일한 fetch 소유자로서 결과를 콜백으로 올려준다.
   *   미주입이면 무동작(직접 SSR 렌더 등 단독 사용 시 안전) — 옵셔널 계약.
   *   contextSaturation: /api/sessions/:id 의 anomalies.context_saturation — 세션 도넛(현재 컨텍스트 %)
   *   입력. 아직 안 받았으면 null(ux-clarity A5).
   *   최근 턴만 온 동안은 turns 를 비우고 loading 으로 둔다 — 일부만 센 차트가 보이지 않게. 나머지를 못 받으면 loading 대신 failed 다.
   *   turnCount 는 늘 전체 수이고, 모르면 null 이다.
   */
  onDetailData?: (data: { turns: TurnRow[]; loading: boolean; failed: boolean; turnCount: number | null; contextSaturation: unknown; title: SessionTitle; alias: SessionAlias }) => void;
}

/** 세션 단건 응답에서 머리와 차트가 쓰는 값. */
interface SessionHeadValue {
  contextSaturation: unknown;
  title: SessionTitle;
  alias: SessionAlias;
}
const NO_TURNS: TurnRow[] = [];
const NO_HEAD: SessionHeadValue = { contextSaturation: null, title: { state: 'unknown' }, alias: { session: null, project: null } };

/**
 * 세션 상세 조립 컨테이너 — 탭바 + 탭별 본문(로그/LLM/SysLib).
 *  - turns 는 useSessionDetail 로 fetch·파생, anomaly 는 useSessionLoad 로 헤더 뱃지 보강.
 *  - 헤더 뱃지(bloatedSys/contextSaturation/turnCount)는 useSessionLoad onAnomalies 콜백으로 수신해
 *    로컬 store(detailAnomalies)에 보관 — 본 컨테이너는 store 수정 없이 기존 action 만 사용한다.
 */
export function SessionDetailContainer({
  sessionId,
  totalTokens = null,
  onDetailData,
}: SessionDetailContainerProps): ReactElement {
  const { t } = useTranslation();
  const storedTab = useAppStore((s) => s.detailTab);
  // 옛 'syslib' 탭은 원본 탭 아래로 합쳤다.
  const detailTab = storedTab === 'syslib' ? 'llm' : storedTab;
  const setDetailTab = useAppStore((s) => s.setDetailTab);
  // 흐름 탭 「오류 요청」·「첫 입력 전 도구 · 보기」 → 요청 탭(5.2 S19·S22). 함수가 바뀌지 않게 고정한다(TurnRow memo).
  const showRequests = useCallback(() => setDetailTab('requests'), [setDetailTab]);

  const {
    turns,
    prologue,
    activeTurnId,
    setActiveTurnId,
    holdTurn,
    newTurns,
    activeTurn,
    activeReminders,
    agentSpike,
    spikeSamples,
    loading,
    loadFailed,
    rest,
    old,
    askedFocus,
  } = useSessionDetail(sessionId);
  const turnFocus = useAppStore((s) => s.turnFocus);
  // 홈 비싼 세션에서 열었으면(store.turnFocus) 가장 큰 턴을 고른다(4.17 AS-13).
  useTurnFocus(sessionId, turns, loading || loadFailed || rest !== null ? 'partial' : old || askedFocus !== turnFocus ? 'old' : 'fresh', setActiveTurnId);
  // 고를 턴이 아직 안 왔으면 흐름 탭은 받는 중으로 둔다 — 최신 턴을 보였다가 그 턴으로 건너뛰지 않게.
  const setTurnFocus = useAppStore((s) => s.setTurnFocus);
  const seeking = rest !== null && !rest.failed && focusNeedsRest(turnFocus, sessionId, turns);
  // 채우지 못한 목록에서 스스로 고르거나 읽기 시작했으면, 나중에 채워져도 찾던 턴으로 옮기지 않는다.
  const selectTurn = useCallback((turnId: string) => {
    setTurnFocus(null);
    setActiveTurnId(turnId);
  }, [setTurnFocus, setActiveTurnId]);
  const restFailed = rest?.failed === true;
  const onReadFlow = useCallback((reading: boolean) => {
    if (reading && restFailed) setTurnFocus(null);
    holdTurn(reading);
  }, [restFailed, setTurnFocus, holdTurn]);
  const turnCount = rest ? rest.totals.turns : loading || loadFailed ? null : turns.length;
  // [다시 시도] — 재연결 신호와 같은 경로(useSessionDetail 이 resyncs 에 다시 읽는다, ops #14·#16).
  const markResync = useSSEStore((s) => s.markResync);

  // 로드된 turns 상향 보고 — BrowseLayout 차트가 동일 turns 를 재fetch 하지 않도록(중복 제거).
  //   turns/loading 변화 시에만 통지. onDetailData 는 호출처가 useCallback 으로 안정화(루프 방지).
  //   contextSaturation 은 아래 useSessionLoad 결과(세션 단건) — 도넛이 현재 컨텍스트 %를 그린다.
  //   세션 제목 = 첫 사람 입력(4.17 F31)도 같은 단건 응답에서 꺼내 머리(BrowseLayout)로 올린다.
  //   값은 세션마다 화면 저장소에 둔다 — 다시 연 세션의 제목과 컨텍스트 %가 빈 값을 거치지 않는다.
  const [head, putHead] = useKept<SessionHeadValue>(viewKey('session-head', sessionId));
  const { contextSaturation, title, alias } = head ?? NO_HEAD;
  // 그리기 전에 올린다 — 그린 뒤에 올리면 머리와 차트가 빈 값으로 한 번 그려졌다가 바뀐다.
  useBeforePaint(() => {
    onDetailData?.({ turns: rest ? NO_TURNS : turns, loading: loading || (rest !== null && !rest.failed), failed: loadFailed || restFailed, turnCount, contextSaturation, title, alias });
  }, [turns, loading, loadFailed, rest, restFailed, turnCount, contextSaturation, title, alias, onDetailData]);

  // 보조 탭 데이터(원본 setDetailView lazy 로드 대응) — 탭 활성일 때만 fetch.
  const llm = useLlmInput(sessionId, detailTab === 'llm');
  const tabScroll = useTabScroll(sessionId, detailTab, onReadFlow);
  const { flowToTop } = tabScroll;
  const showLatestTurn = useCallback(() => {
    setActiveTurnId(null);
    holdTurn(false);
    flowToTop();
  }, [setActiveTurnId, holdTurn, flowToTop]);
  const syslib = useSystemPromptLibrary(detailTab === 'llm');
  // System 라이브러리 행 클릭 → 본문 상세 모달(원본 showDetailModal). hash 로 lazy-fetch.
  const sysDetail = useSysLibDetail();
  // System 라이브러리 정렬(컨트롤드) — 원본 system-prompt-library.js 헤더 클릭 정렬.
  const [sysSort, setSysSort] = useState<{ key: SysLibSortKey; dir: SortDir }>({
    key: 'last_seen_at',
    dir: 'desc',
  });
  const onSysSort = useCallback((key: SysLibSortKey) => {
    setSysSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' },
    );
  }, []);

  // 단건 anomaly fetch — 헤더 뱃지. detail-view.ts#useSessionLoad(AbortController) 재사용.
  //   콜백 호출 전 useSessionLoad 가 anomaly-store(A-2)를 갱신하므로(setBloatedSysFor), 본 컨테이너는
  //   store 수정 없이 store 경로로 사이드바 dot/헤더 뱃지를 흐른다.
  const onAnomalies = useCallback((a: SessionAnomalies) => {
    // detail-view.ts#useSessionLoad 가 anomaly-store.setBloatedSysFor 를 이미 수행(전역 CustomEvent 폐기).
    // 헤더 뱃지 추가 결선은 store(detailAnomalies) 소유로, 본 데이터 배선 범위 밖.
    // context_saturation 만 받아 세션 도넛(onDetailData)으로 올린다(ux-clarity A5).
    putHead({ contextSaturation: a.contextSaturation ?? null, title: a.title, alias: a.alias });
  }, [putHead]);
  // 새 턴이 쌓이면 현재 컨텍스트 값을 다시 받는다(세션을 처음 연 시점 값에 멈추지 않게). 열 때 받은 턴은 새 턴이 아니다.
  const newTurnCount = useChangeCount(sessionId, old ? undefined : turnCount ?? undefined);
  useSessionLoad(sessionId, { onAnomalies, refreshKey: newTurnCount });
  // 서브에이전트 칩 사용량(4.17 F26) — 새 턴이 쌓이면 다시 받는다(useSessionLoad 와 같은 기준).
  const subagentRuns = useSubagentRuns(sessionId, newTurnCount);

  // System 칩(ref) 클릭 → 재사용/캐시 상세 모달. 본문·집계(usage)는 llm 훅이 이미 보유하므로
  // 추가 fetch 없이 SystemPromptDetailModal 을 재사용한다(syslib 탭과 동일 컴포넌트).
  const [refsModalOpen, setRefsModalOpen] = useState(false);
  useWhenHidden(() => setRefsModalOpen(false));
  // [라이브러리에서 보기] — 원본 탭 아래 라이브러리 표로 내려가 초점을 옮긴다(S25).
  const sysLibRef = useRef<HTMLElement>(null);
  const jumpToSysLib = useCallback(() => {
    const el = sysLibRef.current;
    if (!el) return;
    el.scrollIntoView?.({ block: 'start', behavior: scrollBehavior() });
    el.focus({ preventScroll: true });
  }, []);

  // 탭마다 key 를 따로 둔다 — 상자를 돌려 쓰면 앞 탭의 자리에서 옮겨 온 것으로 잡혀 화면이 움직인다.
  const renderBody = (): ReactElement => {
    if (detailTab === 'llm') {
      // API 페이로드 — 원본 #detailLlmInputView.detail-content > #llmInputBody.llm-input-body 구조 복원.
      //   inner wrapper(llm-input-body)는 llm-input.css 스크롤/레이아웃 SSoT 라 반드시 유지한다.
      return (
        <div key="llm" id="detailLlmInputView" className="detail-content" {...tabScroll.boxProps}>
          <div id="llmInputBody" className="llm-input-body" role="region" aria-label={t('ui:html.llm-input-aria')}>
            <LLMInput
              sessionId={sessionId}
              requestId={llm.requestId}
              systemHash={llm.systemHash}
              systemSize={llm.systemSize}
              systemContent={llm.systemContent}
              systemMeta={llm.systemMeta}
              messages={llm.messages as never}
              decodeError={llm.decodeError}
              proxyList={llm.proxyList as never}
              proxyTotal={llm.proxyTotal}
              onSelectProxy={llm.selectProxy}
              isLive={llm.isLive}
              pendingNewCount={llm.pendingNewCount}
              onFollowLatest={llm.followLatest}
              typing={llm.typing}
              loading={llm.loading}
              failed={llm.failed}
              onRetry={llm.retry}
              asOf={<AsOf view={llmBodyView(sessionId)} />}
              onRefsClick={() => setRefsModalOpen(true)}
            />
          </div>
          <p className="detail-syslib-jump">
            <button type="button" onClick={jumpToSysLib}>{t('session:session-detail.turn-views.syslib-jump')}</button>
          </p>
          {/* ref 칩 클릭 시 재사용/캐시 집계 모달 — content+usage 는 llm 훅이 이미 보유. */}
          <SystemPromptDetailModal
            hash={refsModalOpen && llm.systemHash ? llm.systemHash : null}
            loading={false}
            detail={
              llm.systemHash
                ? {
                    hash: llm.systemHash,
                    content: llm.systemContent,
                    byte_size: llm.systemMeta?.byte_size ?? null,
                    segment_count: llm.systemMeta?.segment_count ?? null,
                    ref_count: llm.systemMeta?.ref_count ?? null,
                    usage: llm.systemMeta?.usage ?? null,
                  }
                : null
            }
            onClose={() => setRefsModalOpen(false)}
          />
          {/* 시스템 프롬프트 라이브러리 — 원본 탭 아래 표(S25). 위 [라이브러리에서 보기] 가 여기로 내려온다. */}
          <section id="detailSysLibView" className="detail-syslib" tabIndex={-1} ref={sysLibRef} aria-label={t('session:session-detail.turn-views.tab-syslib')}>
            <header className="detail-syslib-head">
              <h3>{t('session:session-detail.turn-views.tab-syslib')}</h3>
              <span className="detail-syslib-note" data-tip={t('session:session-detail.turn-views.syslib-scope-tip')}>{t('session:session-detail.turn-views.syslib-scope')}</span>
            </header>
          <SysLibPane
            rows={syslib.rows as never}
            sort={sysSort}
            onSort={onSysSort}
            onOpenRow={sysDetail.open}
          />
          {/* 본문 상세 모달 — hash 활성일 때만 렌더(원본 #sysLibDetailModal). */}
          <SystemPromptDetailModal
            hash={sysDetail.openHash}
            loading={sysDetail.loading}
            detail={sysDetail.detail}
            error={sysDetail.error}
            onClose={sysDetail.close}
          />
          </section>
        </div>
      );
    }
    // 첫 조회 실패 + 보일 턴 없음 → 빈 상세나 「요청 없음」 대신 불러오기 실패(ops #15·#16).
    if (detailTab !== 'llm' && loadFailed && turns.length === 0) {
      return (
        <div key="failed" id={detailTab === 'requests' ? 'detailRequestsView' : 'detailTurnView'} className="detail-content detail-load-failed">
          <LoadFailed onRetry={markResync} />
        </div>
      );
    }
    if (detailTab === 'requests') {
      // 요청 — 이 세션 요청 전체 표 + 종류 필터(S23, 단축키 1~7 은 rightView=detail 에서 detailFilter 로).
      return (
        <div key="requests" id="detailRequestsView" className="detail-content" {...tabScroll.boxProps}>
          <SessionRequests key={sessionId} turns={turns as never} prologue={prologue as never} loading={loading} rest={rest} onRetry={markResync} place={tabScroll.places} />
        </div>
      );
    }
    // log(턴뷰) — 본 데이터 배선의 1급 결선. 원본 #detailTurnView.detail-content 래퍼 복원
    //   (탭 본문 컨테이너 SSoT — detail-view.css `.detail-content{flex:1;overflow-y:auto}`).
    return (
      <div key="log" id="detailTurnView" className="detail-content" {...tabScroll.boxProps}>
        <SubagentRunsContext.Provider value={subagentRuns}>
        <DetailView
          sessionId={sessionId}
          totalTokens={totalTokens}
          turns={(seeking ? NO_TURNS : turns) as never}
          activeTurnId={seeking ? null : activeTurnId}
          activeTurn={(seeking ? null : activeTurn) as never}
          prologue={prologue as never}
          activeReminders={activeReminders}
          agentSpike={agentSpike}
          spikeSamples={spikeSamples}
          loading={loading || seeking}
          rest={rest}
          onRetryRest={markResync}
          old={old}
          onMarkerClick={selectTurn}
          newTurns={newTurns}
          onShowLatestTurn={showLatestTurn}
          seenTurns={tabScroll.seenTurns}
          onShowRequests={showRequests}
        />
        </SubagentRunsContext.Provider>
      </div>
    );
  };

  // ★빈 본문 회귀 수정★: BrowseLayout 이 이미 switcher 슬롯
  //   `<div id="detailView" className="right-view card active">` 를 소유한다(BrowseLayout:404).
  //   여기서 다시 `.right-view card #detailView` 로 감싸면 안쪽 .right-view 는 `.active` 가 없어
  //   default-view.css `.right-view { opacity:0; pointer-events:none; position:absolute }` 에 걸려
  //   탭바·로그 행이 DOM 엔 있으나 화면엔 안 보인다(레거시는 #detailView 가 단일 .right-view).
  //   따라서 본 컨테이너는 switcher 직계 자식(tab-bar + body)만 Fragment 로 렌더한다.
  return (
    <Fragment>
      <div className="view-tab-bar" id="detailTabBar">
        <div className="view-tab-group" id="viewTabGroup" role="tablist">
          {TABS.map(({ value, labelKey, titleKey }) => {
            const selected = detailTab === value;
            const tip = titleKey ? t(titleKey) : undefined;
            return (
              <Tab
                key={value}
                label={t(labelKey)}
                value={value}
                selected={selected}
                className={selected ? 'ds-tab view-tab active' : 'ds-tab view-tab'}
                data-tip={tip}
                aria-description={tip}
                onClick={() => setDetailTab(value)}
              />
            );
          })}
        </div>
        <div className="view-tab-bar-controls feed-controls">
          {/* 검색박스 슬롯(원본 #detailSearchContainer) — 결선은 후속(우선순위 낮음). */}
          <div id="detailSearchContainer" className="feed-search" />
        </div>
      </div>
      {renderBody()}
      <BeforeHide run={tabScroll.beforeHide} />
    </Fragment>
  );
}
