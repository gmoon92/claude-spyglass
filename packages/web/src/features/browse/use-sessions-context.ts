/**
 * features/browse/use-sessions-context.ts — 세션 목록용 현재 컨텍스트 % 훅(ux-clarity F1).
 *
 * 책임: 사이드바에 보이는 세션들의 현재 컨텍스트 값(GET /api/sessions/context?ids=)을 한 번에 받아 두고,
 *   바뀔 수 있을 때 다시 받는다. 받기·다시 받기 규칙은 공용 훅 use-session-batch.ts 하나에 있다
 *   (목록이 바뀌면 즉시, 목록 세션의 새 proxy 요청·압축 신호가 오면 간격을 두고 한 번).
 *
 * 호출 흐름: Sidebar SessionList → useSessionsContext(ids) → SessionRow(ctx).
 *
 * @module features/browse/use-sessions-context
 */
import type { SessionContextLike } from '../../components/render/session-context';
import { SESSION_BATCH_MAX_IDS, useSessionBatch, useSessionBatchState, type SessionBatch } from './use-session-batch';

/** 서버 한 번 호출 상한(server routes/sessions-context.ts MAX_IDS 와 같다). */
export const SESSIONS_CONTEXT_MAX_IDS = SESSION_BATCH_MAX_IDS;

/**
 * 보이는 세션들의 현재 컨텍스트 값(id → 값). 값이 없는 세션은 맵에 없다.
 *
 * @param ids 목록 순서의 세션 id(앞에서 SESSIONS_CONTEXT_MAX_IDS 개만 받는다).
 */
export function useSessionsContext(ids: readonly string[]): Record<string, SessionContextLike> {
  return useSessionBatch<SessionContextLike>('/api/sessions/context', ids);
}

/** 같은 값 + 첫 답을 기다리는 중인지 — 컨텍스트 순 정렬이 값 없이 한 번 줄 세웠다가 뒤집지 않게. */
export function useSessionsContextState(ids: readonly string[]): SessionBatch<SessionContextLike> {
  return useSessionBatchState<SessionContextLike>('/api/sessions/context', ids);
}
