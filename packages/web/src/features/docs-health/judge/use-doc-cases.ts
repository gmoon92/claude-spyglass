/**
 * features/docs-health/judge/use-doc-cases.ts — 문서 패널 5.1 판정 데이터 훅(HR3a·HR3b)
 *
 * 책임:
 *  - 문서·기간·프로젝트가 바뀌면 cases 를 다시 읽는다(다른 문서 값이 섞이지 않게 이전 값을 버린다).
 *  - judge(turn, verdict): 판정 저장 → 성공하면 '판정을 남겼습니다 · 되돌리기' 띠(5초)를 켜고 cases 를 다시 읽는다.
 *    다시 읽기 전에도 그 사례를 대기 목록에서 바로 뺀다(카드 내용만 즉시 교체 — 시안 동작 표).
 *    실패하면 빼 둔 사례를 되돌리고 failed 를 켠다.
 *  - undo(): 띠의 [되돌리기] — 판정을 지우고 다시 읽는다.
 *  - 서버에 이 기능이 없으면(404) status 'unavailable' — 패널은 5.0 순서로 그린다.
 *
 * 판정은 서버가 캐시하지 않으므로 저장 뒤 다시 읽기만 하면 히트율·넣을 말·기록이 바로 바뀐다(계약 합의).
 *
 * 의존성: react, lib/docs-health-cases-api.
 * 호출 흐름: DocsHealthDetail → useDocCases(docId, query) → JudgeCard·HitRate51·Suggest51·JudgedLog
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocsHealthQuery } from '../../../lib/docs-health-api';
import { deleteVerdict, fetchDocCases, saveVerdict, type DocCases, type Verdict } from '../../../lib/docs-health-cases-api';

/** 판정 뒤 '판정을 남겼습니다 · 되돌리기' 띠를 보이는 시간(기획 1절 3차). */
export const DONE_NOTICE_MS = 5000;

export type DocCasesStatus = 'loading' | 'ready' | 'unavailable' | 'unreadable';

export interface DocCasesState {
  status: DocCasesStatus;
  data: DocCases | null;
  /** 방금 남긴 판정(띠). 5초 뒤 또는 되돌리면 null. */
  done: { turnId: string; verdict: Verdict } | null;
  /** 판정 저장·되돌리기가 실패했다. 다음 판정을 누르면 지운다. */
  failed: boolean;
  judge: (turnId: string, verdict: Verdict) => void;
  undo: () => void;
  reload: () => void;
}

/** enabled=false 면 읽지 않고 loading 으로 둔다(문서 건강 본 응답이 와서 기간을 알기 전). */
export function useDocCases(docId: number, query: DocsHealthQuery, enabled = true): DocCasesState {
  const { from, to, project } = query;
  const key = JSON.stringify([docId, from ?? null, to ?? null, project ?? null]);
  const [state, setState] = useState<{ key: string; status: DocCasesStatus; data: DocCases | null }>({ key, status: 'loading', data: null });
  const [nonce, setNonce] = useState(0);
  const [done, setDone] = useState<DocCasesState['done']>(null);
  const [failed, setFailed] = useState(false);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    setState((prev) => (prev.key === key ? prev : { key, status: 'loading', data: null }));
    if (!enabled) return undefined;
    const ctrl = new AbortController();
    void fetchDocCases(docId, { from, to, project }, ctrl.signal).then((r) => {
      if (ctrl.signal.aborted) return;
      // 다시 읽다 실패하면 보던 값을 둔다(띠·카드가 사라지지 않게). 처음 읽기면 실패 상태.
      setState((prev) => {
        if (r.kind === 'ready') return { key, status: 'ready', data: r.data };
        if (prev.key === key && prev.status === 'ready') return prev;
        return { key, status: r.kind, data: null };
      });
    });
    return () => ctrl.abort();
  }, [key, nonce, docId, from, to, project, enabled]);

  // 다른 문서로 옮기면 띠·실패 표시를 지운다.
  useEffect(() => {
    setDone(null);
    setFailed(false);
  }, [docId]);
  useEffect(() => () => clearTimeout(doneTimer.current), []);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const judge = useCallback((turnId: string, verdict: Verdict) => {
    setFailed(false);
    let removed: DocCases | null = null;
    setState((prev) => {
      if (!prev.data) return prev;
      removed = prev.data;
      return { ...prev, data: { ...prev.data, pending: prev.data.pending.filter((c) => c.turn_id !== turnId) } };
    });
    void saveVerdict({ turn_id: turnId, doc_id: docId, verdict }).then((ok) => {
      if (!ok) {
        const back = removed;
        if (back) setState((prev) => (prev.key === key ? { ...prev, data: back } : prev));
        setFailed(true);
        return;
      }
      clearTimeout(doneTimer.current);
      setDone({ turnId, verdict });
      doneTimer.current = setTimeout(() => setDone(null), DONE_NOTICE_MS);
      reload();
    });
  }, [docId, key, reload]);

  const undo = useCallback(() => {
    if (!done) return;
    clearTimeout(doneTimer.current);
    const turnId = done.turnId;
    setDone(null);
    void deleteVerdict(turnId, docId).then((ok) => {
      if (!ok) setFailed(true);
      reload();
    });
  }, [done, docId, reload]);

  const current = state.key === key ? state : { status: 'loading' as const, data: null };
  return { status: current.status, data: current.data, done, failed, judge, undo, reload };
}
