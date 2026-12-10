/**
 * features/session-detail/detail-view.ts — 세션 로드 오케스트레이션 로직 (P3-07)
 *
 * 원본: assets/js/views/detail-view.js#loadSession (detail-view.js:24) 의 *네트워크/부수효과* 부.
 * 이식 형태(§2.3 + hooks-api 패턴):
 *  - parseAnomaliesResponse: 단건 /api/sessions/:id envelope → {bloatedSys, ctxSat, turnCount} 순수 추출
 *    (원본 detail-view.js:83-85). DOM·fetch 무관 → 단위 테스트 가능.
 *  - useSessionLoad: AbortController + 단건 anomaly fetch + anomaly-store 갱신(원본 loadSession 비동기
 *    IIFE :78-99). 세션 변경/언마운트 시 abort.
 *
 * A-2(CustomEvent 제거): 과거 'session-anomalies-loaded' document CustomEvent + assets anomaly-cache
 *  Map 으로 사이드바·헤더를 동기화하던 경로를 stores/anomaly-store(Zustand) 단일 SSoT 로 일원화한다.
 *  store.setBloatedSysFor 갱신이 곧 구독 소비처(사이드바 dot)의 재렌더 신호다(전역 이벤트버스 폐기).
 *
 * ★순환 가드(§5)★: 본 모듈은 turn-views.js / 루트 session-detail.js facade 를 import 하지 않는다.
 *
 * @module features/session-detail/detail-view
 */
import { useEffect, useRef } from 'react';
import { useAnomalyStore } from '../../stores/anomaly-store';
import { useSSEStore, type SSEStoreState } from '../../stores/sse-store';
import { sessionAliasOf, sessionTitleOf, type SessionAlias, type SessionTitle } from './session-title';

/** 단건 응답에서 추출한 anomaly 묶음. */
export interface SessionAnomalies {
  bloatedSys: unknown;
  contextSaturation: unknown;
  turnCount: number | null;
  /** 세션 제목 = 첫 사람 입력(4.17 F31). 같은 단건 응답에 실려 와 머리가 따로 받지 않는다. */
  title: SessionTitle;
  /** 가리기 별칭 번호(4.17 E5). */
  alias: SessionAlias;
}

/**
 * 단건 /api/sessions/:id envelope → anomaly 추출(원본 detail-view.js:83-85).
 *  - anomalies.bloated_sys 우선, 없으면 data.bloated_sys 평면 폴백.
 *  - turn_count 는 유한수일 때만 채택.
 */
export function parseAnomaliesResponse(json: unknown): SessionAnomalies {
  const data = (json as { data?: Record<string, unknown> } | null)?.data ?? null;
  if (!data) return { bloatedSys: null, contextSaturation: null, turnCount: null, title: { state: 'unknown' }, alias: { session: null, project: null } };
  const anomalies = (data.anomalies as Record<string, unknown> | undefined) ?? undefined;
  const bloatedSys = anomalies?.bloated_sys ?? data.bloated_sys ?? null;
  const contextSaturation = anomalies?.context_saturation ?? null;
  const tc = data.turn_count;
  const turnCount = typeof tc === 'number' && Number.isFinite(tc) ? tc : null;
  return { bloatedSys, contextSaturation, turnCount, title: sessionTitleOf(data), alias: sessionAliasOf(data) };
}

/** useSessionLoad 콜백 — anomaly 도착 시 헤더 갱신 위임(순환 차단: store/detail 측이 주입). */
export interface UseSessionLoadOptions {
  /** anomaly 단건 fetch 완료 시 호출(파싱 결과 전달). */
  onAnomalies?: (a: SessionAnomalies) => void;
  /**
   * 값이 바뀌면 같은 세션도 다시 받는다(예: 턴 수). 컨텍스트 도넛이 세션을 처음 열 때 값에 멈추지 않게 한다
   * (ux-clarity A5). 미지정이면 세션이 바뀔 때만 받는다.
   */
  refreshKey?: unknown;
}

/**
 * 실시간 다시 받기 디바운스(ms). 스트리밍 중에는 proxy 요청이 몇 초 간격으로 이어지므로 모았다가 한 번 받는다.
 */
export const SESSION_ANOMALY_REFRESH_MS = 1_000;

/** 단건 anomaly fetch → anomaly-store 갱신 + 콜백. abort 는 조용히 무시한다. */
async function loadAnomalies(
  sessionId: string,
  signal: AbortSignal,
  onAnomalies: ((a: SessionAnomalies) => void) | undefined,
): Promise<void> {
  try {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { signal });
    if (!res.ok) return;
    const json = await res.json();
    if (signal.aborted) return;
    const a = parseAnomaliesResponse(json);
    // SSoT 갱신 → 사이드바·차트·헤더 동일 데이터 참조(원본 :88). store 갱신이 곧 재렌더 신호.
    useAnomalyStore.getState().setBloatedSysFor(sessionId, a.bloatedSys);
    onAnomalies?.(a);
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') return;
  }
}

/**
 * 이 세션의 "값이 바뀌었을 수 있다" 신호 — 최신 proxy 요청 id + 압축 시작 횟수를 이은 문자열.
 * 원시 문자열이라 zustand selector 로 그대로 구독해도 같은 값이면 재렌더하지 않는다.
 */
function sessionChangeKeyOf(
  s: Pick<SSEStoreState, 'proxyFeed' | 'compactSignals'>,
  sessionId: string | null | undefined,
): string {
  if (!sessionId) return '';
  const hit = s.proxyFeed.find((p) => (p as { session_id?: unknown }).session_id === sessionId);
  return `${hit ? String(hit.id) : ''}|${s.compactSignals[sessionId] ?? 0}`;
}

/**
 * useSessionLoad — 선택 세션의 단건 anomaly 를 비동기 로드해 캐시·이벤트·콜백으로 전파.
 *  - 원본 loadSession 의 비동기 IIFE(:78-99) 대응. 세션 id 변경/언마운트 시 직전 요청 abort.
 *  - 초기(요청 전): anomaly-store 를 null 로 갱신해 이전 세션 잔재 제거(원본 :75-77).
 *  - 성공: anomaly-store.setBloatedSysFor + onAnomalies 콜백(store 갱신이 사이드바 dot 재렌더 신호).
 *  - 실시간: 이 세션의 new_proxy_request·압축 시작(session_update 'compacting') 신호가 오면
 *    SESSION_ANOMALY_REFRESH_MS 동안 모았다가 다시 받는다 — 압축 뒤 컨텍스트 배지가 화면을 다시 고르지 않아도 바뀐다.
 *    다시 받을 때는 잔재 제거(null)를 하지 않아 배지가 깜빡이지 않는다.
 *  - refreshKey(호출부, 예: 턴 수)가 바뀌어도 같은 세션을 다시 받는다(ux-clarity A5 도넛).
 *
 * @param sessionId 현재 선택 세션(falsy 면 no-op).
 * @param opts onAnomalies 콜백.
 */
export function useSessionLoad(sessionId: string | null | undefined, opts: UseSessionLoadOptions = {}): void {
  const { onAnomalies, refreshKey } = opts;
  const changeKey = useSSEStore((s) => sessionChangeKeyOf(s, sessionId));
  // 세션을 고른 시점의 신호 값 — 이 값에서 바뀌었을 때만 다시 받는다.
  const baselineRef = useRef<{ sessionId: string | null | undefined; key: string } | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    const controller = new AbortController();
    baselineRef.current = { sessionId, key: sessionChangeKeyOf(useSSEStore.getState(), sessionId) };

    // 이전 세션 잔재 제거 — 단건 fetch 도착 전까지 빈 상태(원본 :75-77).
    useAnomalyStore.getState().setBloatedSysFor(sessionId, null);
    void loadAnomalies(sessionId, controller.signal, onAnomalies);

    return () => controller.abort();
  }, [sessionId, onAnomalies, refreshKey]);

  useEffect(() => {
    if (!sessionId) return;
    const base = baselineRef.current;
    if (!base || base.sessionId !== sessionId || base.key === changeKey) return;
    base.key = changeKey;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void loadAnomalies(sessionId, controller.signal, onAnomalies);
    }, SESSION_ANOMALY_REFRESH_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [sessionId, changeKey, onAnomalies]);
}

