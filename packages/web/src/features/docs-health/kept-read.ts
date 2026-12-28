/**
 * features/docs-health/kept-read.ts — 문서 하나를 읽는 조회의 공통 훅
 *
 * 지난 값(view-store)이 있으면 첫 그림부터 그 값을 주고 뒤에서 새로 읽는다 — 문서를 다시 열 때 칸이 비었다 차지 않는다.
 * 다시 읽다 실패하면 보던 값을 둔다. 한 번도 못 받은 때만 실패(unavailable·unreadable)를 돌려준다.
 *
 * 의존성: react, stores/view-store. 호출 흐름: useDocEffect·useDocProjects → useKeptRead(열쇠) → DocRead | null(읽는 중).
 */
import { useRef, useState } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { putView, readView } from '../../stores/view-store';
import type { DocRead } from '../../lib/docs-health-cases-api';

/** failed = 다시 읽다 실패해 지난 값을 두고 있다. */
export type KeptRead<T> = DocRead<T> & { failed?: boolean };

/**
 * @param view 지난 값을 찾는 열쇠(viewKey).
 * @param key  이 값이 바뀌면 다시 읽는다. view 가 같으면 그동안 보던 값을 둔다.
 */
export function useKeptRead<T>(
  view: string,
  key: string,
  enabled: boolean,
  read: (signal: AbortSignal, onStale: (data: T) => void) => Promise<DocRead<T>>,
): KeptRead<T> | null {
  const kept = (): KeptRead<T> | null => {
    const k = readView(view);
    return k ? { kind: 'ready', data: k.value as T } : null;
  };
  const [state, setState] = useState<{ key: string; value: KeptRead<T> | null }>(() => ({ key, value: kept() }));
  const readRef = useRef(read);
  readRef.current = read;
  useScreenEffect(() => {
    if (!enabled) return undefined;
    const ac = new AbortController();
    const show = (r: DocRead<T>): void => {
      if (ac.signal.aborted) return;
      if (r.kind === 'ready') putView(view, r.data);
      const last = r.kind === 'ready' ? null : kept();
      setState({ key, value: last ? { ...last, failed: true } : r });
    };
    void readRef.current(ac.signal, (data) => show({ kind: 'ready', data })).then(show);
    return () => ac.abort();
  }, [view, key, enabled]);
  return state.key === key ? state.value : kept();
}
