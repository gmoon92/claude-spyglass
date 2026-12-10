/**
 * features/session-detail/turn-focus.ts — 세션 상세를 열 때 고를 턴(홈 비싼 세션 → 가장 큰 턴, 4.17 AS-13).
 *
 * 책임:
 *  - largestTurnId: 턴 요약(summary.total_tokens)이 가장 큰 턴 id. 같으면 뒤(최근) 턴. 요약이 없으면 0 으로 본다.
 *  - useTurnFocus: store.turnFocus 가 'largest' 이면 턴 받기가 **한 번 시작됐다가 끝난 뒤** 그 턴을 고르고 표지를 지운다.
 *    useSessionDetail 의 첫 렌더는 받기 전이라 loading=false·턴 0 이다 — 그때 지우면 표지가 사라진다(재현 테스트).
 *    상세는 닫으면 언마운트되고 다시 열면 새로 받으므로 "받기 시작 → 끝" 이 늘 한 번 있다.
 *    턴이 없으면 표지만 지운다 — 다음에 여는 다른 세션까지 표지가 남지 않게.
 *
 * 의존성: stores/app-store(turnFocus·setTurnFocus).
 * 호출 흐름: BrowseLayout openSessionLargestTurn(setTurnFocus) → SessionDetailContainer → useTurnFocus(turns, loading, setActiveTurnId).
 */
import { useEffect, useRef } from 'react';
import { useAppStore } from '../../stores/app-store';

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

export function useTurnFocus(turns: ReadonlyArray<TurnLike>, loading: boolean, pick: (turnId: string) => void): void {
  const focus = useAppStore((s) => s.turnFocus);
  const setTurnFocus = useAppStore((s) => s.setTurnFocus);
  const sawLoading = useRef(false);
  useEffect(() => {
    if (focus !== 'largest') {
      sawLoading.current = false;
      return;
    }
    if (loading) {
      sawLoading.current = true;
      return;
    }
    if (!sawLoading.current) return;
    sawLoading.current = false;
    const id = largestTurnId(turns);
    if (id) pick(id);
    setTurnFocus(null);
  }, [focus, loading, turns, pick, setTurnFocus]);
}
