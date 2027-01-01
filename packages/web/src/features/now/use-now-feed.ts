/**
 * features/now/use-now-feed.ts — 「지금」을 읽어 now-store 에 둔다. AppShell 이 한 번만 부른다
 *
 * 새 기록이 오면 lib/live-pace 의 간격으로 다시 읽는다. 허락 창과 5분이 지난 조용함은 새 요청 없이도 생기므로 가끔 더 읽는다.
 * 호출 흐름: AppShell → useNowFeed(상태) → /api/now → now-store → 옆 메뉴의 수 · NowScreen.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSSEStore } from '../../stores/sse-store';
import { useLivePace } from '../../lib/live-pace';
import { findStatusItem, hasNoRecordsYet, type StatusPayload } from '../../lib/status-api';
import { readRereadingStale } from '../../lib/reread-stale';
import { fetchNow } from './now-api';
import { notAway } from './now-rows';
import { useNowStore, type NowBlank } from './now-store';

const EVERY_MS = 15_000;

/** 기록이 들어오지 않는 까닭만. 같은 error 여도 은퇴한 훅이 남은 것은 기록과 무관하다. */
const CUT = new Set(['settings-broken', 'not-registered', 'script-missing', 'not-receiving']);

/** 상태를 못 읽었으면(null) 끊겼다고 말할 근거가 없다. */
export function blankOf(status: StatusPayload | null, failed: boolean): NowBlank | null {
  const hooks = findStatusItem(status, 'hooks');
  const cut = hooks?.level === 'error' && CUT.has(hooks.reason);
  if (hasNoRecordsYet(status)) return cut ? 'first' : 'ready';
  return cut ? 'cut' : failed ? 'down' : null;
}

export function useNowFeed(status: StatusPayload | null, statusPending: boolean): { todo: number | null; blank: NowBlank | null } {
  const head = useSSEStore((s) => s.feed[0] as { id?: unknown } | undefined);
  const resyncs = useSSEStore((s) => s.resyncs);
  const { tick, begin } = useLivePace(head ? String(head.id ?? '') : '');
  const [asked, setAsked] = useState(0);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(() => setAsked((n) => n + 1), []);

  useEffect(() => {
    const ctrl = new AbortController();
    void readRereadingStale((onNote) => fetchNow(ctrl.signal, onNote), (data) => {
      if (data) useNowStore.setState({ data });
      setFailed(data === null);
    }, ctrl.signal, begin(ctrl.signal));
    return () => ctrl.abort();
  }, [asked, begin, resyncs, tick]);

  useEffect(() => {
    useNowStore.setState({ refresh });
    const look = (): void => { if (!document.hidden) refresh(); };
    const timer = setInterval(look, EVERY_MS);
    window.addEventListener('focus', look);
    return () => { clearInterval(timer); window.removeEventListener('focus', look); };
  }, [refresh]);

  const data = useNowStore((s) => s.data);
  const away = useNowStore((s) => s.away);
  // 보던 값이 있으면 한 번 못 읽었다고 지우지 않는다. 줄이 있으면 상태를 기다리지 않는다(서버가 바쁘면 몇 초 걸린다).
  const known = statusPending ? data !== null && data.waiting.length > 0 : data !== null || failed;
  const blank = known ? blankOf(status, failed && !data) : undefined;
  useEffect(() => useNowStore.setState({ blank }), [blank]);
  return { todo: data && !blank ? data.waiting.filter(notAway(away)).length : null, blank: blank ?? null };
}
