/**
 * app/browse/use-top-usage-sessions.ts — 홈 「비싼 세션」 데이터: 기간 단추를 따르는 서버 조회 (5.2 4b-2, 컨펌 K3·B2)
 *
 * 책임:
 *  - activeRange(오늘·최근 n·전체·직접 지정)를 from/to 로 바꿔 GET /api/usage/top-sessions 를 읽는다. 전체는 from/to 없이.
 *  - 기간이 바뀔 때, refreshKey 가 바뀔 때(SSE 재동기화), 창에 다시 돌아올 때(focus) 다시 읽는다.
 *  - 첫 응답 전 undefined(자리만), 실패 null. reload 로 다시 읽는다(카드 [다시 시도] — K3 보정 1).
 *
 * 의존성: app/compute-range(rangeToParams), lib/usage-insights-api(fetchTopUsageSessions).
 * 호출 흐름: HomeLayout → useTopUsageSessions(activeRange, sseResyncs) → <ExpensiveSessions/>
 */
import { useCallback, useEffect, useState } from 'react';
import type { ActiveRange } from '../../stores/app-store';
import { rangeToParams } from '../compute-range';
import { readRereadingStale } from '../../lib/reread-stale';
import { fetchTopUsageSessions, type UsageTopSession } from '../../lib/usage-insights-api';

export interface TopUsageSessionsState {
  data: UsageTopSession[] | null | undefined;
  reload: () => void;
}

export function useTopUsageSessions(activeRange: ActiveRange, refreshKey?: unknown): TopUsageSessionsState {
  const [data, setData] = useState<UsageTopSession[] | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    let ctrl = new AbortController();
    const load = (): void => {
      ctrl.abort();
      ctrl = new AbortController();
      const c = ctrl;
      // 오늘·최근 n 은 읽을 때마다 끝이 지금이라 효과 안에서 계산한다.
      const p = rangeToParams(activeRange) as { from?: number; to?: number };
      void readRereadingStale((onNote) => fetchTopUsageSessions(c.signal, { from: p.from, to: p.to }, undefined, onNote), setData, c.signal);
    };
    load();
    window.addEventListener('focus', load);
    return () => {
      window.removeEventListener('focus', load);
      ctrl.abort();
    };
  }, [activeRange, refreshKey, attempt]);
  return { data, reload };
}
