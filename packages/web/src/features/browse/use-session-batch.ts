/**
 * features/browse/use-session-batch.ts — 사이드바에 보이는 세션들의 값을 id 묶음으로 한 번에 받는 공용 훅.
 *
 * 책임: GET <endpoint>?ids=a,b,c 를 한 번에 받아 두고, 바뀔 수 있을 때 다시 받는다.
 *   - 목록(id 묶음)이 바뀔 때 즉시.
 *   - 목록 세션의 새 proxy 요청(sse-store proxyFeed) 또는 압축 시작 신호(compactSignals).
 *     신호가 오면 SESSION_BATCH_REFRESH_MS 뒤 한 번 받는다. 그동안 온 신호는 같은 한 번에 모은다.
 *     타이머를 신호마다 다시 걸지 않는다 — 여러 세션이 동시에 돌면 신호가 주기보다 촘촘해 영영 안 받게 된다.
 *
 * 쓰는 곳: use-sessions-context(컨텍스트 % 칩, ux-clarity F1) · use-sessions-activity(한 일 요약, 4.17 F08).
 * 의존성: stores/sse-store(proxyFeed·compactSignals).
 *
 * @module features/browse/use-session-batch
 */
import { useEffect, useRef, useState } from 'react';
import { useSSEStore, type SSEStoreState } from '../../stores/sse-store';

/** 다시 받기 주기(ms). 스트리밍 중 요청이 이어지므로 모아서 받는다. */
export const SESSION_BATCH_REFRESH_MS = 2_000;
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

/**
 * 보이는 세션들의 값(id → 값). 서버가 값을 주지 않은 세션은 맵에 없다.
 *
 * @param endpoint 예: '/api/sessions/context'
 * @param ids 목록 순서의 세션 id(앞에서 SESSION_BATCH_MAX_IDS 개만 받는다).
 */
export function useSessionBatch<T>(endpoint: string, ids: readonly string[]): Record<string, T> {
  const idsKey = ids.slice(0, SESSION_BATCH_MAX_IDS).join(',');
  const [state, setState] = useState<{ key: string; map: Record<string, T> }>({ key: '', map: {} });

  const idSetRef = useRef<{ key: string; set: Set<string> }>({ key: '', set: new Set() });
  if (idSetRef.current.key !== idsKey) idSetRef.current = { key: idsKey, set: new Set(idsKey ? idsKey.split(',') : []) };
  const changeKey = useSSEStore((s) => (idsKey ? changeKeyOf(s, idSetRef.current.set) : ''));

  // 목록이 바뀌면 즉시 받고, 그 시점 신호 값을 기준으로 삼는다.
  const baseRef = useRef<{ idsKey: string; key: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!idsKey) return;
    baseRef.current = { idsKey, key: changeKey };
    const controller = new AbortController();
    void fetchBatch<T>(endpoint, idsKey, controller.signal).then((map) => {
      if (map && !controller.signal.aborted) setState({ key: idsKey, map });
    });
    return () => {
      controller.abort();
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
    // changeKey 는 기준값 기록용 — 목록이 바뀔 때만 이 effect 를 돈다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, idsKey]);

  // 신호가 바뀌면 한 주기 뒤 한 번 받는다(이미 걸린 타이머가 있으면 그 한 번에 모은다).
  useEffect(() => {
    const base = baseRef.current;
    if (!idsKey || !base || base.idsKey !== idsKey || base.key === changeKey) return;
    base.key = changeKey;
    if (timerRef.current) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const key = idsKey;
      void fetchBatch<T>(endpoint, key, new AbortController().signal).then((map) => {
        if (map && baseRef.current?.idsKey === key) setState({ key, map });
      });
    }, SESSION_BATCH_REFRESH_MS);
  }, [endpoint, idsKey, changeKey]);

  return idsKey && state.key === idsKey ? state.map : (EMPTY as Record<string, T>);
}

const EMPTY: Record<string, never> = {};
