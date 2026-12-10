/**
 * app/browse/use-sessions-seed.ts — 왼쪽 세션 목록 시드(sse-store.sessions) 받기.
 *
 * 책임:
 *  - 마운트·기간 변경·SSE 재연결 때 /api/sessions(최근 500건)를 받아 sse-store 에 시드한다.
 *  - SSE 가 캐시에 없는 세션을 가리키면(needsSessionsRefetch) 같은 범위로 다시 시드한다(기능 결함 #11).
 *  - 첫 시드 전 스켈레톤(sessionsLoading)과 조회 실패(sessionsLoadFailed, ops #15) 표지를 돌려준다.
 *
 * 의존성: api/fetchers(fetchAllSessionsResult·fetchAllSessions), stores/sse-store, app/compute-range.
 * 호출 흐름: BrowseLayout → useSessionsSeed(activeRange) → BrowseSidebar props.
 *   BrowseLayout 에서 동작 그대로 옮겼다(ux-clarity 4.17 P4 — 화면 나누기 전 데이터 훅 분리).
 */
import { useEffect, useState } from 'react';
import { fetchAllSessions, fetchAllSessionsResult } from '../../api/fetchers';
import { rangeToParams } from '../compute-range';
import type { ActiveRange } from '../../stores/app-store';
import { useSSEStore } from '../../stores/sse-store';

export interface SessionsSeedState {
  /** 첫 시드 fetch 전(또는 전환 중) — 빈 목록을 "데이터 없음" 대신 스켈레톤으로. */
  sessionsLoading: boolean;
  /** 조회 실패 — 직전 목록을 두고 실패만 표시한다(ops #15). */
  sessionsLoadFailed: boolean;
}

export function useSessionsSeed(activeRange: ActiveRange): SessionsSeedState {
  const setSessions = useSSEStore((s) => s.setSessions);
  // SSE 캐시미스 신호(sse-store) — true 면 좌측 세션 목록을 네트워크로 재시드해야 한다(기능 결함 #11).
  const needsSessionsRefetch = useSSEStore((s) => s.needsSessionsRefetch);
  // SSE 재연결 신호(ops #14) — 끊긴 동안 빠진 세션을 다시 읽는다.
  const sseResyncs = useSSEStore((s) => s.resyncs);
  // 좌측 세션 목록 초기/전환 로딩 — 초기값 true(마운트 직후 fetch 예정).
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsLoadFailed, setSessionsLoadFailed] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const restRange = rangeToParams(activeRange);

    // 세션 목록 — 도착 즉시 setSessions + 로딩 해제(A4). 과거엔 5개 Promise.all 의 .finally 에서만
    //   sessionsLoading 을 풀어, 세션이 먼저 와도 가장 느린 요청(dashboard 등)이 끝날 때까지 좌측
    //   세션 스켈레톤이 유지됐다. 영역별 독립 로딩으로 분리 — 세션은 자기 응답 속도로 표시된다.
    fetchAllSessionsResult(restRange, 500, signal)
      .then(({ rows: allSessions, failed }) => {
        if (signal.aborted) return;
        // 실패면 직전 목록을 두고 실패만 표시한다(ops #15) — 빈 배열로 덮으면 "세션 없음" 으로 보였다.
        if (!failed) setSessions(allSessions as unknown as Parameters<typeof setSessions>[0]);
        setSessionsLoadFailed(failed);
        setSessionsLoading(false);
      })
      .catch(() => {
        if (!signal.aborted) setSessionsLoading(false);
      });
    return () => ctrl.abort();
    // sseResyncs: 재연결 뒤 다시 읽기(ops #14). 세션 목록은 프로젝트 필터와 무관(왼쪽은 모든 세션에서 고른다).
  }, [setSessions, activeRange, sseResyncs]);

  // SSE 캐시미스 → 세션 목록 재시드(기능 결함 #11) — sse-store.needsSessionsRefetch 구독·처리.
  //   이를 관찰해 fetchAllSessions → setSessions 로 닫는다(setSessions 가 신호를 false 로 리셋 → 루프 없음).
  //   현재 activeRange 스코프를 그대로 사용(위 effect 와 동일 파라미터)해 일관 시드.
  useEffect(() => {
    if (!needsSessionsRefetch) return;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    (async () => {
      const allSessions = await fetchAllSessions(rangeToParams(activeRange), 500, signal);
      if (signal.aborted) return;
      setSessions(allSessions as unknown as Parameters<typeof setSessions>[0]);
    })().catch(() => {
      /* silent — fetcher 안전 폴백. 신호는 다음 setSessions(다른 경로) 또는 재신호 시 닫힘. */
    });
    return () => ctrl.abort();
  }, [needsSessionsRefetch, activeRange, setSessions]);

  return { sessionsLoading, sessionsLoadFailed };
}
