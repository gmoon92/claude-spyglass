/**
 * features/dashboard/use-session-compactions.ts — 컨텍스트 차트용 세션 압축 이력 훅.
 *
 * 책임: 선택 세션의 압축 이력(GET /api/sessions/:id/compactions)을 받아 두고, 바뀔 수 있을 때 다시 받는다.
 *   - 세션 선택 시 한 번.
 *   - 이 세션의 압축 시작 신호(sse-store compactSignals ← session_update 'compacting') — 새 압축 추가.
 *   - 마지막 압축이 측정 대기(post_tokens null)일 때만 이 세션의 새 proxy 요청 — 압축 후 값 채우기.
 *   - 끊겼다 다시 이었을 때(resyncs) — 그동안의 신호는 다시 오지 않는다.
 *   신호가 몰리면 COMPACTIONS_REFRESH_MS 동안 모았다가 한 번 받는다.
 *
 * 의존성: stores/sse-store(proxyFeed·compactSignals), context-chart-data(ContextCompaction 타입).
 * 호출 흐름: ContextChart(sessionKey) → useSessionCompactions → placeCompactionMarkers 로 경계 배치.
 *
 * @module features/dashboard/use-session-compactions
 */
import { useEffect, useRef } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { useSSEStore } from '../../stores/sse-store';
import { useKept, viewKey } from '../../stores/view-store';
import type { ContextCompaction } from './context-chart-data';

/** 다시 받기 디바운스(ms). 스트리밍 중 proxy 요청이 이어지므로 모았다가 한 번 받는다. */
export const COMPACTIONS_REFRESH_MS = 1_000;

const EMPTY: ContextCompaction[] = [];

async function fetchCompactions(sessionId: string, signal: AbortSignal): Promise<ContextCompaction[] | null> {
  try {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/compactions`, { signal });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: unknown };
    return Array.isArray(json.data) ? (json.data as ContextCompaction[]) : null;
  } catch {
    return null; // abort·네트워크 오류 — 이전 값 유지
  }
}

/**
 * 선택 세션의 압축 이력. 세션이 없으면 빈 배열.
 *
 * @param sessionId 선택 세션(차트 sessionKey).
 */
export function useSessionCompactions(sessionId: string | null | undefined): ContextCompaction[] {
  const [kept, putList] = useKept<ContextCompaction[]>(viewKey('compactions', sessionId));
  const list = kept ?? EMPTY;
  // 앞의 압축은 다음 압축까지 호출이 없었으면 끝내 비어 있다.
  const last = list.at(-1);
  const hasPending = last !== undefined && last.post_tokens == null;

  const compactCount = useSSEStore((s) => (sessionId ? s.compactSignals[sessionId] ?? 0 : 0));
  const newestProxyId = useSSEStore((s) => {
    if (!sessionId || !hasPending) return '';
    const hit = s.proxyFeed.find((p) => (p as { session_id?: unknown }).session_id === sessionId);
    return hit ? String(hit.id) : '';
  });
  const resyncs = useSSEStore((s) => s.resyncs);
  const changeKey = `${resyncs}|${compactCount}|${newestProxyId}`;

  // 세션 선택 시 즉시 받기.
  const baselineRef = useRef<{ sessionId: string; key: string } | null>(null);
  useScreenEffect(() => {
    if (!sessionId) return;
    baselineRef.current = { sessionId, key: changeKey };
    const controller = new AbortController();
    void fetchCompactions(sessionId, controller.signal).then((data) => {
      if (data && !controller.signal.aborted) putList(data);
    });
    return () => controller.abort();
    // changeKey 는 기준값 기록용 — 세션이 바뀔 때만 이 effect 를 돈다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // 신호가 바뀌면 디바운스 뒤 다시 받기.
  useEffect(() => {
    const base = baselineRef.current;
    if (!sessionId || !base || base.sessionId !== sessionId || base.key === changeKey) return;
    base.key = changeKey;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchCompactions(sessionId, controller.signal).then((data) => {
        if (data && !controller.signal.aborted) putList(data);
      });
    }, COMPACTIONS_REFRESH_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [sessionId, changeKey, putList]);

  return list;
}
