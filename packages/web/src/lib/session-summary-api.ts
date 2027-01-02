/**
 * lib/session-summary-api.ts — 세션 상세 사실 줄 값 읽기 (5.2 4c-2 · S13·D3)
 *
 * GET /api/sessions/:id/summary(서버 routes/session-summary.ts)에서 사실 줄이 쓰는 값만 뽑는다.
 *  - 모델: tokens.by_model 중 요청이 가장 많은 모델(한 세션에서 모델을 바꿨으면 주로 쓴 것).
 *  - 사용량: 서버 usage_weight(세션의 비용 무게, 지워진 기간의 합계까지 — 목록 「사용량」·홈 「비싼 세션」 과 같은 값, D3 원 토큰은 쓰지 않는다).
 *  - 사용량·캐시 적중률: 서버가 계산한 값 그대로(웹에서 다시 계산하지 않는다). 캐시 적중률은 세션 화면에서 이 칸 하나(D3).
 *  - 시작 시각.
 * 모양이 틀리거나 실패하면 null — 사실 줄은 그 칸을 「—」 로 둔다(가짜 0 금지).
 *
 * 호출 흐름: SessionsLayout → useSessionSummary(id, refreshKey) → SessionDetailHead 사실 줄.
 */
import { useEffect } from 'react';
import { useKept, viewKey } from '../stores/view-store';

export interface SessionSummaryFacts {
  model: string | null;
  startedAt: number | null;
  endedAt: number | null;
  /** 비용 무게(usage_weight). 옛 서버라 없으면 null — 원 토큰으로 대신하지 않는다. */
  usageWeight: number | null;
  cacheHitRate: number | null;
  /** 평소 대화의 쓴 양. 견줄 대화가 적거나 부탁이 하나뿐이면 null. */
  usualWeight?: number | null;
  lastAt?: number | null;
  /** 편집 도구로 만들거나 고친 파일의 수. */
  editedFiles?: number | null;
  /** 서브에이전트에게 맡긴 일이 있나. 옛 서버라 모르면 null. */
  hasSubagents?: boolean | null;
  /** 무게를 달기 전의 토큰. 더하면 원 토큰이다. */
  tokens?: SessionTokens | null;
  /** 원본이 정리된 세션에만 있다 — 남은 합계. */
  cleaned?: SessionCleaned;
}

export interface SessionTokens { input: number; cacheWrite: number; cacheRead: number; output: number }

export interface SessionCleaned {
  calls: number;
  usageWeight: number;
  model: string | null;
  /** 합계에 남은 첫·마지막 시간(정각). */
  firstAt: number;
  lastAt: number;
  projectName: string | null;
  projectAliasNo: number | null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function parseSessionSummary(raw: unknown): SessionSummaryFacts | null {
  if (!isObj(raw)) return null;
  const tokens = isObj(raw.tokens) ? raw.tokens : {};
  let model: string | null = null;
  let most = -1;
  for (const m of Array.isArray(tokens.by_model) ? tokens.by_model : []) {
    if (!isObj(m) || typeof m.model !== 'string' || !m.model) continue;
    const n = numOrNull(m.requests) ?? 0;
    if (n > most) {
      most = n;
      model = m.model;
    }
  }
  return {
    model,
    startedAt: numOrNull(raw.started_at),
    endedAt: numOrNull(raw.ended_at),
    usageWeight: numOrNull(raw.usage_weight),
    cacheHitRate: numOrNull(tokens.cache_hit_rate),
    usualWeight: numOrNull(raw.usual_weight),
    lastAt: numOrNull(raw.last_activity_at),
    editedFiles: numOrNull(raw.edited_files),
    hasSubagents: typeof raw.has_subagents === 'boolean' ? raw.has_subagents : null,
    tokens: tokensOf(tokens),
  };
}

function tokensOf(raw: Obj): SessionTokens | null {
  const [input, cacheWrite, cacheRead, output] = [raw.input, raw.cache_creation, raw.cache_read, raw.output].map(numOrNull);
  return input === null || cacheWrite === null || cacheRead === null || output === null ? null : { input, cacheWrite, cacheRead, output };
}

/** 404 본문의 cleaned → 사실 줄 값. 정리된 세션이 아니면(모르는 세션·옛 서버) null. */
export function parseCleanedSummary(raw: unknown): SessionSummaryFacts | null {
  if (!isObj(raw)) return null;
  const calls = numOrNull(raw.calls);
  const usageWeight = numOrNull(raw.usage_weight);
  const firstAt = numOrNull(raw.first_at);
  const lastAt = numOrNull(raw.last_at);
  if (calls == null || usageWeight == null || firstAt == null || lastAt == null) return null;
  const model = typeof raw.model === 'string' && raw.model ? raw.model : null;
  return {
    model,
    startedAt: null,
    endedAt: lastAt,
    usageWeight,
    cacheHitRate: null,
    cleaned: {
      calls, usageWeight, model, firstAt, lastAt,
      projectName: typeof raw.project_name === 'string' ? raw.project_name : null,
      projectAliasNo: numOrNull(raw.project_alias_no),
    },
  };
}

const TIMEOUT_MS = 8000;

export async function fetchSessionSummary(sessionId: string, signal?: AbortSignal): Promise<SessionSummaryFacts | null> {
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/summary`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (res.status === 404) return parseCleanedSummary(((await res.json()) as { cleaned?: unknown }).cleaned);
    if (!res.ok) return null;
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    return json.success ? parseSessionSummary(json.data) : null;
  } catch {
    return null;
  }
}

/**
 * 세션이 바뀌면 비우고 다시 읽는다. refreshKey(새 턴)가 바뀌면 값은 둔 채 다시 읽는다 — 진행 중 세션의 사용량이 따라오되
 * 칸이 「—」 로 깜박이지 않게.
 */
export function useSessionSummary(sessionId: string | null, refreshKey: number): SessionSummaryFacts | null {
  const [facts, putFacts] = useKept<SessionSummaryFacts>(viewKey('session-summary', sessionId));
  useEffect(() => {
    if (!sessionId) return;
    const ctrl = new AbortController();
    void fetchSessionSummary(sessionId, ctrl.signal).then((next) => {
      if (!ctrl.signal.aborted) putFacts(next);
    });
    return () => ctrl.abort();
  }, [sessionId, refreshKey, putFacts]);
  return facts ?? null;
}
