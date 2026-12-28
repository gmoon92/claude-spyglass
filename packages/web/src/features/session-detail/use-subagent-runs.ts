/**
 * features/session-detail/use-subagent-runs.ts — 세션의 서브에이전트 실행별 실제 사용량 받기 (4.17 F26)
 *
 * 책임: GET /api/sessions/:id/subagent-usage 를 받아 SubagentRunsContext 로 내린다. 칩 계산은 subagent-chip-usage.ts.
 *  - 값 null = 아직 모름·읽지 못함 → 칩에 아무것도 붙이지 않는다('기록 없음' 과 구분, CON-019).
 *  - 세션이 바뀌면 null 로 비운 뒤 다시 받는다(다른 세션 값이 잠깐 보이지 않게).
 *  - refreshKey(새 턴)가 바뀌면 다시 받는다(같은 세션 요청이 진행 중이면 그 결과를 쓰고 새로 보내지 않는다). 실패하면 직전 값을 그대로 두고(빈 값으로 덮지 않음, ops #16 과 같은 원칙)
 *    SUBAGENT_RUNS_RETRY_MS 뒤 한 번 더 받는다.
 *
 * 호출 흐름: SessionDetailContainer → useSubagentRuns(sessionId, turns.length) → <SubagentRunsContext.Provider> → ChipFlow
 */
import { createContext, useEffect, useRef } from 'react';
import { z } from 'zod';
import { sameJson } from '../../lib/same-json';
import { readView, useKept, viewKey } from '../../stores/view-store';
import type { SubagentRun } from './subagent-chip-usage';

const DEFAULT_TIMEOUT_MS = 8000;
/** 실패한 뒤 한 번 더 받기까지 기다리는 시간. */
export const SUBAGENT_RUNS_RETRY_MS = 2000;

const RunSchema = z.object({
  agent_id: z.string(),
  agent_type: z.string(),
  agent_tool_use_id: z.string().nullable(),
  turn_id: z.string().nullable(),
  tokens_total: z.number(),
  first_at: z.number(),
}).passthrough();
const Envelope = z.object({ success: z.literal(true), data: z.array(RunSchema) }).passthrough();

/** 실패·모양 불일치는 null(읽지 못함). 실행이 없으면 빈 배열. */
export async function fetchSessionSubagentRuns(sessionId: string, signal?: AbortSignal): Promise<SubagentRun[] | null> {
  try {
    const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/subagent-usage`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) return null;
    const parsed = Envelope.safeParse(await res.json());
    return parsed.success ? parsed.data.data : null;
  } catch {
    return null;
  }
}

/** undefined = 아직 답을 기다린다, null = 읽지 못했다(또는 Provider 밖). */
export const SubagentRunsContext = createContext<SubagentRun[] | null | undefined>(null);

export function useSubagentRuns(sessionId: string | null | undefined, refreshKey: number): SubagentRun[] | null | undefined {
  const view = viewKey('subagent-runs', sessionId);
  const [kept, putRuns] = useKept<SubagentRun[]>(view);
  // 진행 중인 요청(세션당 하나). 같은 세션을 받는 중이면 턴 수가 바뀌어도 새로 보내지 않는다 —
  //   예전엔 처음 턴이 들어올 때(0 → N) 앞 요청을 취소하고 다시 보내 한 번 열 때 두 번 나갔다(5.0.0 S1 검토).
  //   취소는 세션이 바뀌거나 화면을 떠날 때만 한다.
  const inflight = useRef<{ sid: string; ctrl: AbortController; retry?: ReturnType<typeof setTimeout> } | null>(null);

  useEffect(() => () => {
    const cur = inflight.current;
    if (cur) { cur.ctrl.abort(); if (cur.retry) clearTimeout(cur.retry); }
    inflight.current = null;
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    const cur = inflight.current;
    if (cur && cur.sid !== sessionId) {
      cur.ctrl.abort();
      if (cur.retry) clearTimeout(cur.retry);
      inflight.current = null;
    }
    if (inflight.current) return; // 같은 세션 요청이 진행 중 — 그 결과를 쓴다.

    const entry: { sid: string; ctrl: AbortController; retry?: ReturnType<typeof setTimeout> } = { sid: sessionId, ctrl: new AbortController() };
    inflight.current = entry;
    const finish = () => { if (inflight.current === entry) inflight.current = null; };
    const apply = (runs: SubagentRun[] | null) => {
      if (entry.ctrl.signal.aborted) return;
      const old = readView(view)?.value as SubagentRun[] | undefined;
      putRuns(old && sameJson(old, runs) ? old : runs); // 새 배열을 주면 모든 턴의 칩이 다시 그려진다
    };
    void fetchSessionSubagentRuns(sessionId, entry.ctrl.signal).then((runs) => {
      if (entry.ctrl.signal.aborted) return;
      apply(runs);
      if (runs !== null) { finish(); return; }
      // 한 번 실패하면 잠시 뒤 한 번 더 — 실패한 채로 두면 새 턴이 올 때까지 칩이 빈다(5.0.0 S1 검토).
      entry.retry = setTimeout(() => {
        void fetchSessionSubagentRuns(sessionId, entry.ctrl.signal).then((again) => { apply(again); finish(); });
      }, SUBAGENT_RUNS_RETRY_MS);
    });
  }, [sessionId, refreshKey, view, putRuns]);

  return kept;
}
