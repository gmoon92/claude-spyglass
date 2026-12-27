/**
 * features/topbar/use-top-data.ts — 상단 줄·레일이 함께 쓰는 작은 데이터 훅
 *
 * 책임:
 *  - useMediaQuery: 창 폭 조건(1280 아래에서 조건 칸 1개 — 대응표 6-1 제약). SSR 에서는 false.
 *  - useDocsToFix: 레일 문서 건강 칸 숫자 = 본 화면과 같은 계산(lib/docs-health-api — 문서 건강 중간 대장 합의). 진입·창 포커스 때
 *    읽고 5분 안에는 다시 읽지 않는다(받은 값은 stores/view-store 에 두어 홈을 여닫아도 같다). 규칙이 없거나 한 번도 못 받았으면 null — 숫자를 숨긴다.
 *
 * 의존성: react. 호출 흐름: AppShell → useDocsToFix() → AppRail docsToFix / TopStatus → useMediaQuery
 */
import { useEffect, useState } from 'react';
import { readView, useKept, viewKey } from '../../stores/view-store';
import { COMPUTING_GIVE_UP_MS, deriveDocsHealthState, readDocsHealth, type DocsHealth } from '../../lib/docs-health-api';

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
const DOCS_TO_FIX_KEY = viewKey('docs-to-fix');

/**
 * 레일 숫자 = 본 화면과 같은 계산(lib/docs-health-api deriveDocsHealthState — 서버 needs_fix, 옛 서버면 rule_hits 로 같은 규칙).
 * 규칙이 하나도 없거나 응답이 없으면 null(숫자 없음 — 본 화면 요약 띠 '-' 와 같다).
 */
export function docsToFixFrom(d: DocsHealth | null): number | null {
  if (!d) return null;
  const v = deriveDocsHealthState(d);
  return v.noRules ? null : v.needsFix;
}

export function useDocsToFix(): number | null {
  // 레일과 홈 「지금 볼 것」 이 같은 값을 쓴다. 규칙이 없어 숫자가 없는 것(count null)도 받은 값이다.
  const [kept, put] = useKept<{ count: number | null }>(DOCS_TO_FIX_KEY);
  useEffect(() => {
    let last = readView(DOCS_TO_FIX_KEY)?.at ?? 0;
    let ctrl: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // 쿼리 없이 — 모든 프로젝트·최근 30일(서버 기본, 5분 캐시). 범위는 레일 칸 툴팁이 말한다(docs-health.rail.scope-tip).
    // 서버가 계산 중(202)이면 숫자를 비워 둔 채 retry_after_ms 뒤 다시 읽는다(상한 COMPUTING_GIVE_UP_MS). 지난 값(stale)은 그대로 쓴다.
    const read = async (signal: AbortSignal, started: number): Promise<void> => {
      const r = await readDocsHealth({}, signal);
      if (signal.aborted) return;
      if (r?.kind === 'computing') {
        if (Date.now() - started < COMPUTING_GIVE_UP_MS) timer = setTimeout(() => { void read(signal, started); }, r.retryAfterMs);
        return;
      }
      put(r?.kind === 'ready' ? { count: docsToFixFrom(r.data) } : null);
    };
    const load = (): void => {
      if (Date.now() - last < DOCS_REFRESH_MS) return;
      last = Date.now();
      ctrl?.abort();
      if (timer !== undefined) clearTimeout(timer);
      ctrl = new AbortController();
      void read(ctrl.signal, last);
    };
    load();
    const onFocus = (): void => { load(); };
    window.addEventListener('focus', onFocus);
    return () => { window.removeEventListener('focus', onFocus); ctrl?.abort(); if (timer !== undefined) clearTimeout(timer); };
  }, [put]);
  return kept?.count ?? null;
}
