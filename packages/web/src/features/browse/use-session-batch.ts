/**
 * features/browse/use-session-batch.ts — 사이드바에 보이는 세션들의 값을 id 묶음으로 한 번에 받는 공용 훅.
 *
 * 책임: GET <endpoint>?ids=a,b,c 를 한 번에 받아 두고, 바뀔 수 있을 때 다시 받는다.
 *   - 목록(id 묶음)이 바뀔 때 즉시.
 *   - 목록 세션의 새 proxy 요청(sse-store proxyFeed) 또는 압축 시작 신호(compactSignals).
 *     간격은 lib/live-pace 가 정한다(그동안 온 신호는 한 번에 모은다).
 *
 * 쓰는 곳: use-sessions-context(컨텍스트 % 칩, ux-clarity F1) · use-sessions-activity(한 일 요약, 4.17 F08).
 * 의존성: stores/sse-store(proxyFeed·compactSignals), lib/live-pace.
 *
 * @module features/browse/use-session-batch
 */
import { useEffect, useRef } from 'react';
import { useLivePace } from '../../lib/live-pace';
import { useSSEStore, type SSEStoreState } from '../../stores/sse-store';
import { useKept, viewKey } from '../../stores/view-store';

/** 서버 한 번 호출 상한(server routes/sessions-context.ts·sessions-activity.ts MAX_IDS 와 같다). */
export const SESSION_BATCH_MAX_IDS = 100;

async function fetchBatch<T>(endpoint: string, ids: string, signal: AbortSignal): Promise<Record<string, T> | null> {
  try {
    const res = await fetch(`${endpoint}?ids=${encodeURIComponent(ids)}`, { signal });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: unknown };
    return json.data && typeof json.data === 'object' ? (json.data as Record<string, T>) : null;
  } catch {
    return null; // abort·네트워크 오류 — 이전 값 유지
  }
}

/** 목록 세션의 최신 proxy id + 압축 신호 합 — 이 값이 바뀌면 다시 받는다. */
function changeKeyOf(s: Pick<SSEStoreState, 'proxyFeed' | 'compactSignals'>, idSet: ReadonlySet<string>): string {
  const hit = s.proxyFeed.find((p) => idSet.has(String((p as { session_id?: unknown }).session_id ?? '')));
  let compacts = 0;
  for (const id of idSet) compacts += s.compactSignals[id] ?? 0;
  return `${hit ? String(hit.id) : ''}|${compacts}`;
}

export interface SessionBatch<T> {
  /** id → 값. 서버가 값을 주지 않은 세션은 맵에 없다. */
  map: Record<string, T>;
  /** 한 번도 답을 받지 못했다(실패도 답이다) — 이 값으로 줄을 세우는 화면이 순서를 정하기 전에 기다린다. */
  pending: boolean;
}

/**
 * 보이는 세션들의 값과 첫 답을 기다리는 중인지.
 *
 * @param endpoint 예: '/api/sessions/context'
 * @param ids 목록 순서의 세션 id(앞에서 SESSION_BATCH_MAX_IDS 개만 받는다).
 */
export function useSessionBatchState<T>(endpoint: string, ids: readonly string[]): SessionBatch<T> {
  const idsKey = ids.slice(0, SESSION_BATCH_MAX_IDS).join(',');
  const [map, putMap] = useKept<Record<string, T>>(viewKey(endpoint));

  const idSetRef = useRef<{ key: string; set: Set<string> }>({ key: '', set: new Set() });
  if (idSetRef.current.key !== idsKey) idSetRef.current = { key: idsKey, set: new Set(idsKey ? idsKey.split(',') : []) };
  const changeKey = useSSEStore((s) => (idsKey ? changeKeyOf(s, idSetRef.current.set) : ''));

  // 목록이 바뀌면 즉시, 목록 세션에 새 기록이 오면 간격을 두고(tick) 받는다.
  const { tick, begin } = useLivePace(changeKey, idsKey);
  useEffect(() => {
    if (!idsKey) return undefined;
    const controller = new AbortController();
    const answered = begin(controller.signal);
    void fetchBatch<T>(endpoint, idsKey, controller.signal).then((next) => {
      answered();
      if (!controller.signal.aborted) putMap(next); // null(실패)이면 보던 값을 둔다(useKept)
    });
    return () => controller.abort();
  }, [endpoint, idsKey, begin, tick, putMap]);

  // 값은 세션 id 마다 하나라 목록이 바뀌어도 맞다 — 새 세션이 하나 생길 때마다 모든 행의 칩이 꺼졌다 켜지지 않게 그대로 둔다.
  return { map: idsKey && map ? map : (EMPTY as Record<string, T>), pending: idsKey !== '' && map === undefined };
}

/** 값만 쓰는 곳용. */
export function useSessionBatch<T>(endpoint: string, ids: readonly string[]): Record<string, T> {
  return useSessionBatchState<T>(endpoint, ids).map;
}

const EMPTY: Record<string, never> = {};
