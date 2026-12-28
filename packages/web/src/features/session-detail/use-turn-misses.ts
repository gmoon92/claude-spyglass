/**
 * features/session-detail/use-turn-misses.ts — 흐름 목록이 턴마다 규칙 놓침을 그리도록 읽는다 (5.2 S20)
 *
 * 규칙(기획 home-session-review D8 — 가짜 0 금지):
 *  - 놓침이 있는 턴만 키가 있다. 키가 없는 턴은 아무것도 그리지 않는다(「놓침 0」 없음).
 *  - judged_to 뒤에 시작한 턴은 「판정 전」 이다 — 놓침이 없다는 뜻이 아니다. judged_to 가 null 이면 모든 턴이 판정 전.
 *  - 못 읽었거나(옛 서버 404·오류) 아직 읽는 중이면 null — 놓침도 판정 전도 그리지 않는다.
 *  - 서버가 계산 중(202)이면 null 인 채로, 지난 값(stale)이면 그 값을 보이며 다시 읽는다. COMPUTING_GIVE_UP_MS 를 넘으면 멈춘다.
 *
 * 호출 흐름: FlowPane → useTurnMisses(sessionId) → fetchSessionMisses(lib/session-misses-api) → TurnList
 */
import { useScreenEffect } from '../../lib/screen-visible';
import { COMPUTING_GIVE_UP_MS } from '../../lib/docs-health-api';
import { useKept, viewKey } from '../../stores/view-store';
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

/**
 * 세션이 바뀔 때마다 신선한 값을 받을 때까지 읽는다. 세션이 없으면 읽지 않는다. 이전 세션 요청은 취소한다.
 * 첫 답을 기다리는 동안은 undefined, 답은 왔지만 값이 없으면(계산 중·실패) null.
 */
export function useTurnMisses(sessionId: string | null | undefined): TurnMisses | null | undefined {
  const [data, putData] = useKept<TurnMisses>(viewKey('turn-misses', sessionId));
  useScreenEffect(() => {
    if (!sessionId) return;
    const ctrl = new AbortController();
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async (): Promise<void> => {
      const read = await fetchSessionMisses(sessionId, ctrl.signal);
      if (ctrl.signal.aborted) return;
      putData(read.kind === 'ready' ? { byTurn: missesByTurn(read.data), judgedTo: read.data.judged_to } : null);
      if (read.kind === 'unavailable' || read.kind === 'unreadable') return;
      if (read.retryAfterMs !== undefined && Date.now() - started < COMPUTING_GIVE_UP_MS) timer = setTimeout(() => void load(), read.retryAfterMs);
    };
    void load();
    return () => { ctrl.abort(); clearTimeout(timer); };
  }, [sessionId, putData]);
  return data;
}
