/**
 * features/session-detail/use-turn-misses.ts — 흐름 목록이 턴마다 규칙 놓침을 그리도록 읽는다 (5.2 S20)
 *
 * 규칙(기획 home-session-review D8 — 가짜 0 금지):
 *  - 놓침이 있는 턴만 키가 있다. 키가 없는 턴은 아무것도 그리지 않는다(「놓침 0」 없음).
 *  - judged_to 뒤에 시작한 턴은 「판정 전」 이다 — 놓침이 없다는 뜻이 아니다. judged_to 가 null 이면 모든 턴이 판정 전.
 *  - 못 읽었거나(옛 서버 404·오류) 아직 읽는 중이면 null — 놓침도 판정 전도 그리지 않는다.
 *
 * 호출 흐름: FlowPane → useTurnMisses(sessionId) → fetchSessionMisses(lib/session-misses-api) → TurnList
 */
import { useEffect, useState } from 'react';
import { fetchSessionMisses, missesByTurn, type SessionMiss } from '../../lib/session-misses-api';

export interface TurnMisses {
  byTurn: ReadonlyMap<string, SessionMiss[]>;
  /** 이 시각(ms)까지 시작한 턴만 판정됐다. null = 아직 한 턴도 판정 전. */
  judgedTo: number | null;
}

/** 턴 시작 시각이 판정 범위 밖인가. 시각을 모르면 판정 전으로 단정하지 않는다. */
export function isPendingTurn(misses: TurnMisses, startedAt: unknown): boolean {
  if (misses.judgedTo === null) return true;
  return typeof startedAt === 'number' && Number.isFinite(startedAt) && startedAt > misses.judgedTo;
}

/** 세션이 바뀔 때마다 한 번 읽는다. 세션이 없으면 읽지 않는다. 이전 세션 요청은 취소한다. */
export function useTurnMisses(sessionId: string | null | undefined): TurnMisses | null {
  const [data, setData] = useState<TurnMisses | null>(null);
  useEffect(() => {
    setData(null);
    if (!sessionId) return;
    const ctrl = new AbortController();
    void fetchSessionMisses(sessionId, ctrl.signal).then((read) => {
      if (ctrl.signal.aborted || read.kind !== 'ready') return;
      setData({ byTurn: missesByTurn(read.data), judgedTo: read.data.judged_to });
    });
    return () => ctrl.abort();
  }, [sessionId]);
  return data;
}
