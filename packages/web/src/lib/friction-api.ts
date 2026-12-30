/**
 * lib/friction-api.ts — GET /api/friction 응답을 세션 하나의 마찰 신호로 읽기 (ux-clarity F2)
 *
 * 책임:
 *  - 서버 마찰 집계(storage queries/friction.ts getFrictionSummary)에서 화면이 쓰는 두 가지만 뽑는다:
 *    같은 도구 연속 실패(repeated_failures, 이 세션 것만)와 권한 거부 수(by_session.permission_denied).
 *  - 연속 실패마다 서버가 고른 흔한 까닭(cause)을 읽는다. 배지 숫자와 같은 묶음(가장 긴 것)의 까닭만 쓴다.
 *  - 연속 실패마다 그 도구의 마지막 오류문(top_failing_tools.last_error, 서버가 첫 줄 200자로 자른 것)을 붙인다.
 *  - 모양이 틀리거나 요청이 실패하면 null — 배지는 조용히 숨는다(세션 상세 나머지는 그대로).
 *
 * 의존성: react(useEffect), stores/view-store(받은 값), fetch. 집계 규칙(연속 판정 10분 간격·최소 3회)은 서버 몫.
 *
 * 호출 흐름: BrowseLayout .chart-detail-meta → FrictionBadges(sessionId) → useSessionFriction
 *   → fetchSessionFriction → readSessionFriction → parseFriction. 흐름 탭의 턴별 실패(turn-failures-api.ts)도 readSessionFriction 의 답을 쓴다.
 */
import { useEffect } from 'react';
import { useScreenEffect } from './screen-visible';
import { sharedRead } from './shared-read';
import { useKept, viewKey } from '../stores/view-store';

/** 화면에 처방 문구가 있는 까닭 — 서버 storage queries/friction-cause.ts FrictionCauseKind 와 같은 값. */
export const FRICTION_CAUSE_KINDS = ['missing-path', 'no-glob-match', 'unexpected-data'] as const;
export type FrictionCauseKind = (typeof FRICTION_CAUSE_KINDS)[number];

/** 연속 실패의 흔한 까닭. */
export interface FrictionCause {
  kind: FrictionCauseKind;
  /** 연속 실패 중 이 까닭으로 실패한 횟수. */
  count: number;
  /** 근거가 된 오류 줄. 경로가 섞일 수 있어 가리기를 따른다. */
  line: string;
}

/** 같은 도구가 끊김 없이 연달아 실패한 묶음 하나. */
export interface FrictionRepeat {
  tool: string;
  streak: number;
  /** 같은 도구의 연속 실패 묶음 수 — 서버는 묶음마다 한 줄을 주고, 화면은 도구마다 한 줄로 합친다(5.0.0 S6). */
  runs: number;
  /** 그 도구의 마지막 오류문(첫 줄). 경로가 섞일 수 있어 화면에는 툴팁으로만 보인다. */
  lastError: string | null;
  /** 가장 긴 묶음의 까닭. 맞는 까닭이 없으면 null — 처방 없이 원문만 보인다. */
  cause: FrictionCause | null;
}

export interface SessionFriction {
  /** 연속 실패 — 도구마다 한 줄(가장 긴 연속 횟수), 서버 순서(많은 순)에서 처음 나온 자리. */
  repeats: FrictionRepeat[];
  permissionDenied: number;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** 묶음의 cause 칸 → 까닭. 없거나 화면이 모르는 유형이면 null. */
export function parseFrictionCause(raw: unknown): FrictionCause | null {
  if (!isObj(raw) || typeof raw.line !== 'string') return null;
  const kind = FRICTION_CAUSE_KINDS.find((k) => k === raw.kind);
  return kind ? { kind, count: num(raw.count), line: raw.line } : null;
}

/** 응답 data → 이 세션의 마찰 신호. 모양이 틀리면 null. */
export function parseFriction(raw: unknown, sessionId: string): SessionFriction | null {
  if (!isObj(raw) || !isObj(raw.totals) || !Array.isArray(raw.repeated_failures)) return null;
  const lastErrors = new Map<string, string | null>();
  for (const t of Array.isArray(raw.top_failing_tools) ? raw.top_failing_tools : []) {
    if (isObj(t) && typeof t.tool_name === 'string') {
      lastErrors.set(t.tool_name, typeof t.last_error === 'string' ? t.last_error : null);
    }
  }
  // 같은 도구가 다른 때 또 연달아 실패하면 서버는 묶음을 따로 준다 — 그대로 그리면 같은 배지가 나란히 섰다(5.0.0 S6).
  const byTool = new Map<string, FrictionRepeat>();
  for (const r of raw.repeated_failures) {
    if (!isObj(r) || r.session_id !== sessionId || typeof r.tool_name !== 'string') continue;
    const seen = byTool.get(r.tool_name);
    if (seen) {
      seen.runs += 1;
      seen.streak = Math.max(seen.streak, num(r.streak));
    } else {
      byTool.set(r.tool_name, {
        tool: r.tool_name, streak: num(r.streak), runs: 1,
        lastError: lastErrors.get(r.tool_name) ?? null, cause: parseFrictionCause(r.cause),
      });
    }
  }
  const repeats = [...byTool.values()];
  const row = (Array.isArray(raw.by_session) ? raw.by_session : []).find(
    (s): s is Obj => isObj(s) && s.session_id === sessionId,
  );
  return { repeats, permissionDenied: num(row?.permission_denied) };
}

const DEFAULT_TIMEOUT_MS = 8000;

const readFriction = sharedRead(async (url, signal): Promise<unknown> => {
  try {
    const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(DEFAULT_TIMEOUT_MS)]) });
    if (!res.ok) return null;
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    return json.success ? json.data : null;
  } catch {
    return null;
  }
});

/** 세션 하나의 전체 기간(from=0) 응답 data. 머리 배지와 흐름 탭이 함께 열리므로 한 번 물어 나눠 쓴다. 실패·abort 는 null. */
export function readSessionFriction(sessionId: string, signal?: AbortSignal): Promise<unknown> {
  return readFriction(`/api/friction?${new URLSearchParams({ session_id: sessionId, from: '0', turns: '1' })}`, signal);
}

/** 세션 하나의 마찰 신호. 실패·형식 오류는 null. */
export async function fetchSessionFriction(sessionId: string, signal?: AbortSignal): Promise<SessionFriction | null> {
  return parseFriction(await readSessionFriction(sessionId, signal), sessionId);
}

/** 세션이 바뀔 때마다 한 번 읽는다. 세션이 없으면 읽지 않는다. 이전 세션 요청은 취소한다. */
export function useSessionFriction(sessionId: string | null | undefined): SessionFriction | null {
  const [data, putData] = useKept<SessionFriction>(viewKey('session-friction', sessionId));
  useEffect(() => {
    if (!sessionId) return;
    const ctrl = new AbortController();
    void fetchSessionFriction(sessionId, ctrl.signal).then((next) => {
      if (!ctrl.signal.aborted) putData(next);
    });
    return () => ctrl.abort();
  }, [sessionId, putData]);
  return data ?? null;
}

/**
 * 응답 data → 세션마다 「가장 긴 같은 도구 연속 실패」 한 줄(세션 목록 막힘 배지, 5.2 4c-1 · 시안 S7).
 * 목록은 배지 하나에 숫자 하나만 보이므로 도구 이름과 가장 긴 연속만 남긴다. 모양이 틀리면 빈 맵.
 */
export function parseFrictionBySession(raw: unknown): Map<string, FrictionRepeat> {
  const out = new Map<string, FrictionRepeat>();
  if (!isObj(raw) || !Array.isArray(raw.repeated_failures)) return out;
  for (const r of raw.repeated_failures) {
    if (!isObj(r) || typeof r.session_id !== 'string' || typeof r.tool_name !== 'string') continue;
    const streak = num(r.streak);
    const seen = out.get(r.session_id);
    if (seen && seen.tool === r.tool_name) {
      seen.runs += 1;
      seen.streak = Math.max(seen.streak, streak);
    } else if (!seen || streak > seen.streak) {
      out.set(r.session_id, { tool: r.tool_name, streak, runs: 1, lastError: null, cause: null });
    }
  }
  return out;
}

const NO_FRICTION: ReadonlyMap<string, FrictionRepeat> = new Map();

/**
 * 세션 목록용 — 서버 기본 기간(GET /api/friction, 최근 하루)의 세션별 연속 실패를 한 번에 읽는다.
 * resync(재연결 신호)가 바뀌면 다시 읽는다. 실패하면 보던 값을 두고, 처음부터 못 받았으면 빈 맵(배지만 숨는다).
 */
export function useFrictionBySession(resync: number): ReadonlyMap<string, FrictionRepeat> {
  const [data, putData] = useKept<ReadonlyMap<string, FrictionRepeat>>(viewKey('friction-by-session'));
  useScreenEffect(() => {
    const ctrl = new AbortController();
    const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
    void fetch('/api/friction', { signal: AbortSignal.any([ctrl.signal, timeout]) })
      .then(async (res) => {
        if (!res.ok) return null;
        const json = (await res.json()) as { success?: boolean; data?: unknown };
        return json.success ? parseFrictionBySession(json.data) : null;
      })
      .catch(() => null)
      .then((next) => {
        if (!ctrl.signal.aborted) putData(next);
      });
    return () => ctrl.abort();
  }, [resync, putData]);
  return data ?? NO_FRICTION;
}
