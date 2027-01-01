/** lib/use-media.ts — 맥의 설정(밝음과 어두움)을 켜져 있는 동안 따라간다. 첫 그림부터 맞는 값을 준다. */
import { useCallback, useSyncExternalStore } from 'react';

const list = (query: string): MediaQueryList | null =>
  (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query) : null);

export function useMedia(query: string): boolean {
  const follow = useCallback((tell: () => void) => {
    const media = list(query);
    media?.addEventListener('change', tell);
    return () => media?.removeEventListener('change', tell);
  }, [query]);
  return useSyncExternalStore(follow, () => list(query)?.matches ?? false, () => false);
}
