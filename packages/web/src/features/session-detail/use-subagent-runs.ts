/**
 * features/session-detail/use-subagent-runs.ts — 세션의 서브에이전트 실행별 실제 사용량 받기 (4.17 F26)
 *
 * 책임: GET /api/sessions/:id/subagent-usage 를 받아 SubagentRunsContext 로 내린다. 칩 계산은 subagent-chip-usage.ts.
 *  - 값 null = 아직 모름·읽지 못함 → 칩에 아무것도 붙이지 않는다('기록 없음' 과 구분, CON-019).
 *  - 세션이 바뀌면 null 로 비운 뒤 다시 받는다(다른 세션 값이 잠깐 보이지 않게).
 *  - refreshKey(턴 수)가 바뀌면 다시 받는다. 실패하면 직전 값을 그대로 둔다(빈 값으로 덮지 않음, ops #16 과 같은 원칙).
 *
 * 호출 흐름: SessionDetailContainer → useSubagentRuns(sessionId, turns.length) → <SubagentRunsContext.Provider> → ChipFlow
 */
import { createContext, useEffect, useState } from 'react';
import { z } from 'zod';
import type { SubagentRun } from './subagent-chip-usage';

const DEFAULT_TIMEOUT_MS = 8000;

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
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/subagent-usage`, {
      signal: signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const parsed = Envelope.safeParse(await res.json());
    return parsed.success ? parsed.data.data : null;
  } catch {
    return null;
  }
}

export const SubagentRunsContext = createContext<SubagentRun[] | null>(null);

export function useSubagentRuns(sessionId: string | null | undefined, refreshKey: number): SubagentRun[] | null {
  const [state, setState] = useState<{ sessionId: string | null; runs: SubagentRun[] | null }>({ sessionId: null, runs: null });

  useEffect(() => {
    if (!sessionId) return;
    const ctrl = new AbortController();
    void fetchSessionSubagentRuns(sessionId, ctrl.signal).then((runs) => {
      if (ctrl.signal.aborted) return;
      setState((prev) => (runs === null && prev.sessionId === sessionId ? prev : { sessionId, runs }));
    });
    return () => ctrl.abort();
  }, [sessionId, refreshKey]);

  return sessionId && state.sessionId === sessionId ? state.runs : null;
}
