/**
 * features/now/use-now-feed.ts — 「지금」을 읽어 now-store 에 둔다. AppShell 이 한 번만 부른다
 *
 * 새 기록이 오면 lib/live-pace 의 간격으로 다시 읽는다. 허락 창과 5분이 지난 조용함은 새 요청 없이도 생기므로 가끔 더 읽는다.
 * 호출 흐름: AppShell → useNowFeed(상태) → /api/now → now-store → 옆 메뉴의 수 · NowScreen.
 */
import { useCallback, useEffect, useState } from 'react';
import type { DayPicture, NowResponse } from '@spyglass/types';
import { useSSEStore } from '../../stores/sse-store';
import { useLivePace } from '../../lib/live-pace';
import { findStatusItem, hasNoRecordsYet, type StatusPayload } from '../../lib/status-api';
import { readRereadingStale } from '../../lib/reread-stale';
import { fetchNow } from './now-api';
import { needInput } from './now-rows';
import { useNowStore, type NowBlank } from './now-store';

const EVERY_MS = 15_000;
/** 허락을 기다리는 대화가 늦지 않게 보일 만큼. 다른 앱을 쓰는 중에는 알림이 먼저 부른다. */
const gapNow = (): number => (document.hasFocus() ? 5_000 : EVERY_MS);
const headNow = (): string => String(useSSEStore.getState().feed[0]?.id ?? '');

/** 기록이 들어오지 않는 까닭만. 같은 error 여도 은퇴한 훅이 남은 것은 기록과 무관하다. */
const CUT = new Set(['settings-broken', 'not-registered', 'script-missing', 'not-receiving']);

/** 기록이 하나라도 왔나. */
export const hasAny = (now: NowResponse | null, day: DayPicture | null): boolean =>
  !!now && now.waiting.length + now.running.length + now.settling.length + now.finished.rows.length > 0 || !!day && day.talks.length > 0;

/** 상태나 기록을 못 읽었으면 끊겼다거나 처음이라고 말할 근거가 없다. seen: 화면이 이미 기록을 받았다. */
export function blankOf(status: StatusPayload | null, failed: boolean, seen = false): NowBlank | null {
  if (status?.recordsUnread) return failed ? 'down' : null;
  const hooks = findStatusItem(status, 'hooks');
  const cut = hooks?.level === 'error' && CUT.has(hooks.reason);
  if (!seen && hasNoRecordsYet(status)) return cut ? 'first' : 'ready';
  return cut ? 'cut' : failed ? 'down' : null;
}

/** @param offline 서버와 이어 둔 줄이 끊겼나. 잠깐 끊겼다 이어지기도 해서 바로 다시 읽어 보고, 그것도 안 되면 멈춘 것이다. */
export function useNowFeed(status: StatusPayload | null, statusPending: boolean, offline = false): { todo: number | null; blank: NowBlank | null } {
  const came = useSSEStore((s) => s.feed.length > 0);
  const resyncs = useSSEStore((s) => s.resyncs);
  const { tick, begin, come } = useLivePace(headNow(), '', gapNow);
  useEffect(() => useSSEStore.subscribe(() => come(headNow())), [come]);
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
  }, [asked, begin, offline, resyncs, tick]);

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
  const seen = useNowStore((s) => s.seen) || came || hasAny(data, null);
  const blank = known ? blankOf(status, failed && !data, seen) : undefined;
  useEffect(() => useNowStore.setState({ blank }), [blank]);
  const stopped = offline && failed && data ? data.asOf : null;
  useEffect(() => useNowStore.setState({ stopped }), [stopped]);
  // 기록이 끊겨도 물음은 그대로 기다린다. 메뉴 막대, 작은 창과 같은 수다.
  return { todo: data ? needInput(data.waiting, away) : null, blank: blank ?? null };
}
