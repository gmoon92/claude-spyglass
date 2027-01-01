/**
 * lib/use-live-read.ts — 보이는 동안 한 주소를 읽고, 새 기록이 오면 다시 읽는다
 *
 * 떼거나 화면을 떠나면 읽던 것을 끊는다. 다시 읽는 동안에도, 다시 읽다 실패해도 그 주소에서 받은 값은 그대로 둔다.
 * 간격은 lib/live-pace, 바쁜 서버를 기다리는 법은 lib/reread-stale 이 정한다.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSSEStore } from '../stores/sse-store';
import { glanceGap, MIN_GAP_MS, useLivePace } from './live-pace';
import { noteAnswer, noteBusy, readRereadingStale, type OnNote } from './reread-stale';
import { useScreen } from './screen-visible';

const TIMEOUT_MS = 10_000;

async function read<T>(path: string, signal: AbortSignal, onNote: OnNote): Promise<T | null> {
  try {
    const res = await fetch(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) { await noteBusy(res, onNote); return null; }
    const json = (await res.json()) as { success?: boolean; status?: string; data?: T; retry_after_ms?: number };
    // 처음 세는 중이라 아직 값이 없다(202).
    if (json.status === 'computing') { onNote({ retryAfterMs: json.retry_after_ms || 1500 }); return null; }
    noteAnswer(json, onNote);
    return json.success ? json.data ?? null : null;
  } catch { return null; }
}

export interface LiveRead<T> {
  /** 이 주소에서 받은 값. 아직이거나 못 읽었으면 null. */
  value: T | null;
  /** 이 주소의 첫 답을 기다리는 중인가. */
  waiting: boolean;
  /** 읽지 못했고 보일 값도 없다. */
  failed: boolean;
  again: () => void;
}

/**
 * @param path null 이면 읽지 않는다.
 * @param live 새 기록이 오면 다시 읽나. 대화 id 를 주면 그 대화의 기록에만(읽고 있는 대화라 더 자주).
 * @param moves 바뀌면 다시 읽는다. 읽던 값은 새 답이 올 때까지 그대로 보인다.
 */
export function useLiveRead<T>(path: string | null, live?: true | string, moves: number | string = 0): LiveRead<T> {
  const { visible } = useScreen();
  const headNow = useCallback((): string => {
    if (!live) return '';
    const { feed } = useSSEStore.getState();
    return String((live === true ? feed[0] : feed.find((r) => r.session_id === live))?.id ?? '');
  }, [live]);
  const resyncs = useSSEStore((s) => s.resyncs);
  const { tick, begin, come } = useLivePace(headNow(), path ?? '', live === true ? glanceGap : MIN_GAP_MS);
  useEffect(() => (visible && live ? useSSEStore.subscribe(() => come(headNow())) : undefined), [visible, live, come, headNow]);
  const [asked, setAsked] = useState(0);
  const [got, setGot] = useState<{ path: string; value: T | null } | null>(null);

  useEffect(() => {
    if (!visible || path === null) return undefined;
    const ctrl = new AbortController();
    void readRereadingStale((onNote) => read<T>(path, ctrl.signal, onNote), (value) => {
      // 같은 값이면 앞의 것을 그대로 둔다. 새로 받았다는 것만으로 다시 그리지 않는다.
      setGot((was) => (was?.path === path && was.value !== null && (value === null || JSON.stringify(value) === JSON.stringify(was.value)) ? was : { path, value }));
    }, ctrl.signal, begin(ctrl.signal));
    return () => ctrl.abort();
  }, [visible, path, begin, tick, resyncs, asked, moves]);

  const now = got !== null && got.path === path ? got : null;
  const again = useCallback(() => { setGot(null); setAsked((n) => n + 1); }, []);
  return { value: now?.value ?? null, waiting: path !== null && now === null, failed: now !== null && now.value === null, again };
}
