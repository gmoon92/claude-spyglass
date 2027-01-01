/**
 * features/session-detail/use-session-detail.ts — 세션 상세 turns 로드 + 파생 훅 (P3-07 데이터 배선)
 *
 * 원본 부수효과: assets/js/session-detail/index.js#loadSessionDetail(turns fetch, :87-98) +
 *   assets/js/session-detail/turn-views.js#renderTurnCards 의 *명령형 파생*(turn-views.js:918-941):
 *     - 활성 턴 결정: 명시 activeTurnId 가 현재 turns 안에 있으면 유지, 없으면 최신 턴(turn_index 최대).
 *     - activeReminders: computeNewRemindersByTurn(turns).get(activeTurn.turn_id).
 *     - agentSpike: activeTurn.agent_spike (allRequests 인덱스는 본 데이터 배선 범위 밖 — turn 폴백 사용).
 *     - spikeSamples: agentSpike.samples → tool_calls 토큰 시계열 폴백(turn-views.js:934-940).
 *
 * 이식 형태(detail-view.ts#useSessionLoad 패턴 동형):
 *   - turns fetch 는 fetchSessionTurns(colocated) — 떠나도 끝까지 받아 두고, 다른 세션을 열면 앞의 것을 끊는다(latestRead).
 *   - 활성 턴은 컨테이너 로컬 state(useState) — 칩/마커 클릭 시 setActiveTurnId(원본 setActiveTurnId 대응).
 *   - 파생값(activeTurn/activeReminders/agentSpike/spikeSamples)은 useMemo 로 turns·activeTurnId 에서 계산.
 *
 * 비책임: anomaly 단건 fetch(헤더 뱃지)는 detail-view.ts#useSessionLoad 가 별도 소유 — 본 훅은 turns 만.
 *
 * @module features/session-detail/use-session-detail
 * @see packages/web/assets/js/session-detail/turn-views.js#renderTurnCards (원본 파생, :918-941)
 * @see packages/web/src/features/session-detail/detail-view.ts (useSessionLoad — AbortController 패턴)
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mergeChangedTurns } from '../../../../types/src/changed-turns';
import { useScreenEffect } from '../../lib/screen-visible';
import { computeNewRemindersByTurn, type ReminderTurn } from '../../lib/system-reminder';
import { fetchSessionTurns, fetchTurnPayloads, type SessionTurnsResult, type TurnRow, type TurnTotals, type PrologueRow } from './turns-fetcher';
import { latestRead } from '../../lib/latest-read';
import { sameJson } from '../../lib/same-json';
import { useLivePace } from '../../lib/live-pace';
import { useAppStore, type TurnFocus } from '../../stores/app-store';
import { useSSEStore } from '../../stores/sse-store';
import { putView, readView, useKept, viewKey } from '../../stores/view-store';

/** useSessionDetail 반환 — DetailView 가 필요한 props 묶음. */
export interface UseSessionDetailResult {
  /** turns 본문(turn_index 내림차순 — 서버 응답 순서 그대로). */
  turns: TurnRow[];
  /** 프롤로그 행(turn_id NULL). */
  prologue: PrologueRow[];
  /** 현재 활성 턴 ID(없으면 null). */
  activeTurnId: string | null;
  /** 칩/마커 클릭 등에서 활성 턴 전환(원본 setActiveTurnId 대응). */
  setActiveTurnId: (turnId: string | null) => void;
  /** 흐름 탭을 내려 읽는 중(true)이면 새 턴이 와도 보던 턴에 머문다. */
  holdTurn: (reading: boolean) => void;
  /** 내려 읽기 시작한 뒤에 온 턴 수. 읽는 중이 아니면 0. */
  newTurns: number;
  /** 활성 턴 객체(turns 에서 activeTurnId 로 탐색). */
  activeTurn: TurnRow | null;
  /** 활성 턴 신규 reminder 본문(computeNewRemindersByTurn). */
  activeReminders: string[];
  /** 활성 턴 agent_spike(turn 폴백). */
  agentSpike: unknown;
  /** spike sparkline 샘플(자식 토큰 시계열). */
  spikeSamples: number[];
  /** turns 도착 전 로딩 표시(첫 fetch 미완료). */
  loading: boolean;
  /** 첫 조회를 불러오지 못함(실제 0건과 구분 — ops #15·#16). 다음 성공 조회에서 내려간다. */
  loadFailed: boolean;
  /** 최근 턴만 왔고 앞의 턴을 채우는 중이다. null 이면 turns 가 전부다. */
  rest: RestTurns | null;
  /** 보이는 턴이 지난번에 받은 값이다(다시 연 뒤 새 응답 전) — 센 시각을 적는다. */
  old: boolean;
  /** 가장 나중에 온 답을 물을 때 달려 있던 턴 고르기 표지 — 지금 표지와 다르면 그 답은 표지보다 먼저 물은 것이다. */
  askedFocus: TurnFocus;
}

/** 아직 오지 않은 앞의 턴. */
export interface RestTurns {
  /** 세션 전체로 센 수 — 받은 턴을 세어 보이지 않는다. */
  totals: TurnTotals;
  /** 채우지 못했다. 다시 읽어 다 채울 때까지 그대로다. */
  failed: boolean;
}

/**
 * 최신 턴(turn_index 최대) 1개를 활성 기본값으로 — turn-views.js:923-925 동작 복제.
 *   명시 activeTurnId 가 현재 turns 안에 있으면 유지, 아니면 최신 턴으로 폴백.
 */
function resolveActiveTurnId(turns: TurnRow[], current: string | null): string | null {
  const ids = new Set(turns.map((t) => t.turn_id));
  if (current && ids.has(current)) return current;
  if (turns.length === 0) return null;
  const latest = turns.slice().sort((a, b) => b.turn_index - a.turn_index)[0];
  return latest ? latest.turn_id : null;
}

/** 한 행(prompt/tool_call/response)에 payload 가 채워져 있는지. */
function rowHasPayload(r: unknown): boolean {
  return !!r && (r as { payload?: unknown }).payload != null;
}

/** turn 의 어느 행이라도 payload 를 가졌는지(on-demand 로드 필요 판정). */
function turnHasPayload(turn: TurnRow | null | undefined): boolean {
  if (!turn) return false;
  const t = turn as { prompt?: unknown; tool_calls?: unknown[]; responses?: unknown[] };
  if (rowHasPayload(t.prompt)) return true;
  if (Array.isArray(t.tool_calls) && t.tool_calls.some(rowHasPayload)) return true;
  if (Array.isArray(t.responses) && t.responses.some(rowHasPayload)) return true;
  return false;
}

/** 행 배열에 id→payload 맵을 적용(가진 id 만 payload 채움). 불변 갱신. */
function applyPayloads<T extends { id?: string }>(rows: T[] | undefined, byId: Map<string, string | null>): T[] | undefined {
  if (!Array.isArray(rows)) return rows;
  return rows.map((r) => (r.id != null && byId.has(r.id) ? { ...r, payload: byId.get(r.id) ?? null } : r));
}

/** 특정 turn 에 배치 payload(id→payload)를 병합한다(다른 turn 은 그대로). */
function mergeTurnPayloads(turns: TurnRow[], turnId: string, byId: Map<string, string | null>): TurnRow[] {
  return turns.map((turn) => {
    if (turn.turn_id !== turnId) return turn;
    const t = turn as TurnRow & { prompt?: { id?: string } | null; tool_calls?: { id?: string }[]; responses?: { id?: string }[] };
    const prompt = t.prompt && t.prompt.id != null && byId.has(t.prompt.id)
      ? { ...t.prompt, payload: byId.get(t.prompt.id) ?? null }
      : t.prompt;
    return { ...t, prompt, tool_calls: applyPayloads(t.tool_calls, byId), responses: applyPayloads(t.responses, byId) } as TurnRow;
  });
}

/**
 * 새 turns(payload 없음, 라이브 재fetch)에 이전 turns 의 행 payload 를 id 기준 보존 병합.
 *   라이브 갱신 시 이미 on-demand 로 로드된 활성 turn 의 펼침 본문이 깜빡이지 않게 한다.
 */
function carryPayloads(next: TurnRow[], prev: TurnRow[]): TurnRow[] {
  const byId = new Map<string, string | null>();
  const collect = (turn: TurnRow): void => {
    const t = turn as { prompt?: { id?: string; payload?: string | null } | null; tool_calls?: { id?: string; payload?: string | null }[]; responses?: { id?: string; payload?: string | null }[] };
    const add = (r?: { id?: string; payload?: string | null } | null): void => { if (r && r.id != null && r.payload != null) byId.set(r.id, r.payload); };
    add(t.prompt);
    (t.tool_calls ?? []).forEach(add);
    (t.responses ?? []).forEach(add);
  };
  prev.forEach(collect);
  if (byId.size === 0) return next;
  return next.map((turn) => {
    const t = turn as TurnRow & { prompt?: { id?: string } | null; tool_calls?: { id?: string }[]; responses?: { id?: string }[] };
    const prompt = t.prompt && t.prompt.id != null && byId.has(t.prompt.id)
      ? { ...t.prompt, payload: byId.get(t.prompt.id) ?? null }
      : t.prompt;
    return { ...t, prompt, tool_calls: applyPayloads(t.tool_calls, byId), responses: applyPayloads(t.responses, byId) } as TurnRow;
  });
}

/** 한 세션에서 받은 턴. */
interface HeldTurns {
  turns: TurnRow[];
  prologue: PrologueRow[];
  /** 서버가 준 판 번호 — 다음에는 이 뒤에 바뀐 턴만 받는다. */
  version?: string;
  /** 있으면 최근 턴만 가진 것이다. 이때는 바뀐 턴만 묻지 않고 전체를 받는다. */
  totals?: TurnTotals;
}
/** 처음 여는 세션에서 먼저 받는 턴 수 — 수천 턴을 다 받기 전에 첫 글이 보이게 한다. */
const RECENT_TURNS = 50;
/** 화면 저장소 열쇠. */
export const turnsView = (sessionId: string | null | undefined): string => viewKey('session-turns', sessionId);
/** 내용이 그대로인 턴은 앞 객체를 돌려준다 — 새 기록 하나에 수천 줄을 모두 다시 그리지 않게 한다(TurnRow 의 memo). */
function reuseSameTurns(next: TurnRow[], prev: TurnRow[]): TurnRow[] {
  const byId = new Map(prev.map((turn) => [turn.turn_id, turn]));
  return next.map((turn) => {
    const old = byId.get(turn.turn_id);
    return old && sameJson(old, turn) ? old : turn;
  });
}
/** 새로 받은 턴에, 저장된 턴이 이미 읽어 둔 본문을 옮겨 담는다. */
function mergeKept(view: string, turns: TurnRow[]): TurnRow[] {
  const kept = readView(view)?.value as HeldTurns | undefined;
  return kept ? reuseSameTurns(carryPayloads(turns, kept.turns), kept.turns) : turns;
}
/** 전체를 가졌으면 그것. 최근 턴만 가졌거나 처음이면 undefined. */
function wholeTurns(view: string): HeldTurns | undefined {
  const kept = readView(view)?.value as HeldTurns | undefined;
  return kept?.totals ? undefined : kept;
}
/** 최근 턴만 가지고 있다. 아무 턴도 없으면 채울 앞의 턴도 없다. */
const holdsRecentOnly = (view: string): boolean => (readView(view)?.value as HeldTurns | null | undefined)?.totals !== undefined;
/**
 * 턴을 읽는다. 전체를 가졌으면 그 뒤에 바뀐 턴만 묻고, 아니면 최근 턴을 먼저 받아 보인 뒤 전체를 받는다.
 * base 는 물을 때 가진 것 — 답은 여기에 맞춰 온다. focus 는 물을 때 달려 있던 턴 고르기 표지다.
 */
interface TurnsAnswer { base: HeldTurns | undefined; result: SessionTurnsResult; focus: TurnFocus }
async function readTurns(view: string, sessionId: string, signal: AbortSignal, restart?: () => void): Promise<TurnsAnswer | null> {
  const base = wholeTurns(view);
  let focus = useAppStore.getState().turnFocus;
  if (!base) {
    const recent = await fetchSessionTurns(sessionId, signal, { includePayload: false, limit: RECENT_TURNS });
    if (recent.failed) return null;
    if (!recent.totals) return { base, result: recent, focus };
    // 묻는 사이 다른 읽기가 전체를 받아 두었으면 덮지 않는다.
    if (!wholeTurns(view)) putView(view, { turns: mergeKept(view, recent.turns), prologue: recent.prologue, totals: recent.totals } satisfies HeldTurns);
    restart?.();
    focus = useAppStore.getState().turnFocus;
  }
  const result = await fetchSessionTurns(sessionId, signal, { includePayload: false, sinceVersion: base?.version });
  return result.failed ? null : { base, result, focus };
}
/**
 * 다시 읽는다. 앞의 턴을 채우는 중이면 그 받기를 이어 쓰고(큰 세션 25MB 를 처음부터 또 받지 않게), 그사이 바뀐 턴만 더 묻는다.
 */
async function rereadTurns(view: string, sessionId: string, signal: AbortSignal): Promise<TurnsAnswer | null> {
  if (!wholeTurns(view)) {
    const filled = await latestRead('session-turns', sessionId, (own, restart) => readTurns(view, sessionId, own, restart));
    if (!filled) return null;
    putView(view, applyAnswer(view, filled));
  }
  return readTurns(view, sessionId, signal);
}
/** 답을 가진 턴에 합친다. 결과는 전체를 받은 것과 같고, 바뀌지 않은 턴은 앞 객체 그대로다. */
function applyAnswer(view: string, { base, result }: TurnsAnswer): HeldTurns {
  const { prologue, version } = result;
  const kept = readView(view)?.value as HeldTurns | undefined;
  if (kept && version !== undefined && kept.version === version) return kept;
  if (!result.partial || !base) return { turns: mergeKept(view, result.turns), prologue, version };
  // 묻는 사이 본문만 더해졌으면 그 턴을 쓴다. 다른 답이 먼저 왔으면 물을 때 가진 것에 합친다.
  if (kept?.version === base.version) return { turns: replaceTurns(kept!.turns, result), prologue, version };
  return { turns: mergeKept(view, replaceTurns(base.turns, result)), prologue, version };
}
function replaceTurns(held: TurnRow[], { turns: changed, removed = [] }: SessionTurnsResult): TurnRow[] {
  const ids = new Set(changed.map((turn) => turn.turn_id));
  return mergeChangedTurns(held, carryPayloads(changed, held.filter((turn) => ids.has(turn.turn_id))), removed);
}
// 받기 전의 빈 값 — 렌더마다 새 배열이면 turns 를 보는 파생이 매번 다시 돈다.
const NO_TURNS: TurnRow[] = [];
const NO_PROLOGUE: PrologueRow[] = [];

/**
 * useSessionDetail — 선택 세션의 turns 를 로드하고 활성 턴·파생 메타를 제공.
 *  - sessionId 변경 시 직전 fetch abort + 활성 턴 초기화(원본 loadSessionDetail 의 상태 리셋).
 *  - 활성 턴은 turns 도착 후 최신 턴으로 기본 선택(원본 turn-views.js:923-925).
 *
 * @param sessionId 현재 선택 세션(falsy 면 빈 상태).
 */
export function useSessionDetail(sessionId: string | null | undefined): UseSessionDetailResult {
  // 받은 값에 세션 id 를 함께 둔다 — 다른 세션을 누르면 새 응답이 올 때까지 앞 세션의 턴이 새 제목 아래 남던 결함(5.3.2).
  // 5.3.2: 값은 화면 저장소에 세션마다 둔다 — 한 번 본 세션을 다시 열면 지난 턴이 바로 보이고, 새 응답이 오면 바뀐다.
  const view = turnsView(sessionId);
  const [held, putHeld] = useKept<HeldTurns>(view);
  const turns = held?.turns ?? NO_TURNS;
  const prologue = held?.prologue ?? NO_PROLOGUE;
  const loadFailed = !!sessionId && held === null;
  const loading = !!sessionId && held === undefined;
  // 이번에 연 뒤 새로 받은 세션 — 아직이면 보이는 턴은 지난 값이라 시각을 적는다.
  const [fresh, setFresh] = useState<{ sessionId: string; focus: TurnFocus } | null>(null);
  const markFresh = useCallback((id: string, { focus }: TurnsAnswer) => {
    setFresh((cur) => (cur?.sessionId === id && cur.focus === focus ? cur : { sessionId: id, focus }));
  }, []);
  // 앞의 턴을 채우지 못한 세션. 다시 읽는 동안에도 지우지 않는다 — 읽던 목록이 불러오는 중으로 바뀌었다 돌아오지 않게.
  const [unfilledId, setUnfilledId] = useState<string | null>(null);
  const totals = held?.totals;
  const unfilled = unfilledId === sessionId;
  const rest = useMemo<RestTurns | null>(() => (totals ? { totals, failed: unfilled } : null), [totals, unfilled]);
  // 명시 활성 턴(사용자 칩/마커 클릭). null 이면 최신 턴 자동 폴백(resolveActiveTurnId).
  const [explicitTurnId, setExplicitTurnId] = useState<string | null>(null);
  // 흐름 탭을 내려 읽는 동안 머무는 턴(holdTurn).
  const [readingAt, setReadingAt] = useState<{ sessionId: string; turnId: string; latest: number } | null>(null);

  const feed = useSSEStore((s) => s.feed);
  // SSE 재연결 신호(ops #14) — 끊긴 동안의 턴을 다시 읽는다(아래 라이브 재fetch 의존성).
  const resyncs = useSSEStore((s) => s.resyncs);
  // 현재 세션 head(최신) feed 이벤트 id — 새 요청 prepend 시 변함(라이브 신호).
  const liveSignal = useMemo(() => {
    if (!sessionId) return '';
    const head = feed.find((r) => (r as { session_id?: string }).session_id === sessionId);
    return head ? String((head as { id?: unknown }).id ?? '') : '';
  }, [feed, sessionId]);
  const { tick, begin } = useLivePace(liveSignal, sessionId ?? '');

  useEffect(() => {
    // 세션 전환 시 이전 세션 잔재 제거(원본 loadSessionDetail clearExpandedTurnIds/setSearchQuery 대응).
    setExplicitTurnId(null);
    setReadingAt(null);
    setUnfilledId(null);
    if (!sessionId) return;
    const left = new AbortController();
    const answered = begin(left.signal);
    void (async () => {
      // turns-payload-lazy-load: payload BLOB 없이 즉시 받아 렌더한다(세션 전환 cold I/O 회피).
      //   스파인은 payload 불요(비활성 turn=마커만), 활성 turn 행/펼침은 preview/tool_detail 폴백으로
      //   기능적으로 렌더된다. payload 는 활성 turn 으로 전환될 때만 on-demand 로 채운다(아래 effect) —
      //   세션 전체를 background 로 당기던 낭비 제거. 본 turn 만 로드하므로 세션 크기와 무관하게 일정.
      const fast = await latestRead('session-turns', sessionId, (signal, restart) => readTurns(view, sessionId, signal, restart));
      answered();
      if (fast) putHeld(applyAnswer(view, fast));
      if (left.signal.aborted) return; // 떠난 뒤에 온 답은 다음에 열 때를 위해 두기만 한다
      if (fast) markFresh(sessionId, fast);
      else {
        putHeld(null); // 보던 턴이 있으면 그대로 두고, 처음이면 실패로 보인다
        if (holdsRecentOnly(view)) setUnfilledId(sessionId);
      }
    })();
    return () => left.abort();
  }, [sessionId, begin, view, putHeld, markFresh]);

  // ── SSE 라이브 갱신(레거시 refreshDetailSession 등가, React 포트 미이식분 복원) ──
  //   진행 중 세션 상세를 보는 동안 새 요청이 SSE 로 도착하면(sse-store.feed 에 prepend), 그 세션의
  //   turns 를 간격을 두고(lib/live-pace) 재fetch 해 턴 스파인·로그·파생 차트(ContextChart/도넛)가 라이브로 갱신되게 한다.
  //   turns 자체를 SSE 로 패치하는 채널은 없으므로(turns 는 단건 fetch SSoT), 재fetch 가 정공법이다.
  //   새 turns 배열은 useMemo([turns])/React.memo(TurnLine) 를 정상 무효화한다.
  // 세션 진입/전환 run 은 초기 fetch effect 가 담당하므로 라이브 재fetch 를 건너뛰고, 같은 세션에서
  //   tick(새 요청)·resyncs(재연결)가 변할 때만 재fetch 한다(초기 중복 fetch 방지).
  const liveSessionRef = useRef<string | null | undefined>(undefined);
  useScreenEffect(() => {
    if (!sessionId) {
      liveSessionRef.current = sessionId;
      return;
    }
    if (liveSessionRef.current !== sessionId) {
      liveSessionRef.current = sessionId; // 세션 진입/전환 — 초기 fetch effect 가 처리. skip.
      return;
    }
    const ctrl = new AbortController();
    const answered = begin(ctrl.signal);
    // 라이브 재fetch 도 payload=0(낭비 회피). 이미 on-demand 로 로드된 활성 turn 의 payload 는
    //   carryPayloads 로 보존 병합해 펼침 본문이 깜빡이지 않게 한다 — 빠진 turn 은 on-demand effect 가 채움.
    void rereadTurns(view, sessionId, ctrl.signal).then((answer) => {
      answered();
      // 실패면 직전 턴을 그대로 둔다 — 빈 결과로 덮으면 상세 화면이 통째로 비었다(ops #16).
      if (ctrl.signal.aborted) return;
      if (!answer) {
        if (holdsRecentOnly(view)) setUnfilledId(sessionId);
        return;
      }
      putHeld(applyAnswer(view, answer));
      markFresh(sessionId, answer);
    });
    return () => ctrl.abort();
  }, [sessionId, begin, tick, resyncs, view, putHeld, markFresh]);

  // 활성 턴 ID — 명시값 우선, 없으면 최신 턴(turn-views.js:923-925).
  //   흐름 탭을 내려 읽는 동안은 그때 보던 턴에 머문다 — 새 턴이 와도 읽던 표가 통째로 바뀌지 않는다. 맨 위로 올라오면 다시 최신 턴이다.
  const heldTurnId = readingAt && readingAt.sessionId === sessionId ? readingAt.turnId : null;
  const activeTurnId = useMemo(() => resolveActiveTurnId(turns, explicitTurnId ?? heldTurnId), [turns, explicitTurnId, heldTurnId]);
  const latest = useMemo(() => turns.reduce((max, turn) => Math.max(max, turn.turn_index), 0), [turns]);
  const newTurns = readingAt && readingAt.sessionId === sessionId ? turns.filter((turn) => turn.turn_index > readingAt.latest).length : 0;
  const shownRef = useRef({ sessionId, activeTurnId, latest });
  shownRef.current = { sessionId, activeTurnId, latest };
  const holdTurn = useCallback((reading: boolean) => setReadingAt((cur) => {
    const { sessionId: id, activeTurnId: turnId, latest: seen } = shownRef.current;
    if (!reading) return null;
    return cur?.sessionId === id || !id || !turnId ? cur : { sessionId: id, turnId, latest: seen };
  }), []);

  const activeTurn = useMemo(
    () => turns.find((t) => t.turn_id === activeTurnId) ?? null,
    [turns, activeTurnId],
  );

  // 활성 turn payload on-demand 로드 — 활성 turn 이 payload 를 아직 안 가졌으면 그 turn 의 행 payload 만
  //   배치로 가져와 병합한다. hasPayload 로 가드하므로 (1) 병합 후 재실행 시 skip 되어 루프가 없고,
  //   (2) 라이브 재fetch(payload=0)로 payload 가 비워지면 자동 재로드된다. 빈 응답이면 값을 바꾸지 않는다.
  useEffect(() => {
    if (!sessionId || !activeTurnId || !activeTurn) return;
    if (turnHasPayload(activeTurn)) return;
    const ctrl = new AbortController();
    fetchTurnPayloads(sessionId, activeTurnId, ctrl.signal)
      .then((rows) => {
        if (ctrl.signal.aborted || rows.length === 0) return;
        const byId = new Map(rows.map((r) => [r.id, r.payload]));
        const kept = readView(view);
        if (!kept) return;
        const value = kept.value as HeldTurns;
        putHeld({ ...value, turns: mergeTurnPayloads(value.turns, activeTurnId, byId) }, kept.at); // 본문을 더한 것이라 센 시각은 그대로
      })
      .catch(() => { /* silent — preview/tool_detail 폴백 유지 */ });
    return () => ctrl.abort();
  }, [sessionId, activeTurnId, activeTurn, view, putHeld]);

  // 신규 reminder by turn — computeNewRemindersByTurn(turns) (turn-views.js:929).
  const remindersByTurn = useMemo(
    () => computeNewRemindersByTurn(turns as unknown as ReminderTurn[]),
    [turns],
  );

  const activeReminders = useMemo(
    () => (activeTurn ? (remindersByTurn.get(activeTurn.turn_id) ?? []) : []),
    [activeTurn, remindersByTurn],
  );

  // agent_spike — turn 폴백(allRequests 인덱스는 데이터 배선 범위 밖, turn-views.js:933).
  const agentSpike = useMemo(
    () => (activeTurn ? ((activeTurn as { agent_spike?: unknown }).agent_spike ?? null) : null),
    [activeTurn],
  );

  // spike sparkline 샘플 — agentSpike.samples → tool_calls 토큰 시계열 폴백(turn-views.js:934-940).
  const spikeSamples = useMemo<number[]>(() => {
    if (!activeTurn) return [];
    const fromSpike = (agentSpike as { samples?: unknown } | null)?.samples;
    if (Array.isArray(fromSpike)) return fromSpike as number[];
    const toolCalls = (activeTurn as { tool_calls?: { tokens_input?: number; tokens_output?: number }[] }).tool_calls;
    return (toolCalls ?? [])
      .map((tc) => (tc.tokens_input ?? 0) + (tc.tokens_output ?? 0))
      .filter((v) => v > 0);
  }, [activeTurn, agentSpike]);

  return {
    turns,
    prologue,
    activeTurnId,
    setActiveTurnId: setExplicitTurnId,
    holdTurn,
    newTurns,
    activeTurn,
    activeReminders,
    agentSpike,
    spikeSamples,
    loading,
    loadFailed,
    rest,
    old: held != null && fresh?.sessionId !== sessionId && !(rest && !rest.failed),
    askedFocus: fresh?.focus ?? null,
  };
}
