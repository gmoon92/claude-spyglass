// features/dashboard/use-version-check.ts — 버전 폴링 React 훅 (P4-09)
//
// 원본: version-check.js initVersionCheck(:586-623) 의 refreshBadge + setInterval(10min) 결선.
//   use-sse.ts useSSE 선례 — createVersionCheckController(주입형 클로저)를 useEffect 로 감싼다.
//   마운트 시 start()(즉시 1회 + 10분 폴링), 언마운트 시 stop()(interval clear + 통지 차단).
//
// SSR 안전: useEffect 는 renderToStaticMarkup 에서 미발화 → fetch/EventSource 미생성(테스트 안전).
//   fetchVersion 기본 구현은 /api/version GET(5초 timeout). 비정상 응답·예외는 null 반환(컨트롤러 폴백).
//   화면을 열 때(첫 조회)는 ?recheck=1 로 서버에 최신 태그 재확인을 요청한다(versionUrl).

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createVersionCheckController,
  type FetchVersionOptions,
  type VersionCheckController,
  type VersionPayload,
  type VersionViewState,
} from './version-check-controller';

/**
 * /api/version 주소 — recheck 면 서버에 최신 태그 재확인을 요청한다.
 *   true 는 화면을 열 때(서버 최소 간격 5분), 'now' 는 [다시 확인](서버 최소 간격 30초).
 */
export function versionUrl(recheck: boolean | 'now'): string {
  if (recheck === 'now') return '/api/version?recheck=now';
  return recheck ? '/api/version?recheck=1' : '/api/version';
}

/** /api/version 기본 fetch — version-check.js refreshBadge(:348-360) 1:1(성공 data 만 반환, 그 외 null). */
async function defaultFetchVersion(opts?: FetchVersionOptions): Promise<VersionPayload | null> {
  try {
    const res = await fetch(versionUrl(opts?.recheck ?? false), { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const json = (await res.json()) as { success?: boolean; data?: VersionPayload };
    if (!json.success || !json.data) return null;
    return json.data;
  } catch {
    return null;
  }
}

export interface UseVersionCheckResult {
  /** 배지 뷰모델(상태 + 버전) — UpdateBadge controlled props. */
  view: VersionViewState;
  /** 최신 응답 payload(모달 버전 비교용). */
  cache: VersionPayload | null;
  /** shallow clone 표지(DashboardWarning 결선). */
  isShallow: boolean;
  /** 지금 다시 확인 — 조회가 끝나 배지가 바뀐 뒤 끝난다(설정 화면 [다시 확인]). 마운트 전·정지 뒤에는 바로 끝난다. */
  recheckNow: () => Promise<void>;
  /** 한 번 받기(재확인 없이) — 업데이트 진행 중 2초 간격 다시 연결 확인. 받지 못하면 null. */
  refresh: () => Promise<VersionPayload | null>;
}

export interface UseVersionCheckOptions {
  /** fetch 주입(테스트용) — 미지정 시 /api/version GET. */
  fetchVersion?: (opts?: FetchVersionOptions) => Promise<VersionPayload | null>;
  /** 폴링 주기(ms) — 미지정 시 10분. */
  intervalMs?: number;
}

/**
 * 버전 폴링 훅 — 마운트 시 폴링 시작, 언마운트 시 정지. 배지/캐시/shallow 를 state 로 노출.
 */
export function useVersionCheck(options: UseVersionCheckOptions = {}): UseVersionCheckResult {
  const { fetchVersion = defaultFetchVersion, intervalMs } = options;
  const [view, setView] = useState<VersionViewState>({ badge: 'loading' });
  const [cache, setCache] = useState<VersionPayload | null>(null);
  const [isShallow, setIsShallow] = useState(false);
  const ctrlRef = useRef<VersionCheckController | null>(null);

  useEffect(() => {
    const ctrl = createVersionCheckController({
      fetchVersion,
      onState: setView,
      onCache: setCache,
      onShallow: setIsShallow,
      intervalMs,
    });
    ctrlRef.current = ctrl;
    ctrl.start();
    return () => {
      ctrl.stop();
      ctrlRef.current = null;
    };
    // 마운트 1회 시작 / 언마운트 1회 정지. fetchVersion/intervalMs 는 안정 참조 가정(호출처 useMemo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recheckNow = useCallback(() => ctrlRef.current?.recheckNow() ?? Promise.resolve(), []);
  const refresh = useCallback(() => ctrlRef.current?.refresh() ?? Promise.resolve(null), []);
  return { view, cache, isShallow, recheckNow, refresh };
}
