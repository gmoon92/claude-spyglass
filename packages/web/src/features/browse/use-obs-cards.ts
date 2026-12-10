// features/browse/use-obs-cards.ts — 좌측 사이드바 하단 통계카드 3종 데이터 로드 훅
//
// 원본: assets/js/api.js fetchObservability(:323-355) — burn-rate / cache-trend / sessions/active
//   3종을 Promise.all 로 모아 renderBurnRate / renderCacheHealth / renderLivePulse 에 dispatch.
//   본 훅은 그 fetch + payload 합성만 담당(렌더는 ObsPanel 카드). 사이드이펙트는 훅 내부에만.
//
// 데이터 역전(P3 동형): fetch → raw payload state. ObsPanel 카드는 이 payload 를 controlled props 로 받음.
//   - burn-rate / cache-trend 응답 data 는 BurnRatePayload / CacheHealthPayload 와 구조 동치(curl 확인).
//   - sessions/active 는 세션 배열 → LivePulsePayload 로 합성(원본 api.js:344-350 1:1):
//       active_count = 배열 길이, last_event_ts = max(last_activity_at), recent_calls = [] (Phase 2 미구현).
//
// 갱신 주기: 원본은 fetchDashboard(SSE/주기) 트리거에 편승해 fetchObservability 를 호출했다.
//   React 계층 분리상 본 훅은 마운트 1회 + 자체 interval 폴링(기본 30s)으로 동치 신선도 유지.
//   AbortController 로 in-flight 취소, 언마운트 시 interval clear.
//
// SSR 안전: useEffect 는 renderToStaticMarkup 에서 미발화 → fetch 미생성(테스트 안전, use-version-check 선례).

import { useEffect, useState } from 'react';
import type { BurnRatePayload, CacheHealthPayload, LivePulsePayload } from '../dashboard/obs-card-data';
import { useSSEStore } from '../../stores/sse-store';
import { useAppStore } from '../../stores/app-store';
import { projectFilterOf } from './project-filter';

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_INTERVAL_MS = 30_000;

/** /api/sessions/active 응답 1행(LivePulse 합성 입력). 원본 api.js activeArr 요소. */
interface ActiveSessionRow {
  last_activity_at?: number | null;
}

/**
 * envelope { success, data } unwrap. 실패(HTTP/!success/네트워크/타임아웃)는 failed=true 로 실제 빈 값과 구분한다(ops #15).
 */
async function safeJson<T>(path: string, signal: AbortSignal): Promise<{ data: T | null; failed: boolean }> {
  try {
    const res = await fetch(path, { signal });
    if (!res.ok) return { data: null, failed: true };
    const json = (await res.json()) as { success?: boolean; data?: T };
    if (!json.success) return { data: null, failed: true };
    return { data: (json.data ?? null) as T | null, failed: false };
  } catch {
    return { data: null, failed: true };
  }
}

/** sessions/active 배열 → LivePulsePayload 합성(원본 api.js:344-350 1:1). */
export function toLivePulse(active: ActiveSessionRow[] | null): LivePulsePayload | null {
  const arr = Array.isArray(active) ? active : [];
  const lastEventTs = arr.reduce((m, s) => Math.max(m, s.last_activity_at || 0), 0) || null;
  return { active_count: arr.length, last_event_ts: lastEventTs, recent_calls: [] };
}

export interface ObsCardsState {
  burnRate: BurnRatePayload | null;
  cacheHealth: CacheHealthPayload | null;
  livePulse: LivePulsePayload | null;
  /** 카드별 마지막 조회 실패 여부(ops #15). 실패하면 직전 값을 그대로 두고 이 값만 올린다. */
  failed: { burnRate: boolean; cacheHealth: boolean; livePulse: boolean };
  /** 첫 응답 전 — 카드는 "데이터 없음" 대신 스켈레톤(없음과 아직 모름을 다른 모양으로, CON-019). */
  loading: boolean;
}

export interface UseObsCardsOptions {
  /** 폴링 주기(ms) — 미지정 시 30s. 0/음수면 1회만(폴링 없음). */
  intervalMs?: number;
}

/**
 * 통계카드 3종(Burn Rate / Cache Health / Live Pulse) 데이터 로드 훅.
 *  - 마운트 1회 즉시 로드 + intervalMs 주기 갱신.
 *  - 각 tick 은 AbortController 로 in-flight 취소(중첩 방지), 언마운트 시 interval clear.
 *  - 부분 실패 안전: 한 엔드포인트 실패가 다른 카드를 막지 않음(safeJson null 폴백).
 */
export function useObsCards(options: UseObsCardsOptions = {}): ObsCardsState {
  const { intervalMs = DEFAULT_INTERVAL_MS } = options;
  const [state, setState] = useState<ObsCardsState>({
    burnRate: null,
    cacheHealth: null,
    livePulse: null,
    failed: { burnRate: false, cacheHealth: false, livePulse: false },
    loading: true,
  });
  // SSE 재연결·[다시 시도] 신호(ops #14·#15) — 바뀌면 바로 다시 읽는다.
  const resyncs = useSSEStore((s) => s.resyncs);
  // 프로젝트 필터 — 대시보드 나머지와 같은 출처(스토어 selectedProject). 고르면 카드 3장도 그 프로젝트로 좁혀진다.
  const project = useAppStore((s) => projectFilterOf(s.selectedProject));

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let inflight: AbortController | null = null;
    let cancelled = false;

    const load = async (): Promise<void> => {
      inflight?.abort();
      const ctrl = new AbortController();
      inflight = ctrl;
      const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(DEFAULT_TIMEOUT_MS)]);
      const q = project ? `?project=${encodeURIComponent(project)}` : '';
      const [burn, cache, active] = await Promise.all([
        safeJson<BurnRatePayload>(`/api/metrics/burn-rate${q}`, signal),
        safeJson<CacheHealthPayload>(`/api/metrics/cache-trend${q}`, signal),
        safeJson<ActiveSessionRow[]>(`/api/sessions/active${q}`, signal),
      ]);
      if (cancelled || ctrl.signal.aborted) return;
      // 실패한 카드는 직전 값을 둔다(활성 세션 카드는 실패를 "0개" 로 합성하지 않는다).
      setState((prev) => ({
        burnRate: burn.failed ? prev.burnRate : burn.data,
        cacheHealth: cache.failed ? prev.cacheHealth : cache.data,
        livePulse: active.failed ? prev.livePulse : toLivePulse(active.data),
        failed: { burnRate: burn.failed, cacheHealth: cache.failed, livePulse: active.failed },
        loading: false,
      }));
    };

    void load();
    if (intervalMs > 0) {
      timer = setInterval(() => void load(), intervalMs);
    }

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      inflight?.abort();
    };
    // 마운트 시작 / 언마운트 정지 + 재연결·다시 시도 신호(resyncs)·프로젝트 필터가 바뀔 때마다 다시 시작.
    //   intervalMs 는 안정 참조 가정.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resyncs, project]);

  return state;
}
