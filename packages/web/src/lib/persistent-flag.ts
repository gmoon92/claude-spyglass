/**
 * lib/persistent-flag.ts — 켜고 끄는 화면 상태 하나를 브라우저에 기억하는 훅(5.0 AS-20).
 *
 * 책임: 접기·펼치기처럼 사용자 한 사람의 화면 편의만 localStorage 에 남긴다(설정 키가 아니다 — 원장 내재화).
 *   저장소가 없거나 던지면(사생활 창·차단) 기본값으로 동작하고 저장은 조용히 건너뛴다.
 * 의존성: react.
 * 호출 흐름: BrowseLayout 차트 접기(spyglass.chart-collapsed) → usePersistentFlag.
 */
import { useCallback, useState } from 'react';

function read(key: string, fallback: boolean): boolean {
  try {
    const v = globalThis.localStorage?.getItem(key);
    return v == null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

function write(key: string, value: boolean): void {
  try {
    globalThis.localStorage?.setItem(key, value ? '1' : '0');
  } catch {
    /* 저장소를 쓸 수 없음 — 이번 화면에서만 유지 */
  }
}

export function usePersistentFlag(key: string, fallback: boolean): [boolean, (v: boolean | ((prev: boolean) => boolean)) => void] {
  const [value, setValue] = useState<boolean>(() => read(key, fallback));
  const set = useCallback(
    (v: boolean | ((prev: boolean) => boolean)) => {
      setValue((prev) => {
        const next = typeof v === 'function' ? v(prev) : v;
        write(key, next);
        return next;
      });
    },
    [key],
  );
  return [value, set];
}
