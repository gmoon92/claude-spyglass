/**
 * features/topbar/use-top-data.ts — 상단 줄·레일이 함께 쓰는 작은 데이터 훅
 *
 * 책임:
 *  - useMediaQuery: 창 폭 조건(1280 아래에서 조건 칸 1개 — 대응표 6-1 제약). SSR 에서는 false.
 *  - useDocsToFix: 레일 문서 건강 칸 숫자 = GET /api/docs-health 의 summary.needs_fix(개발 문서 6-1). 진입·창 포커스 때 읽고
 *    5분 안에는 다시 읽지 않는다. 없거나(404·옛 서버) 실패하면 null — 숫자를 숨긴다.
 *
 * 의존성: react. 호출 흐름: AppShell → useDocsToFix() → AppRail docsToFix / TopStatus → useMediaQuery
 */
import { useEffect, useState } from 'react';

export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(false);
  useEffect(() => {
    const mm = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
    if (!mm) return;
    const on = (): void => setMatch(mm.matches);
    on();
    mm.addEventListener?.('change', on);
    return () => mm.removeEventListener?.('change', on);
  }, [query]);
  return match;
}

/** 손볼 문서 수를 다시 읽는 최소 간격(ms). */
const DOCS_REFRESH_MS = 5 * 60_000;

export function useDocsToFix(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let last = 0;
    let ctrl: AbortController | null = null;
    const load = async (): Promise<void> => {
      if (Date.now() - last < DOCS_REFRESH_MS) return;
      last = Date.now();
      ctrl?.abort();
      ctrl = new AbortController();
      try {
        const res = await fetch('/api/docs-health', { signal: ctrl.signal });
        if (!res.ok) { setCount(null); return; }
        const body = (await res.json()) as { data?: { summary?: { needs_fix?: unknown } } };
        const n = body.data?.summary?.needs_fix;
        setCount(typeof n === 'number' && Number.isFinite(n) ? n : null);
      } catch {
        // 취소·네트워크 실패 — 이전 값 유지
      }
    };
    void load();
    const onFocus = (): void => { void load(); };
    window.addEventListener('focus', onFocus);
    return () => { window.removeEventListener('focus', onFocus); ctrl?.abort(); };
  }, []);
  return count;
}
