/**
 * app/browse/use-sessions-seed.ts — 왼쪽 세션 목록 시드(sse-store.sessions) 받기.
 *
 * 책임:
 *  - 마운트·기간 변경·SSE 재연결 때 /api/sessions(최근 500건, 목록을 더 펼치면 그만큼)를 받아 sse-store 에 시드한다.
 *  - SSE 가 캐시에 없는 세션을 가리키면(needsSessionsRefetch) 다시 시드한다(기능 결함 #11).
 *  - 첫 시드 전 스켈레톤(sessionsLoading)과 조회 실패(sessionsLoadFailed, ops #15) 표지를 돌려준다.
 *
 * 의존성: api/fetchers(fetchAllSessionsResult), lib/latest-read, features/browse/session-pages, stores/sse-store, app/compute-range.
 * 호출 흐름: BrowseLayout → useSessionsSeed(activeRange) → BrowseSidebar props.
 *   BrowseLayout 에서 동작 그대로 옮겼다(ux-clarity 4.17 P4 — 화면 나누기 전 데이터 훅 분리).
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { fetchAllSessionsResult } from '../../api/fetchers';
import { latestRead } from '../../lib/latest-read';
import { askedOf, keepSameRows, useSessionPages, type MoreSessions } from '../../features/browse/session-pages';
import { rangeKey, rangeToParams } from '../compute-range';
import type { ActiveRange } from '../../stores/app-store';
import { useSSEStore } from '../../stores/sse-store';
import { putView, readView, useKept, viewKey } from '../../stores/view-store';

export interface SessionsSeedState {
  /** 첫 시드 fetch 전(또는 전환 중) — 빈 목록을 "데이터 없음" 대신 스켈레톤으로. */
  sessionsLoading: boolean;
  /** 이 기간의 목록을 서버에서 받았다 — 그 전에 보이는 목록은 지난 값이다. */
  sessionsFresh: boolean;
  /** 이 기간의 목록을 하나도 받지 못했다(ops #15). 이어 받기의 실패는 moreSessions 가 알린다. */
  sessionsLoadFailed: boolean;
  /** 이 기간에 아직 받지 않은 세션이 있으면 더 부르는 길. */
  moreSessions: MoreSessions | null;
}

/** 목록에 없는 세션의 기록이 이어질 때 다시 읽는 간격. */
export const MISSED_GAP_MS = 2_000;

const totalView = (range: string): string => viewKey('sessions-total', range);

export function useSessionsSeed(activeRange: ActiveRange, screen: 'home' | 'sessions'): SessionsSeedState {
  const setSessions = useSSEStore((s) => s.setSessions);
  const clearSessionsRefetch = useSSEStore((s) => s.clearSessionsRefetch);
  // 목록에 없는 세션의 기록이 왔다(sse-store) — 목록을 다시 읽어야 한다(기능 결함 #11).
  const needsSessionsRefetch = useSSEStore((s) => s.needsSessionsRefetch);
  // SSE 재연결 신호(ops #14) — 끊긴 동안 빠진 세션을 다시 읽는다.
  const sseResyncs = useSSEStore((s) => s.resyncs);
  // 좌측 세션 목록 초기/전환 로딩 — 초기값 true(마운트 직후 fetch 예정).
  const [done, setDone] = useState<{ range: string; failed: boolean } | null>(null);
  const range = rangeKey(activeRange);
  const received = useSSEStore((s) => (s.sessionsRange === range ? s.sessions.length : 0));
  const hasList = received > 0;
  // 처음 보는 세션은 바로 읽어 보이고, 이어지는 것만 모은다.
  const missedAt = useRef(0);
  const [missed, setMissed] = useState(0);
  useScreenEffect(() => {
    if (!needsSessionsRefetch) return undefined;
    const read = (): void => {
      missedAt.current = Date.now();
      setMissed((n) => n + 1);
    };
    const left = missedAt.current + MISSED_GAP_MS - Date.now();
    if (left <= 0) { read(); return undefined; }
    const timer = setTimeout(read, left);
    return () => clearTimeout(timer);
  }, [needsSessionsRefetch]);
  const { asked, attempt, more } = useSessionPages(range);

  // 홈(고른 기간)과 세션 화면(전체)이 목록 하나를 나눠 쓴다 — 다른 기간으로 받은 목록이면 그 기간 것으로 넣어 두고
  //   이 기간의 마지막 목록으로 바꾼다. 예전엔 홈에서 「오늘」 을 보다 세션 화면을 열면 응답 전까지 오늘 세션만 보였다.
  useLayoutEffect(() => {
    const { sessions, sessionsRange } = useSSEStore.getState();
    if (sessionsRange === range) return;
    if (sessionsRange !== null) putView(viewKey('sessions', sessionsRange), sessions);
    const kept = readView(viewKey('sessions', range))?.value as typeof sessions | undefined;
    if (kept || sessionsRange !== null) setSessions(kept ?? [], range);
  }, [range, setSessions]);
  const [sessionsTotal] = useKept<number>(totalView(range));

  useScreenEffect(() => {
    let here = true;
    const name = rangeKey(activeRange);
    // 실패만 지우면 답이 올 때까지 0건으로 보인다 — 아직 읽지 않은 것으로 되돌린다.
    setDone((d) => (d?.failed ? null : d));

    // 답이 오기 전에 떠나도 그 답은 받아 둔다(lib/latest-read). 화면마다 따로 읽는다 — 하나로 묶으면 기간이 다른 홈을 열 때 세션 화면의 읽기가 끊긴다.
    void latestRead(`sessions-${screen}`, `${name}#${sseResyncs}#${asked}#${attempt}#${missed}`, (signal) => fetchAllSessionsResult(rangeToParams(activeRange), asked, signal))
      .then((r) => {
        // 실패면 직전 목록을 두고 실패만 표시한다(ops #15) — 빈 배열로 덮으면 "세션 없음" 으로 보였다.
        //   읽는 사이 다른 화면에서 목록을 더 펼쳤으면 짧은 답으로 덮지 않는다.
        if (r && !r.failed && asked === askedOf(name)) {
          const { sessions, sessionsRange: shown } = useSSEStore.getState();
          const rows = keepSameRows(sessions, r.rows as unknown as typeof sessions);
          // 떠난 뒤 다른 기간의 목록이 떠 있으면 덮지 않고 이 기간의 지난 목록으로만 둔다.
          if (here || shown === null || shown === name) setSessions(rows, name);
          else putView(viewKey('sessions', name), rows);
          if (r.total !== undefined) putView(totalView(name), r.total);
        }
        if (!here) return;
        const failed = r === null || r.failed;
        if (failed) clearSessionsRefetch(); // 다음 기록이 다시 알린다
        setDone((d) => (d?.range === name && d.failed === failed ? d : { range: name, failed }));
      });
    return () => { here = false; };
    // sseResyncs: 재연결 뒤 다시 읽기(ops #14). 세션 목록은 프로젝트 필터와 무관(왼쪽은 모든 세션에서 고른다).
  }, [setSessions, clearSessionsRefetch, activeRange, sseResyncs, screen, asked, attempt, missed]);

  const read = done?.range === range;
  const failed = read && done.failed;
  return {
    sessionsLoading: !read && !hasList,
    sessionsFresh: read,
    sessionsLoadFailed: failed && !hasList,
    moreSessions: useMemo(() => more(received, sessionsTotal, failed), [more, received, sessionsTotal, failed]),
  };
}
