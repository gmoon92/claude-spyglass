/**
 * lib/turn-failures-api.ts — 세션 하나의 「같은 도구 연속 실패」를 턴별로 읽기 (5.2 S19 실패 턴 접힘)
 *
 * 왜 따로 두나:
 *  - 턴 응답(GET /api/sessions/:id/turns)의 도구 행에는 실패 표시가 없다. 실패는 claude_events(PostToolUseFailure)에만 있고,
 *    서버 마찰 집계가 이를 연속 실패 묶음으로 만든다(storage queries/friction.ts getFrictionSummary).
 *  - turns=1 을 주면 묶음마다 첫 실패가 든 턴(first_turn_id)이 붙는다(locateRepeatTurns). 흐름 탭은 그 턴에 접힌 실패를 단다.
 *  - 상세 머리 배지(friction-api.ts, 4c 몫)는 세션 단위로 합치므로 턴을 모른다 — 같은 응답 모양을 턴 기준으로 다시 묶는다.
 *
 * 규칙:
 *  - 묶음은 첫 실패가 든 턴 하나에만 단다(여러 턴에 걸쳐도). 턴을 모르면(first_turn_id null) 버린다.
 *  - 한 턴에 같은 도구 묶음이 여럿이면 한 줄로 합치고 가장 긴 연속을 남긴다.
 *  - 마지막 오류문(top_failing_tools.last_error)은 도구 단위라 그 묶음의 오류가 아닐 수 있다 — 화면은 「마지막 오류」로만 부른다.
 *  - 모양이 틀리거나 요청이 실패하면 null — 실패 접힘만 조용히 빠진다(가짜 0 없음).
 *
 * 호출 흐름: FlowPane → useTurnFailures(sessionId) → GET /api/friction?session_id=&from=0&turns=1 → parseTurnFailures
 */
import { useEffect } from 'react';
import { useKept, viewKey } from '../stores/view-store';

/** 한 턴에서 일어난 같은 도구 연속 실패 한 줄. */
export interface TurnFailure {
  tool: string;
  streak: number;
  /** 그 도구의 마지막 오류문(서버가 첫 줄 200자로 자른 것). 경로가 섞일 수 있어 가리기 대상이다. */
  lastError: string | null;
}

export type TurnFailures = ReadonlyMap<string, TurnFailure[]>;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** 응답 data → turn_id 별 연속 실패. 모양이 틀리면 null. */
export function parseTurnFailures(raw: unknown, sessionId: string): TurnFailures | null {
  if (!isObj(raw) || !Array.isArray(raw.repeated_failures)) return null;
  const lastErrors = new Map<string, string | null>();
  for (const t of Array.isArray(raw.top_failing_tools) ? raw.top_failing_tools : []) {
    if (isObj(t) && typeof t.tool_name === 'string') {
      lastErrors.set(t.tool_name, typeof t.last_error === 'string' ? t.last_error : null);
    }
  }
  const out = new Map<string, TurnFailure[]>();
  for (const r of raw.repeated_failures) {
    if (!isObj(r) || r.session_id !== sessionId) continue;
    if (typeof r.tool_name !== 'string' || typeof r.first_turn_id !== 'string') continue;
    const streak = typeof r.streak === 'number' && Number.isFinite(r.streak) ? r.streak : 0;
    if (streak <= 0) continue;
    const list = out.get(r.first_turn_id) ?? [];
    const seen = list.find((f) => f.tool === r.tool_name);
    if (seen) seen.streak = Math.max(seen.streak, streak);
    else list.push({ tool: r.tool_name, streak, lastError: lastErrors.get(r.tool_name) ?? null });
    out.set(r.first_turn_id, list);
  }
  for (const list of out.values()) list.sort((a, b) => b.streak - a.streak);
  return out;
}

const DEFAULT_TIMEOUT_MS = 8000;

/** 세션 하나의 전체 기간(from=0) 연속 실패를 턴별로. 실패(HTTP 오류·!success·형식 오류·abort)는 null. */
export async function fetchTurnFailures(sessionId: string, signal?: AbortSignal): Promise<TurnFailures | null> {
  try {
    const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
    const qs = new URLSearchParams({ session_id: sessionId, from: '0', turns: '1' });
    const res = await fetch(`/api/friction?${qs.toString()}`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    return json.success ? parseTurnFailures(json.data, sessionId) : null;
  } catch {
    return null;
  }
}

/** 세션이 바뀔 때마다 한 번 읽는다. 세션이 없으면 읽지 않는다. 이전 세션 요청은 취소한다. 답을 기다리는 동안은 undefined, 못 읽었으면 null. */
export function useTurnFailures(sessionId: string | null | undefined): TurnFailures | null | undefined {
  const [data, putData] = useKept<TurnFailures>(viewKey('turn-failures', sessionId));
  useEffect(() => {
    if (!sessionId) return;
    const ctrl = new AbortController();
    void fetchTurnFailures(sessionId, ctrl.signal).then((next) => {
      if (!ctrl.signal.aborted) putData(next);
    });
    return () => ctrl.abort();
  }, [sessionId, putData]);
  return data;
}
