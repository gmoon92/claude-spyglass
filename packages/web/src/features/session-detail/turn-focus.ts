/**
 * features/session-detail/turn-focus.ts — 세션 상세를 열 때 고를 턴(홈 비싼 세션 → 가장 큰 턴, 4.17 AS-13).
 *
 * 책임:
 *  - largestTurnId: 턴 요약(summary.total_tokens)이 가장 큰 턴 id. 같으면 뒤(최근) 턴. 요약이 없으면 0 으로 본다.
 *  - useTurnFocus: store.turnFocus 가 'largest' 이면 턴 받기가 **한 번 시작됐다가 끝난 뒤** 그 턴을 고르고 표지를 지운다.
 *    { turnId } 이면(문서 건강 근거 턴, 주소 ?turn=) 그 턴을 고른다. 턴을 이미 받아 둔 상세(같은 세션을 다시 연 경우)면
 *    받기가 다시 일어나지 않으니 그 턴이 목록에 있으면 바로 고른다. 받기가 끝났는데 없으면(잘렸거나 지워짐) 조용히 무시한다.
 *    최근 턴만 온 동안은 받기가 끝난 것이 아니다 — 그 안에 있으면 바로 고르고, 없으면 기다린다.
 *    useSessionDetail 의 첫 렌더는 받기 전이라 loading=false·턴 0 이다 — 그때 지우면 표지가 사라진다(재현 테스트).
 *    상세는 닫으면 언마운트되고 다시 열면 새로 받으므로 "받기 시작 → 끝" 이 늘 한 번 있다.
 *    턴이 없으면 표지만 지운다 — 다음에 여는 다른 세션까지 표지가 남지 않게.
 *
 * 의존성: stores/app-store(turnFocus·setTurnFocus).
 * 호출 흐름: BrowseLayout openSessionLargestTurn(setTurnFocus('largest')) · BrowseRouteSync(?turn= → setTurnFocus({ turnId }))
 *   → SessionDetailContainer → useTurnFocus(turns, 아직 다 받지 못함, setActiveTurnId).
 */
import { useEffect, useRef } from 'react';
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

/** 표지가 가리키는 턴이 받은 턴 안에 없다 — 앞의 턴이 와야 고를 수 있다. 'largest' 는 전체를 봐야 안다. */
export function focusNeedsRest(focus: TurnFocus, turns: ReadonlyArray<TurnLike>): boolean {
  return focus === 'largest' || (focus !== null && !turns.some((t) => t.turn_id === focus.turnId));
}

/** @param loading 턴을 아직 다 받지 못했다(최근 턴만 온 때도). */
export function useTurnFocus(turns: ReadonlyArray<TurnLike>, loading: boolean, pick: (turnId: string) => void): void {
  const focus = useAppStore((s) => s.turnFocus);
  const setTurnFocus = useAppStore((s) => s.setTurnFocus);
  const sawLoading = useRef(false);
  useEffect(() => {
    if (focus === null) {
      sawLoading.current = false;
      return;
    }
    // 특정 턴 — 이미 받아 둔 목록에 있으면 바로 고른다(같은 세션을 다시 열면 받기가 다시 일어나지 않는다).
    if (typeof focus === 'object' && !focusNeedsRest(focus, turns)) {
      sawLoading.current = false;
      pick(focus.turnId);
      setTurnFocus(null);
      return;
    }
    if (loading) {
      sawLoading.current = true;
      return;
    }
    if (!sawLoading.current) return;
    sawLoading.current = false;
    const id = focus === 'largest' ? largestTurnId(turns) : null; // 특정 턴이 끝내 없으면 무시
    if (id) pick(id);
    setTurnFocus(null);
  }, [focus, loading, turns, pick, setTurnFocus]);
}
