/**
 * features/browse/use-session-batch.ts — 사이드바에 보이는 세션들의 값을 id 묶음으로 한 번에 받는 공용 훅.
 *
 * 책임: GET <endpoint>?ids=a,b,c 를 한 번에 받아 두고, 바뀔 수 있을 때 다시 받는다.
 *   - 목록(id 묶음)이 바뀔 때 즉시.
 *   - 목록 세션의 새 proxy 요청(sse-store proxyFeed) 또는 압축 시작 신호(compactSignals).
 *   - 끊겼다 다시 이었을 때(resyncs) — 그동안의 신호는 다시 오지 않는다.
 *     간격은 lib/live-pace 가 정한다(그동안 온 신호는 한 번에 모은다).
 *
 * 쓰는 곳: use-sessions-context(컨텍스트 % 칩, ux-clarity F1) · use-sessions-activity(한 일 요약, 4.17 F08).
 * 의존성: stores/sse-store(proxyFeed·compactSignals), lib/live-pace.
 *
 * @module features/browse/use-session-batch
 */
import { useCallback, useRef, useState } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { useLivePace } from '../../lib/live-pace';
import { useSSEStore, type SSEStoreState } from '../../stores/sse-store';
import { putView, readView, useKept, viewKey } from '../../stores/view-store';

/** 서버 한 번 호출 상한(server routes/sessions-context.ts·sessions-activity.ts MAX_IDS 와 같다). */
export const SESSION_BATCH_MAX_IDS = 100;
/** 답을 기다리는 상한 — 다른 목록 조회(api/fetchers)와 같다. */
const TIMEOUT_MS = 8000;

async function fetchBatch<T>(endpoint: string, ids: string, signal: AbortSignal): Promise<Record<string, T> | null> {
  try {
    const res = await fetch(`${endpoint}?ids=${encodeURIComponent(ids)}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: unknown };
    return json.data && typeof json.data === 'object' ? (json.data as Record<string, T>) : null;
  } catch {
    return null; // abort·네트워크 오류 — 이전 값 유지
  }
}

/** 재연결 횟수 + 목록 세션의 최신 proxy id + 압축 신호 합 — 이 값이 바뀌면 다시 받는다. */
function changeKeyOf(s: Pick<SSEStoreState, 'proxyFeed' | 'compactSignals' | 'resyncs'>, idSet: ReadonlySet<string>): string {
  const hit = s.proxyFeed.find((p) => idSet.has(String((p as { session_id?: unknown }).session_id ?? '')));
  let compacts = 0;
  for (const id of idSet) compacts += s.compactSignals[id] ?? 0;
  return `${s.resyncs}|${hit ? String(hit.id) : ''}|${compacts}`;
}

/**
 * 보이는 세션들의 값(id → 값). 서버가 값을 주지 않은 세션은 맵에 없다.
 * 앞에서 SESSION_BATCH_MAX_IDS 개는 신호가 올 때마다 다시 받는다. 그 뒤(펼친 옛 세션)는 한 묶음씩 이어서 한 번 받고,
 * 그 뒤로는 새 기록이 온 세션만 다시 받는다.
 *
 * @param endpoint 예: '/api/sessions/context'
 * @param ids 목록 순서의 세션 id.
 */
export function useSessionBatch<T>(endpoint: string, ids: readonly string[]): Record<string, T> {
  const allKey = ids.join(',');
  const idsKey = ids.slice(0, SESSION_BATCH_MAX_IDS).join(',');
  const view = viewKey(endpoint);
  const [map] = useKept<Record<string, T>>(view);

  const idSetRef = useRef<{ key: string; set: Set<string> }>({ key: '', set: new Set() });
  if (idSetRef.current.key !== allKey) idSetRef.current = { key: allKey, set: new Set(ids) };
  const changeKey = useSSEStore((s) => (allKey ? changeKeyOf(s, idSetRef.current.set) : ''));

  // 값은 세션 id 마다 하나라, 청한 세션 것만 갈아 끼운다 — 새 세션이 하나 생길 때마다 모든 행의 칩이 꺼졌다 켜지지 않는다.
  const merge = useCallback((asked: string, got: Record<string, T>) => {
    const next = { ...(readView(view)?.value as Record<string, T> | undefined) };
    for (const id of asked.split(',')) delete next[id];
    putView(view, Object.assign(next, got));
  }, [view]);

  // 목록이 바뀌면 즉시, 목록 세션에 새 기록이 오면 간격을 두고(tick) 받는다.
  const { tick, begin } = useLivePace(changeKey, idsKey);
  useScreenEffect(() => {
    if (!idsKey) return undefined;
    const controller = new AbortController();
    const answered = begin(controller.signal);
    void fetchBatch<T>(endpoint, idsKey, controller.signal).then((got) => {
      answered();
      if (got && !controller.signal.aborted) merge(idsKey, got);
    });
    return () => controller.abort();
  }, [endpoint, idsKey, begin, tick, merge]);

  const older = useRef({ known: new Set<string>(), busy: false });
  const [olderRound, setOlderRound] = useState(0);
  useScreenEffect(() => {
    for (const p of useSSEStore.getState().proxyFeed) older.current.known.delete(String((p as { session_id?: unknown }).session_id ?? ''));
  }, [tick]);
  useScreenEffect(() => {
    const o = older.current;
    const due = allKey.split(',').slice(SESSION_BATCH_MAX_IDS).filter((id) => !o.known.has(id)).slice(0, SESSION_BATCH_MAX_IDS);
    if (o.busy || due.length === 0) return;
    o.busy = true; // 한 번에 한 묶음 — 빠르게 펼쳐도 서버에 쌓이지 않는다
    void fetchBatch<T>(endpoint, due.join(','), new AbortController().signal).then((got) => {
      o.busy = false;
      if (!got) return; // 못 받은 묶음은 목록이 바뀌거나 새 기록이 올 때 다시 청한다
      for (const id of due) o.known.add(id);
      merge(due.join(','), got);
      setOlderRound((n) => n + 1);
    });
  }, [endpoint, allKey, tick, olderRound, merge]);

  return idsKey && map ? map : (EMPTY as Record<string, T>);
}

const EMPTY: Record<string, never> = {};
