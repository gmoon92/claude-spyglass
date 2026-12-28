/**
 * lib/session-misses-api.ts — 세션 턴별 놓침 읽기 (5.2, 시안 S20 「push 스킬 놓침 · 손으로 git push」)
 *
 * 서버 계약(server routes/session-misses.ts):
 *   GET /api/sessions/:id/misses → data { session_id, judged_to, turns[{ turn_id, turn_at, misses[{ doc, doc_id, kind, excerpt }] }] }
 *   turns 는 놓침이 있는 턴만(턴 시각 순). 세는 기준은 문서 건강 히트율의 rule_miss 와 같다(넓은 규칙·자동 호출 대상 아님 제외).
 *   judged_to: 이 시각까지의 턴만 판정됐다(턴 요약은 하루 한 번 찍힌다). null = 아직 판정 전.
 *   404 = 없는 세션 또는 이 기능이 없는 옛 서버.
 *   202(status 'computing') = 계산 중이라 값이 없다. status 'stale' = 지난 값. 둘 다 retry_after_ms 뒤에 다시 읽는다(문서 건강과 같다).
 * 화면 규칙(기획 home-session-review D8): 놓침이 없는 턴·판정 전 턴은 아무것도 그리지 않는다 — 「놓침 0」 을 만들지 않는다.
 *   excerpt 는 명령 조각이라 가리기(privacy-mask) 대상이다.
 *
 * 호출자: 세션 [흐름] 탭(홈·세션 4c)이 붙인다. 이 파일은 화면과 무관하다.
 */

import { retryAfter } from './docs-health-api';

const TIMEOUT_MS = 20_000;

export interface SessionMiss {
  doc: string;
  /** 문서 건강 상세의 id. null = 못 골랐거나 옛 서버 — 화면은 목록으로 간다. */
  doc_id: number | null;
  kind: string;
  /** 규칙에 맞은 명령 조각(최대 120자). 없으면 null. */
  excerpt: string | null;
}

export interface SessionMissTurn {
  turn_id: string;
  turn_at: number;
  misses: SessionMiss[];
}

export interface SessionMisses {
  session_id: string;
  judged_to: number | null;
  turns: SessionMissTurn[];
}

export type SessionMissesRead =
  /** retryAfterMs 가 있으면 지난 값이다 — 보이면서 그 뒤에 다시 읽는다. */
  | { kind: 'ready'; data: SessionMisses; retryAfterMs?: number }
  | { kind: 'computing'; retryAfterMs: number }
  | { kind: 'unavailable' }
  | { kind: 'unreadable' };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function parseMiss(v: unknown): SessionMiss | null {
  if (!isObj(v) || typeof v.doc !== 'string' || typeof v.kind !== 'string') return null;
  return { doc: v.doc, doc_id: isNum(v.doc_id) ? v.doc_id : null, kind: v.kind, excerpt: typeof v.excerpt === 'string' ? v.excerpt : null };
}

export function parseSessionMisses(v: unknown): SessionMisses | null {
  if (!isObj(v) || !Array.isArray(v.turns)) return null;
  const turns: SessionMissTurn[] = [];
  for (const t of v.turns) {
    if (!isObj(t) || typeof t.turn_id !== 'string' || !isNum(t.turn_at) || !Array.isArray(t.misses)) continue;
    const misses = t.misses.map(parseMiss).filter((m): m is SessionMiss => m !== null);
    if (misses.length > 0) turns.push({ turn_id: t.turn_id, turn_at: t.turn_at, misses });
  }
  return {
    session_id: typeof v.session_id === 'string' ? v.session_id : '',
    judged_to: isNum(v.judged_to) ? v.judged_to : null,
    turns,
  };
}

/** 턴 ID → 놓친 문서 목록. 키가 없는 턴은 그리지 않는다. */
export function missesByTurn(data: SessionMisses): Map<string, SessionMiss[]> {
  return new Map(data.turns.map((t) => [t.turn_id, t.misses]));
}

export async function fetchSessionMisses(sessionId: string, signal?: AbortSignal): Promise<SessionMissesRead> {
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/misses`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (res.status === 404) return { kind: 'unavailable' };
    if (!res.ok) return { kind: 'unreadable' };
    const json = (await res.json()) as { success?: boolean; status?: unknown; data?: unknown; retry_after_ms?: unknown };
    if (!json.success) return { kind: 'unreadable' };
    if (res.status === 202 || json.status === 'computing') return { kind: 'computing', retryAfterMs: retryAfter(json.retry_after_ms) };
    const data = parseSessionMisses(json.data);
    if (!data) return { kind: 'unreadable' };
    return json.status === 'stale' ? { kind: 'ready', data, retryAfterMs: retryAfter(json.retry_after_ms) } : { kind: 'ready', data };
  } catch {
    return { kind: 'unreadable' };
  }
}
