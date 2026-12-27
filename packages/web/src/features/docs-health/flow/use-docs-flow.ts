/**
 * features/docs-health/flow/use-docs-flow.ts — 연계 흐름 읽기 훅(5.1 HR4)
 *
 *  - useDocsFlow(query): 기간·프로젝트가 바뀌면 이전 값을 버리고 다시 읽는다. 서버가 계산 중(202)이면 retry_after_ms 마다
 *    다시 읽고, COMPUTING_GIVE_UP_MS 를 넘으면 읽지 못함. 지난 값(stale)은 보이며 한 번 더 읽는다.
 *    404 = 이 기능이 없는 옛 서버 → 'unavailable'(부품이 절을 그리지 않는다).
 *  - useFlowEvidence(key, query): 선을 고르면 그 근거 묶음을 읽는다. key 가 바뀌면 이전 것을 버린다.
 * 서버가 같은 매개변수를 5분 캐시하므로 주기 재조회는 두지 않는다.
 *
 * 의존성: react, lib/docs-health-api(COMPUTING_GIVE_UP_MS), lib/docs-health-flow-api.
 */
import { useCallback, useEffect, useState } from 'react';
import { COMPUTING_GIVE_UP_MS, type DocsHealthQuery } from '../../../lib/docs-health-api';
import { fetchDocsFlow, fetchFlowEvidence, type DocsFlow, type FlowEvidence } from '../../../lib/docs-health-flow-api';

/** 근거 턴 한 번에 읽는 수 — [모두 보기] 는 최대 100. */
export const EVIDENCE_FIRST = 5;
export const EVIDENCE_ALL = 100;

export type FlowStatus = 'loading' | 'ready' | 'unreadable' | 'unavailable';

export interface DocsFlowState {
  status: FlowStatus;
  data: DocsFlow | null;
  retry: () => void;
}

export function useDocsFlow(query: DocsHealthQuery, enabled = true): DocsFlowState {
  const { from, to, project } = query;
  const key = JSON.stringify([from ?? null, to ?? null, project ?? null]);
  const [state, setState] = useState<{ key: string; status: FlowStatus; data: DocsFlow | null }>({ key, status: 'loading', data: null });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    setState((prev) => (prev.key === key ? { ...prev, status: prev.data ? prev.status : 'loading' } : { key, status: 'loading', data: null }));
    if (!enabled) return undefined;
    const ctrl = new AbortController();
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = (): void => {
      void fetchDocsFlow({ from, to, project }, ctrl.signal).then((r) => {
        if (ctrl.signal.aborted) return;
        if (r.kind === 'ready') {
          setState({ key, status: 'ready', data: r.data });
          // 서버가 끝내 새 값을 못 내면(읽지 못하는 규칙 파일 등) 계산 중과 같은 시간까지만 다시 읽고 보던 값을 둔다.
          if (r.stale && Date.now() - started <= COMPUTING_GIVE_UP_MS) timer = setTimeout(run, r.retryAfterMs);
        } else if (r.kind === 'computing') {
          if (Date.now() - started > COMPUTING_GIVE_UP_MS) setState((p) => (p.data ? p : { key, status: 'unreadable', data: null }));
          else timer = setTimeout(run, r.retryAfterMs);
        } else {
          // 다시 읽다 실패하면 보던 값을 둔다.
          setState((p) => (p.key === key && p.data ? p : { key, status: r.kind, data: null }));
        }
      });
    };
    run();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [key, nonce, from, to, project, enabled]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { status: state.key === key ? state.status : 'loading', data: state.key === key ? state.data : null, retry };
}

export interface FlowEvidenceState {
  status: 'idle' | 'loading' | 'ready' | 'unreadable';
  data: FlowEvidence | null;
}

export function useFlowEvidence(flowKey: string | null, query: DocsHealthQuery, limit: number): FlowEvidenceState {
  const { from, to, project } = query;
  const key = JSON.stringify([flowKey, from ?? null, to ?? null, project ?? null, limit]);
  const [state, setState] = useState<{ key: string } & FlowEvidenceState>({ key, status: flowKey ? 'loading' : 'idle', data: null });

  useEffect(() => {
    if (!flowKey) {
      setState({ key, status: 'idle', data: null });
      return undefined;
    }
    // 같은 선의 [모두 보기]는 보던 목록을 두고 늘린다(깜박임 없이).
    setState((p) => ({ key, status: 'loading', data: p.data?.key === flowKey ? p.data : null }));
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = (): void => {
      void fetchFlowEvidence(flowKey, { from, to, project }, limit, ctrl.signal).then((r) => {
        if (ctrl.signal.aborted) return;
        if (r.kind === 'ready') setState({ key, status: 'ready', data: r.data });
        else if (r.kind === 'computing') timer = setTimeout(run, r.retryAfterMs);
        else setState({ key, status: 'unreadable', data: null });
      });
    };
    run();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [key, flowKey, from, to, project, limit]);

  if (state.key !== key) return { status: flowKey ? 'loading' : 'idle', data: flowKey && state.data?.key === flowKey ? state.data : null };
  return { status: state.status, data: state.data };
}
