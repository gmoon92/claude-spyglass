/**
 * features/docs-health/judge/use-doc-cases.ts — 문서 패널 5.1 판정 데이터 훅(HR3a·HR3b)
 *
 * 책임:
 *  - 문서·기간·프로젝트가 바뀌면 cases 를 다시 읽는다(다른 문서 값이 섞이지 않게 이전 값을 버린다).
 *  - judge(turn, verdict): 판정 저장 → 성공하면 '판정을 남겼습니다 · 되돌리기' 띠(5초)를 켜고 cases 를 다시 읽는다.
 *    다시 읽기 전에도 그 사례를 대기 목록에서 바로 뺀다(카드 내용만 즉시 교체 — 시안 동작 표).
 *    실패하면 빼 둔 사례를 되돌리고 failed 를 켠다.
 *    저장 중에는 다음 판정을 받지 않는다(busy) — 빠르게 두 번 누르면 낙관적으로 바로 뜬 다음 카드까지 판정되던 버그(5.1.0 검증).
 *  - 규칙을 다 읽지 못한 값(rules_unread)이면 그 값을 보이며 다 읽은 값이 올 때까지 다시 읽는다.
 *  - undo(): 띠의 [되돌리기] — 판정을 지우고 다시 읽는다.
 *  - 서버에 이 기능이 없으면(404) status 'unavailable' — 패널은 5.0 순서로 그린다.
 *
 * 판정은 서버가 캐시하지 않으므로 저장 뒤 다시 읽기만 하면 히트율·넣을 말·기록이 바로 바뀐다(계약 합의).
 *
 * 의존성: react, lib/docs-health-cases-api.
 * 호출 흐름: DocsHealthDetail → useDocCases(docId, query) → JudgeCard·HitRate51·Suggest51·JudgedLog
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useScreenEffect } from '../../../lib/screen-visible';
import { putView, readView, viewKey } from '../../../stores/view-store';
import type { DocsHealthQuery } from '../../../lib/docs-health-api';
import { deleteVerdict, fetchDocCases, saveVerdict, type DocCases, type DocRead, type Verdict } from '../../../lib/docs-health-cases-api';

/** 판정 뒤 '판정을 남겼습니다 · 되돌리기' 띠를 보이는 시간(기획 1절 3차). */
export const DONE_NOTICE_MS = 5000;

export type DocCasesStatus = 'loading' | 'ready' | 'unavailable' | 'unreadable';

export interface DocCasesState {
  status: DocCasesStatus;
  data: DocCases | null;
  /** 다시 읽다 실패해 보던 값(data)을 두고 있다. 판정 저장 실패(failed)와 다르다. */
  readFailed: boolean;
  /** 이 값의 열쇠 — 센 시각(components/AsOf)을 찾는다. */
  view: string;
  /** 방금 남긴 판정(띠). 5초 뒤 또는 되돌리면 null. */
  done: { turnId: string; verdict: Verdict } | null;
  /** 판정 저장·되돌리기가 실패했다. 다음 판정을 누르면 지운다. */
  failed: boolean;
  /** 판정 저장 중 — 이동안 judge 는 무시되고 카드는 답 단추를 막는다. */
  busy: boolean;
  judge: (turnId: string, verdict: Verdict) => void;
  undo: () => void;
  reload: () => void;
  /** 판정을 저장하거나 되돌릴 때마다 바뀐다 — 판정 수를 따로 읽는 칸(프로젝트 비교)이 다시 읽는 신호. */
  revision: number;
}

/** enabled=false 면 읽지 않고 loading 으로 둔다(문서 건강 본 응답이 와서 기간을 알기 전). */
export function useDocCases(docId: number, query: DocsHealthQuery, enabled = true, rangeName?: string): DocCasesState {
  const { from, to, project } = query;
  const key = JSON.stringify([docId, from ?? null, to ?? null, project ?? null]);
  const view = viewKey('doc-cases', docId, rangeName ?? `${from}-${to}`, project);
  /** 같은 조건의 지난 값이 있으면 그것부터 — 문서를 다시 열 때 카드가 비었다 차지 않는다. */
  const initial = (): { key: string; status: DocCasesStatus; data: DocCases | null; readFailed?: boolean } => {
    const kept = readView(view)?.value as DocCases | undefined;
    return kept ? { key, status: 'ready', data: kept } : { key, status: 'loading', data: null };
  };
  const [state, setState] = useState(initial);
  const [nonce, setNonce] = useState(0);
  // 띠·실패는 그 판정을 남긴 문서의 것 — 저장이 끝나기 전에 다른 문서로 옮기면 거기에 띄우지 않는다(되돌리기가 엉뚱한 문서를 지웠다).
  const [doneAt, setDone] = useState<{ docId: number; turnId: string; verdict: Verdict } | null>(null);
  const [failedDoc, setFailedDoc] = useState<number | null>(null);
  const done = doneAt?.docId === docId ? doneAt : null;
  const failed = failedDoc === docId;
  const doneTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // 같은 틱 안의 두 번째 클릭은 다시 그리기 전이라 state 로는 못 막는다 — ref 로 바로 막고, busy 는 화면용.
  //   저장 중인 요청의 key 를 둔다(null = 저장 중 아님) — 저장하는 동안 다른 문서로 옮기면 그 문서의 값은 버리지 않는다.
  const saving = useRef<string | null>(null);
  const dataRef = useRef<DocCases | null>(null);
  const [busy, setBusy] = useState(false);

  useScreenEffect(() => {
    setState((prev) => (prev.key !== key ? initial() : prev.readFailed ? { ...prev, readFailed: false } : prev));
    if (!enabled) return undefined;
    const ctrl = new AbortController();
    const show = (r: DocRead<DocCases>): void => {
      // 저장하는 동안 온 값에는 방금 판정한 사례가 대기에 남아 있을 수 있다 — 버린다. 저장이 끝나면 다시 읽는다.
      if (ctrl.signal.aborted || saving.current === key) return;
      if (r.kind === 'ready') putView(view, r.data);
      // 다시 읽다 실패하면 보던 값을 둔다(띠·카드가 사라지지 않게). 처음 읽기면 실패 상태.
      setState((prev) => {
        if (r.kind === 'ready') return { key, status: 'ready', data: r.data };
        if (prev.key === key && prev.status === 'ready') return { ...prev, readFailed: true };
        return { key, status: r.kind, data: null };
      });
    };
    void fetchDocCases(docId, { from, to, project }, ctrl.signal, (data) => show({ kind: 'ready', data })).then(show);
    return () => ctrl.abort();
  }, [key, nonce, docId, from, to, project, enabled]);

  // 화면에 있는 값을 그대로 둔다 — 방금 판정해 뺀 사례가 다시 열 때 대기에 되살아나지 않는다. 새로 센 것이 아니라 센 시각은 그대로다.
  useEffect(() => {
    if (state.key !== key || state.status !== 'ready' || !state.data) return;
    const kept = readView(view);
    if (kept?.value !== state.data) putView(view, state.data, kept?.at);
  }, [state, key, view]);

  // 다른 문서로 옮기면 띠·실패 표시를 지운다.
  useEffect(() => {
    setDone(null);
    setFailedDoc(null);
  }, [docId]);
  useEffect(() => () => clearTimeout(doneTimer.current), []);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const judge = useCallback((turnId: string, verdict: Verdict) => {
    if (saving.current !== null) return;
    saving.current = key;
    setBusy(true);
    setFailedDoc(null);
    // 되돌릴 값은 지금 그린 값(ref)으로 잡는다 — setState 함수 안에서 잡으면 React 가 그 함수를 늦게 돌릴 때
    //   (앞에 다른 갱신이 쌓여 있으면 다음 렌더로 미룸) 저장 실패 시 되돌릴 값이 비어 있다.
    const removed = dataRef.current;
    setState((prev) => {
      if (!prev.data) return prev;
      return { ...prev, data: { ...prev.data, pending: prev.data.pending.filter((c) => c.turn_id !== turnId) } };
    });
    void saveVerdict({ turn_id: turnId, doc_id: docId, verdict }).then((ok) => {
      saving.current = null;
      setBusy(false);
      if (!ok) {
        const back = removed;
        if (back) setState((prev) => (prev.key === key ? { ...prev, data: back } : prev));
        setFailedDoc(docId);
        reload();
        return;
      }
      clearTimeout(doneTimer.current);
      setDone({ docId, turnId, verdict });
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
      if (!ok) setFailedDoc(docId);
      reload();
    });
  }, [done, docId, reload]);

  const current = state.key === key ? state : initial();
  dataRef.current = current.data;
  return { status: current.status, data: current.data, readFailed: current.readFailed ?? false, view, done, failed, busy, judge, undo, reload, revision: nonce };
}
