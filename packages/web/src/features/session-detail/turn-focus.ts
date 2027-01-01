/**
 * features/session-detail/turn-focus.ts — 세션 상세를 열 때 고를 턴(홈 비싼 세션 → 가장 큰 턴, 4.17 AS-13).
 *
 * 책임:
 *  - largestTurnId: 턴 요약(summary.total_tokens)이 가장 큰 턴 id. 같으면 뒤(최근) 턴. 요약이 없으면 0 으로 본다.
 *  - useTurnFocus: store.turnFocus 가 이 세션의 것이면 그 턴을 고르고 표지를 지운다.
 *    가장 큰 턴(largest)은 전체가 있어야 안다. 지난번에 받은 턴이 있으면 그것으로 바로 고르고, 새 답이 오면 한 번 더 본다 —
 *    그사이 온 턴이 더 클 수 있다. 특정 턴(문서 건강 근거 턴, 주소 ?turn=)은 목록에 있으면 바로 고르고,
 *    새로 다 받았는데도 없으면(잘렸거나 지워짐) 조용히 무시한다.
 *    새 답은 표지가 달린 뒤에 물은 답이다 — 그전에 물은 답에는 방금 생긴 턴이 없을 수 있다.
 *  - 다른 세션의 표지는 쓰지 않는다. 그 세션을 떠나 이 세션을 보고 있으면 지우고, 숨은 화면이면 둔다 —
 *    홈에서 누른 표지는 세션 화면이 아직 앞 세션을 든 채 숨어 있을 때 달린다(KeepScreens).
 *
 * 의존성: stores/app-store(turnFocus·setTurnFocus).
 * 호출 흐름: HomeLayout openSessionLargestTurn·openRequestTurn · BrowseRouteSync(?turn=) 가 setTurnFocus
 *   → SessionDetailContainer → useTurnFocus(세션, turns, 어디까지 받았나, setActiveTurnId).
 */
import { useEffect } from 'react';
import { useScreen } from '../../lib/screen-visible';
import { useAppStore, type TurnFocus } from '../../stores/app-store';

interface TurnLike {
  turn_id: string;
  summary?: unknown;
}

const totalOf = (t: TurnLike): number => {
  const s = t.summary as { total_tokens?: unknown } | null | undefined;
  return typeof s?.total_tokens === 'number' && Number.isFinite(s.total_tokens) ? s.total_tokens : 0;
};

export function largestTurnId(turns: ReadonlyArray<TurnLike>): string | null {
  let best: TurnLike | null = null;
  for (const t of turns) if (!best || totalOf(t) >= totalOf(best)) best = t;
  return best ? best.turn_id : null;
}

/** 이 세션의 표지가 가리키는 턴이 받은 턴 안에 없다 — 앞의 턴이 와야 고를 수 있다. 가장 큰 턴은 전체를 봐야 안다. */
export function focusNeedsRest(focus: TurnFocus, sessionId: string, turns: ReadonlyArray<TurnLike>): boolean {
  if (focus?.sessionId !== sessionId) return false;
  return 'largest' in focus || !turns.some((t) => t.turn_id === focus.turnId);
}

/** 턴을 어디까지 받았나 — 다 받지 못함(최근 턴만 왔거나 실패) · 표지가 달리기 전에 물은 전체 · 달린 뒤에 물은 전체. */
export type TurnsArrival = 'partial' | 'old' | 'fresh';

export function useTurnFocus(sessionId: string, turns: ReadonlyArray<TurnLike>, arrival: TurnsArrival, pick: (turnId: string) => void): void {
  const focus = useAppStore((s) => s.turnFocus);
  const setTurnFocus = useAppStore((s) => s.setTurnFocus);
  const { visible } = useScreen();
  useEffect(() => {
    if (focus === null) return;
    if (focus.sessionId !== sessionId) {
      if (visible) setTurnFocus(null);
      return;
    }
    if (!focusNeedsRest(focus, sessionId, turns) && 'turnId' in focus) {
      pick(focus.turnId);
      setTurnFocus(null);
      return;
    }
    if (arrival === 'partial') return;
    const id = 'largest' in focus ? largestTurnId(turns) : null;
    if (id) pick(id);
    if (arrival === 'fresh') setTurnFocus(null);
  }, [focus, sessionId, visible, arrival, turns, pick, setTurnFocus]);
}
