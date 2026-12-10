/**
 * features/browse/use-sessions-activity.ts — 세션 목록용 한 일 요약 훅(4.17 F08, ADR-007).
 *
 * 책임: 사이드바에 보이는 세션들의 한 일 요약(GET /api/sessions/activity?ids=)을 한 번에 받아 둔다.
 *   받기·다시 받기 규칙은 공용 훅 use-session-batch.ts 하나(목록이 바뀌면 즉시, 목록 세션의 새 요청이 오면 한 주기 뒤).
 *
 * 호출 흐름: Sidebar SessionList → useSessionsActivity(ids) → SessionRow(activity).
 *
 * @module features/browse/use-sessions-activity
 */
import type { SessionActivityLike } from '../../components/render/SessionRow';
import { useSessionBatch } from './use-session-batch';

/** 보이는 세션들의 한 일 요약(id → 값). 기록이 없는 세션은 맵에 없다. */
export function useSessionsActivity(ids: readonly string[]): Record<string, SessionActivityLike> {
  return useSessionBatch<SessionActivityLike>('/api/sessions/activity', ids);
}
