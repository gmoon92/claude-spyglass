/**
 * app/browse/use-sessions-seed.ts — 왼쪽 세션 목록 시드(sse-store.sessions) 받기.
 *
 * 책임:
 *  - 마운트·기간 변경·SSE 재연결 때 /api/sessions(최근 500건)를 받아 sse-store 에 시드한다.
 *  - SSE 가 캐시에 없는 세션을 가리키면(needsSessionsRefetch) 같은 범위로 다시 시드한다(기능 결함 #11).
 *  - 첫 시드 전 스켈레톤(sessionsLoading)과 조회 실패(sessionsLoadFailed, ops #15) 표지를 돌려준다.
 *
 * 의존성: api/fetchers(fetchAllSessionsResult), lib/latest-read, stores/sse-store, app/compute-range.
 * 호출 흐름: BrowseLayout → useSessionsSeed(activeRange) → BrowseSidebar props.
 *   BrowseLayout 에서 동작 그대로 옮겼다(ux-clarity 4.17 P4 — 화면 나누기 전 데이터 훅 분리).
 */
import { useLayoutEffect, useState } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { fetchAllSessionsResult } from '../../api/fetchers';
import { latestRead } from '../../lib/latest-read';
import { rangeKey, rangeToParams } from '../compute-range';
import type { ActiveRange } from '../../stores/app-store';
import { useSSEStore } from '../../stores/sse-store';
import { putView, readView, useKept, viewKey } from '../../stores/view-store';

export interface SessionsSeedState {
  /** 첫 시드 fetch 전(또는 전환 중) — 빈 목록을 "데이터 없음" 대신 스켈레톤으로. */
  sessionsLoading: boolean;
  /** 이 기간의 목록을 서버에서 받았다 — 그 전에 보이는 목록은 지난 값이다. */
  sessionsFresh: boolean;
  /** 조회 실패 — 직전 목록을 두고 실패만 표시한다(ops #15). */
  sessionsLoadFailed: boolean;
  /** 이 기간의 모든 세션 수(서버가 센 값). 목록은 500건까지만 받는다. */
  sessionsTotal: number | null;
}

const totalView = (range: string): string => viewKey('sessions-total', range);

export function useSessionsSeed(activeRange: ActiveRange, screen: 'home' | 'sessions'): SessionsSeedState {
  const setSessions = useSSEStore((s) => s.setSessions);
  const clearSessionsRefetch = useSSEStore((s) => s.clearSessionsRefetch);
  // SSE 캐시미스 신호(sse-store) — true 면 좌측 세션 목록을 네트워크로 재시드해야 한다(기능 결함 #11).
  const needsSessionsRefetch = useSSEStore((s) => s.needsSessionsRefetch);
  // SSE 재연결 신호(ops #14) — 끊긴 동안 빠진 세션을 다시 읽는다.
  const sseResyncs = useSSEStore((s) => s.resyncs);
  // 좌측 세션 목록 초기/전환 로딩 — 초기값 true(마운트 직후 fetch 예정).
  const [doneRange, setDoneRange] = useState<string | null>(null);
  const range = rangeKey(activeRange);
  const hasList = useSSEStore((s) => s.sessionsRange === range && s.sessions.length > 0);

  // 홈(고른 기간)과 세션 화면(전체)이 목록 하나를 나눠 쓴다 — 다른 기간으로 받은 목록이면 그 기간 것으로 넣어 두고
  //   이 기간의 마지막 목록으로 바꾼다. 예전엔 홈에서 「오늘」 을 보다 세션 화면을 열면 응답 전까지 오늘 세션만 보였다.
  useLayoutEffect(() => {
    const { sessions, sessionsRange } = useSSEStore.getState();
    if (sessionsRange === range) return;
    if (sessionsRange !== null) putView(viewKey('sessions', sessionsRange), sessions);
    const kept = readView(viewKey('sessions', range))?.value as typeof sessions | undefined;
    if (kept || sessionsRange !== null) setSessions(kept ?? [], range);
  }, [range, setSessions]);
  const [sessionsLoadFailed, setSessionsLoadFailed] = useState(false);
  const [sessionsTotal] = useKept<number>(totalView(range));

  useScreenEffect(() => {
    let here = true;
    const restRange = rangeToParams(activeRange);
    const name = rangeKey(activeRange);

    // 세션 목록 — 도착 즉시 setSessions + 로딩 해제(A4). 과거엔 5개 Promise.all 의 .finally 에서만
    //   sessionsLoading 을 풀어, 세션이 먼저 와도 가장 느린 요청(dashboard 등)이 끝날 때까지 좌측
    //   세션 스켈레톤이 유지됐다. 영역별 독립 로딩으로 분리 — 세션은 자기 응답 속도로 표시된다.
    //   답이 오기 전에 떠나도 그 답은 받아 둔다(lib/latest-read). 화면마다 따로 읽는다 — 하나로 묶으면 기간이 다른 홈을 열 때 세션 화면의 읽기가 끊긴다.
    latestRead(`sessions-${screen}`, `${name}#${sseResyncs}`, (signal) => fetchAllSessionsResult(restRange, 500, signal))
      .then((r) => {
        // 실패면 직전 목록을 두고 실패만 표시한다(ops #15) — 빈 배열로 덮으면 "세션 없음" 으로 보였다.
        if (r && !r.failed) {
          const rows = r.rows as unknown as Parameters<typeof setSessions>[0];
          const shown = useSSEStore.getState().sessionsRange;
          // 떠난 뒤 다른 기간의 목록이 떠 있으면 덮지 않고 이 기간의 지난 목록으로만 둔다.
          if (here || shown === null || shown === name) setSessions(rows, name);
          else putView(viewKey('sessions', name), rows);
          if (r.total !== undefined) putView(totalView(name), r.total);
        }
        if (!here) return;
        setSessionsLoadFailed(r === null || r.failed);
        setDoneRange(name);
      })
      .catch(() => {
        if (here) setDoneRange(name);
      });
    return () => { here = false; };
    // sseResyncs: 재연결 뒤 다시 읽기(ops #14). 세션 목록은 프로젝트 필터와 무관(왼쪽은 모든 세션에서 고른다).
  }, [setSessions, activeRange, sseResyncs, screen]);

  // SSE 캐시미스 → 세션 목록 재시드(기능 결함 #11) — sse-store.needsSessionsRefetch 구독·처리.
  //   이를 관찰해 fetchAllSessions → setSessions 로 닫는다(setSessions 가 신호를 false 로 리셋 → 루프 없음).
  //   현재 activeRange 스코프를 그대로 사용(위 effect 와 동일 파라미터)해 일관 시드.
  useScreenEffect(() => {
    if (!needsSessionsRefetch) return;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    (async () => {
      const { rows, failed, total } = await fetchAllSessionsResult(rangeToParams(activeRange), 500, signal);
      if (signal.aborted) return;
      // 실패면 보던 목록을 두고 신호만 내린다 — 빈 배열로 덮으면 목록이 사라졌다. 다음 캐시미스가 다시 올린다.
      if (failed) { clearSessionsRefetch(); return; }
      setSessions(rows as unknown as Parameters<typeof setSessions>[0], rangeKey(activeRange));
      if (total !== undefined) putView(totalView(rangeKey(activeRange)), total);
    })().catch(() => {
      /* silent — fetcher 안전 폴백. 신호는 다음 setSessions(다른 경로) 또는 재신호 시 닫힘. */
    });
    return () => ctrl.abort();
  }, [needsSessionsRefetch, activeRange, setSessions, clearSessionsRefetch]);

  return { sessionsLoading: doneRange !== range && !hasList, sessionsFresh: doneRange === range, sessionsLoadFailed, sessionsTotal: sessionsTotal ?? null };
}
