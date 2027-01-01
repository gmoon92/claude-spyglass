/**
 * features/session-detail/FlowPane.tsx — flow-pane 조립체 (P3-06 진입점 컴포넌트)
 *
 * 원본 골격: assets/js/session-detail/turn-views.js#renderTurnCards 의 flow-pane <section>
 *  (turn-views.js:982-999) + renderActiveTurn 의 spine/flow-head 동기(turn-views.js:705-745).
 *
 * 책임(SessionLog.flowPane 슬롯 SSoT):
 *  - FlowTools([사람 입력만]·「n 턴 · 자동 m」, S21) → PrologueLine(「첫 입력 전 도구 n · 보기」, S22)
 *    → TurnList(세로 턴 목록, 5.2 S17~S21 — 실패·놓침은 sessionId 로 읽는다) → FlowHead(고른 턴 메타 + fhExtra=리마인더+spike).
 *  - FlowHead 는 목록 아래, 고른 턴의 요청 표(log-pane) 바로 위에 둔다 — 그 표의 머리 줄 역할이다.
 *  - renderTurnCards 의 명령형 골격 멱등 주입(turn-views.js:979-1032)·view-transition(727-742)·
 *    expand 캡처 복원(renderLogPane)은 **폐기** — React 가 골격을 선언적으로 보유(§3.2-2,3,4).
 *
 * SSoT 재사용(재구현 금지):
 *  - 칩 → Chip/ChipFlow(TurnList 가 턴마다 쓴다).
 *  - spike summary → render/anomaly-badges.tsx#TurnSpikeSummary(React 컴포넌트, B-2) — 판정 SSoT 는
 *    lib/anomaly-field, sparkline 마크업은 컴포넌트 내부 1:1 재현.
 *  - 리마인더 칩 → SystemReminderChip.
 *
 * 활성 턴 결정/집계는 상위(이식 후 useSessionDetailData 훅/스토어)가 책임진다 — 본 컴포넌트는
 *  주어진 turns/activeTurnId/파생 메타를 선언적으로 렌더한다(명령형 진입점 renderTurnCards 의 분해 산물).
 *
 * @module features/session-detail/FlowPane
 */
import { useContext, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { TurnSpikeSummary } from '../../components/render/anomaly-badges';
import { AsOf } from '../../components/AsOf';
import { turnsView, type RestTurns } from './use-session-detail';
import { LoadFailed } from '../../components/LoadFailed';
import { Skeleton } from '../../components/Skeleton';
import { SubagentRunsContext } from './use-subagent-runs';
import { FlowHead } from './FlowHead';
import { TurnList, listedTurns } from './TurnList';
import { useFilledTurns } from './use-filled-turns';
import { FlowTools, PrologueLine } from './FlowTools';
import { SystemReminderChip } from './SystemReminderChip';
import { installChipDelegation, type ChipJumpRefs } from './chip-jump';
import { ReadingPlace } from '../../lib/reading-place';
import { NewRowsBanner } from '../../components/NewRowsBanner';
import { useKeepActiveTurnVisible } from './spine-visibility';
import { useTurnFailures } from '../../lib/turn-failures-api';
import { useTurnMisses } from './use-turn-misses';

interface TurnLike {
  turn_id: string;
  turn_index: number;
  prompt?: { preview?: string } | null;
  summary?: Record<string, number> | null;
  [k: string]: unknown;
}

interface FlowPaneProps {
  /** 세션 id — 턴별 연속 실패(S19)·규칙 놓침(S20)을 읽는다. 없으면 둘 다 없이 그린다. */
  sessionId?: string | null;
  /** 「오류 요청」 → 요청 탭(SessionDetailContainer setDetailTab('requests')). 없으면 단추를 그리지 않는다. */
  onShowRequests?: () => void;
  /** 보여줄 턴 목록(필터 결과). */
  turns: TurnLike[];
  /** 턴을 아직 받지 못함. */
  loading?: boolean;
  /** 앞의 턴을 아직 채우는 중이면 그 상태. 없으면 turns 가 전부다. */
  rest?: RestTurns | null;
  onRetryRest?: () => void;
  /** 보이는 턴이 지난번에 받은 값이면 true — 센 시각을 적는다. */
  old?: boolean;
  /** 현재 활성 턴 ID. */
  activeTurnId: string | null;
  /** 세션 누적 토큰(비용 % 산출). */
  sessionTotalTokens: number;
  /** 프롤로그 행(turn_id NULL). */
  prologue?: Record<string, unknown>[] | null;
  /** 활성 턴 신규 reminder 본문(computeNewRemindersByTurn). */
  activeReminders?: string[];
  /** 활성 턴 agent_spike 객체(없으면 미노출). */
  agentSpike?: unknown;
  /** spike sparkline 샘플(자식 토큰 시계열). */
  spikeSamples?: number[];
  /** 비활성 마커 클릭 → 활성 턴 전환 위임(원본 main.js:803-804 toggleTurn). */
  onMarkerClick?: (turnId: string) => void;
  /** 내려 읽기 시작한 뒤에 온 턴 수(useSessionDetail)와, 알림을 눌러 최신 턴으로 가는 일. */
  newTurns?: number;
  onShowLatestTurn?: () => void;
  /** 칩 점프 탐색 ref 스코프(DetailView 제공) — 전역 DOM 조회 대체. */
  chipRefs: ChipJumpRefs;
  /** 다른 탭에 다녀오기 전에 이 목록에서 보이던 턴(use-tab-scroll). */
  seenTurns?: () => readonly string[];
}

/** 턴은 왔는데 행에 붙는 표시(실패·놓침·서브에이전트 사용량)가 아직이면 이만큼까지만 기다린다. */
export const MARKS_WAIT_MS = 400;
/** 목록 높이 상한(40vh)을 채우는 스켈레톤 줄 수 — 넘치는 줄은 목록이 가린다. */
const SKELETON_TURNS = 8;
const NO_ROWS: TurnLike[] = [];

/**
 * 턴 행을 그려도 되는지. 행을 먼저 그리고 표시가 뒤늦게 붙으면 그 아래 행이 모두 밀리므로, 처음 받는 세션은
 * 표시까지 온 뒤(늦으면 MARKS_WAIT_MS 뒤) 한 번에 그린다. 지난 값이 있는 세션과 한 번 그린 세션은 기다리지 않는다.
 */
function useRowsReady(sessionId: string | null, loading: boolean, marksKnown: boolean): boolean {
  const [seen, setSeen] = useState({ sessionId, shown: !loading });
  if (seen.sessionId !== sessionId) setSeen({ sessionId, shown: !loading });
  const waiting = !loading && !seen.shown;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setSeen({ sessionId, shown: true }), marksKnown ? 0 : MARKS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting, marksKnown, sessionId]);
  return !loading && (seen.shown || marksKnown);
}

/** 턴 행과 같은 격자의 자리 — 번호·시각 칸과 입력·칩 두 줄. */
function TurnListSkeleton(): ReactElement {
  return (
    <>
      {Array.from({ length: SKELETON_TURNS }, (_, i) => (
        <li key={i} className="turn turn--skeleton" aria-hidden="true">
          <Skeleton width={32} />
          <div className="turn-body">
            <Skeleton variant="line-lg" width={`${70 - (i % 3) * 12}%`} />
            <Skeleton width={`${45 - (i % 2) * 15}%`} />
          </div>
        </li>
      ))}
    </>
  );
}

/**
 * 목록에 놓을 턴. 앞의 턴 수천 줄이 한꺼번에 채워질 때만, 누르기와 스크롤이 먼저 되게 목록을 미뤄 그린다.
 * 그 밖의 때(새 턴, 다른 세션, 받기 전)는 바로 그린다.
 */
function useListedLater(sessionId: string | null, turns: TurnLike[], rest: RestTurns | null): { turns: TurnLike[]; rest: RestTurns | null } {
  const now = useMemo(() => ({ sessionId, turns, rest }), [sessionId, turns, rest]);
  const later = useDeferredValue(now);
  const filling = later.sessionId === sessionId && later.rest !== null && rest === null && later.turns.length > 0;
  return filling ? later : now;
}

/** 목록 끝 — 앞의 턴이 더 있다는 자리. turn--skeleton 을 붙이면 목록이 스크롤되지 않는다(turn-view.css). */
function RestOfTurns({ failed, onRetry }: { failed: boolean; onRetry?: () => void }): ReactElement {
  return failed ? (
    <li className="turn"><span /><LoadFailed onRetry={onRetry} /></li>
  ) : (
    <li className="turn" aria-hidden="true">
      <Skeleton width={32} />
      <div className="turn-body"><Skeleton variant="line-lg" width="58%" /></div>
    </li>
  );
}

/**
 * flow-pane 조립체. SessionLog 의 flowPane prop 으로 주입된다.
 */
export function FlowPane({
  sessionId = null,
  onShowRequests,
  turns,
  loading = false,
  rest = null,
  onRetryRest,
  old = false,
  activeTurnId,
  sessionTotalTokens,
  prologue = null,
  activeReminders = [],
  agentSpike = null,
  spikeSamples = [],
  onMarkerClick,
  newTurns = 0,
  onShowLatestTurn,
  chipRefs,
  seenTurns,
}: FlowPaneProps): ReactElement {
  const { t } = useTranslation();
  // 활성 턴 선형 탐색 — 활성 턴/턴목록 불변 시 재탐색 생략(턴 20+ 세션에서 매 렌더 O(n) 회피).
  const activeTurn = useMemo(
    () => turns.find((t) => t.turn_id === activeTurnId) ?? null,
    [turns, activeTurnId],
  );
  const summaryLabel = t('session:session-detail.turn-views.meta-tool-count', { count: rest?.totals.turns ?? turns.length });

  // 칩 클릭 위임 — 원본 main.js#initChipActivationDelegation 대응. flow-pane section 한 곳에 1회 부착해
  //   turn-list / flow-head 안 모든 [data-chip-key] 칩 클릭을 단일 핸들러로 처리(행 점프 + flash + 펼침).
  const flowRef = useRef<HTMLElement | null>(null);
  useEffect(() => installChipDelegation(flowRef.current, chipRefs), [chipRefs]);
  // 고른 턴이 목록의 보이지 않는 곳에 있으면 목록만 스크롤해 보이게 한다(큰 세션에서 근거 턴·가장 큰 턴으로 열 때).
  const listRef = useRef<HTMLOListElement | null>(null);
  const failures = useTurnFailures(sessionId);
  const misses = useTurnMisses(sessionId);
  const runs = useContext(SubagentRunsContext);
  const rowsReady = useRowsReady(sessionId, loading, failures !== undefined && misses !== undefined && runs !== undefined);
  const list = useListedLater(sessionId, turns, rest);
  const activeListed = useMemo(() => list.turns.some((turn) => turn.turn_id === activeTurnId), [list, activeTurnId]);
  useKeepActiveTurnVisible(listRef, rowsReady && activeListed ? activeTurnId : null);
  // [사람 입력만] — 화면 안 상태(새 설정 키 없음). 세션을 바꿔도 켠 채로 둔다(같은 눈으로 다른 세션을 훑는다).
  const [humanOnly, setHumanOnly] = useState(false);
  const listed = useMemo(() => (rowsReady ? listedTurns(list.turns, humanOnly) : NO_ROWS), [rowsReady, list, humanOnly]);
  const { filled, onScroll } = useFilledTurns(listRef, listed, activeTurnId, sessionId, seenTurns);

  const extra = (
    <>
      {activeTurn ? <SystemReminderChip turnIndex={activeTurn.turn_index} reminders={activeReminders} /> : null}
      {activeTurn ? <TurnSpikeSummary agentSpike={agentSpike} samples={spikeSamples} /> : null}
    </>
  );

  return (
    <>
      <section
        ref={flowRef}
        className="flow-pane"
        aria-label={t('session:session-detail.turn-views.prologue-aria')}
        data-region="flow"
      >
        <FlowTools turns={turns} totals={rest?.totals} loading={loading} humanOnly={humanOnly} onToggleHumanOnly={() => setHumanOnly((v) => !v)}>
          <PrologueLine prologue={prologue as never} onShowRequests={onShowRequests} />
          {old ? <AsOf view={turnsView(sessionId)} /> : null}
        </FlowTools>
        <ol ref={listRef} onScroll={onScroll} className="turn-list" id="turnList" aria-label={summaryLabel} aria-busy={!rowsReady || (list.rest !== null && !list.rest.failed) || undefined}>
          {onShowLatestTurn ? (
            <NewRowsBanner
              as="li"
              text={newTurns > 0 ? t('session:session-detail.turn-list.new-turns', { count: newTurns }) : null}
              onClick={onShowLatestTurn}
            />
          ) : null}
          {rowsReady ? null : <TurnListSkeleton />}
          <TurnList
            turns={rowsReady ? list.turns : NO_ROWS}
            activeTurnId={activeTurnId}
            failures={failures}
            misses={misses}
            humanOnly={humanOnly}
            filled={filled}
            onSelect={onMarkerClick}
            onShowRequests={onShowRequests}
          />
          {rowsReady && list.rest ? <RestOfTurns failed={list.rest.failed} onRetry={onRetryRest} /> : null}
        </ol>
        <ReadingPlace box={listRef} resetKey={`${sessionId} ${humanOnly}`} />
        <FlowHead activeTurn={activeTurn} sessionTotalTokens={sessionTotalTokens} extra={extra} />
      </section>
    </>
  );
}
