/**
 * stores/view-store.ts — 화면이 마지막으로 받은 값을 화면 밖에 둔다 (5.3.2)
 *
 * 화면(라우트)을 옮기면 훅의 useState 가 사라져, 다시 열 때마다 서버가 답할 때까지 빈 자리를 보였다.
 * 여기 둔 값은 다시 열자마자 그려지고, 훅은 전과 같이 새 값을 받아 바꾼다.
 *
 * 규칙:
 *  - 열쇠는 「무엇|기간 이름|프로젝트」다. 기간은 ms 가 아니라 이름으로 넣는다(app/compute-range rangeKey) —
 *    「최근 7일」의 끝은 늘 지금이라 ms 로는 다시 열 때 맞지 않는다. 다른 조건의 값이 섞여 보이지 않는 것도 열쇠가 맡는다.
 *  - 실패한 응답은 넣지 않는다. 보던 값이 있으면 그대로 두고, 한 번도 못 받은 때만 실패로 알린다(useKept 의 null).
 *  - 「무엇」마다 최근에 받은 8개까지 둔다. 메모리에만 두므로 창을 새로 열면 비어 있다.
 *
 * 의존성: zustand, react. 호출 흐름: 데이터 훅 → useKept(열쇠) → [값, put] / putView(열쇠, 값).
 */
import { useCallback, useState } from 'react';
import { create } from 'zustand';

/** 「무엇」마다 두는 값의 수 — 기간·프로젝트를 몇 번 바꿔도 되돌아오면 바로 보이는 만큼. */
export const VIEWS_PER_KIND = 8;

interface KeptView {
  value: unknown;
  /** 값을 센 시각(ms) — 서버가 지난 값을 줬으면 그 시각, 아니면 받은 때. */
  at: number;
}
interface ViewStoreState {
  /** 넣은 순서 = 오래된 것부터. */
  views: ReadonlyMap<string, KeptView>;
}

export const useViewStore = create<ViewStoreState>(() => ({ views: new Map() }));

const kindOf = (key: string): string => key.split('|', 1)[0]!;

/** 열쇠를 만든다. 없는 조건(null·undefined)도 자리를 남겨 「모든 프로젝트」와 「프로젝트 하나」가 섞이지 않는다. */
export function viewKey(kind: string, ...parts: ReadonlyArray<string | number | boolean | null | undefined>): string {
  return `${kind}|${JSON.stringify(parts.map((p) => p ?? null))}`;
}

export function putView(key: string, value: unknown, at: number = Date.now()): void {
  useViewStore.setState(({ views }) => {
    const next = new Map(views);
    next.delete(key); // 다시 넣어 가장 최근으로 옮긴다
    next.set(key, { value, at });
    const kind = kindOf(key);
    const same = [...next.keys()].filter((k) => kindOf(k) === kind);
    for (const old of same.slice(0, Math.max(0, same.length - VIEWS_PER_KIND))) next.delete(old);
    return { views: next };
  });
}

export function readView(key: string): KeptView | undefined {
  return useViewStore.getState().views.get(key);
}

/**
 * 저장된 값을 읽는 useState 대신 — [값, 넣기, 값을 센 시각].
 * 값: 받은 적이 있으면 그 값, 아직 모르면 undefined, 한 번도 못 받은 채 실패했으면 null.
 * 넣기: 값이면 저장하고, null(실패)이면 저장하지 않는다. 부른 때의 열쇠에 넣으므로 조건이 바뀐 뒤 늦게 온 답이 섞이지 않는다.
 */
export function useKept<T>(key: string): [value: T | null | undefined, put: (value: T | null, at?: number) => void, at: number | undefined] {
  const kept = useViewStore((s) => s.views.get(key));
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const put = useCallback((value: T | null, at?: number) => {
    setFailedKey(value === null ? key : null);
    if (value !== null) putView(key, value, at);
  }, [key]);
  return [kept ? (kept.value as T) : failedKey === key ? null : undefined, put, kept?.at];
}
