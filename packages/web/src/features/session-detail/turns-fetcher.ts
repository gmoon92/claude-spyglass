/**
 * features/session-detail/turns-fetcher.ts — 세션 turns 데이터 fetcher (colocated, P3-07 데이터 배선)
 *
 * 원본: assets/js/session-detail/index.js#loadSessionDetail (session-detail/index.js:79-99) 의
 *   `/api/sessions/:id/turns` fetch 부. 원본은 fetch 직후 setDetailTurns/setDetailPrologue/
 *   applyDetailFilter 등 store·DOM 사이드이펙트를 동기 호출했다. 본 fetcher 는
 *   **fetch → Zod 파싱 → {turns, prologue} raw 반환** 만 한다(api/fetchers.ts 패턴 1:1 — render·DOM 0).
 *
 *   colocated 사유: api/fetchers.ts 는 공유 파일(다른 작업자 소유)이라 수정 금지. turns 응답은
 *   `{data, prologue}` 가 형제 키라 ApiListEnvelopeSchema(data 만) 로 표현 불가 → 본 폴더에 전용 스키마.
 *
 * 응답 형태(curl 실측): `{ success, data: TurnRow[], prologue: PrologueRow[], meta }`.
 *   - data: turn_id/turn_index 필수 + prompt/tool_calls/responses/summary/system_reminder/items passthrough.
 *   - prologue: turn_id NULL 행 별도 배열(서버가 분리 제공 — 본 fetcher 는 그대로 반환).
 *
 * @module features/session-detail/turns-fetcher
 * @see packages/web/src/api/fetchers.ts (사이드이펙트 0 fetcher 패턴)
 * @see packages/web/assets/js/session-detail/index.js#loadSessionDetail (원본)
 */
import { z } from 'zod';

const API = '';
const DEFAULT_TIMEOUT_MS = 8000;

/** turn 행(최소 계약). turn_id/turn_index 만 필수, 나머지(prompt/tool_calls/...)는 passthrough 로 보존. */
const TurnRowSchema = z.object({ turn_id: z.string(), turn_index: z.number() }).passthrough();
export type TurnRow = z.infer<typeof TurnRowSchema>;

/** prologue 행(turn_id NULL 행) — 형태 자유, passthrough 보존. */
const PrologueRowSchema = z.object({}).passthrough();
export type PrologueRow = z.infer<typeof PrologueRowSchema>;

/** /api/sessions/:id/turns envelope — data·prologue 형제 키(passthrough 로 success/meta 보존). */
const TurnsEnvelopeSchema = z
  .object({
    data: z.array(TurnRowSchema),
    prologue: z.array(PrologueRowSchema).optional(),
    meta: z
      .object({
        version: z.string().optional(),
        partial: z.boolean().optional(),
        removed: z.array(z.string()).optional(),
        truncated: z.boolean().optional(),
        total: z.number().optional(),
        auto_count: z.number().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

/** 세션 전체의 턴 수와 자동 턴 수(서버가 자르기 전에 센 값). */
export interface TurnTotals {
  turns: number;
  auto: number;
}

/** fetchSessionTurns 결과 — turns 본문 + prologue 행(turn_id NULL). */
export interface SessionTurnsResult {
  turns: TurnRow[];
  prologue: PrologueRow[];
  /** 이 답의 판 번호 — 다음에 sinceVersion 으로 보내면 그 뒤에 바뀐 턴만 온다. */
  version?: string;
  /** true 면 turns 는 sinceVersion 뒤에 바뀐 턴만이고, removed 는 그 뒤에 없어진 턴이다. */
  partial?: boolean;
  removed?: string[];
  /** 최근 몇 턴만 받았고 앞에 더 있다 — 합계는 turns 를 세지 말고 이 값을 쓴다. */
  totals?: TurnTotals;
  /**
   * 불러오지 못함(HTTP 오류·형식 오류·네트워크·타임아웃·abort) — 실제 0건과 구분한다(ops #15·#16).
   * 호출처는 이 값이 true 면 직전 화면을 비우지 않는다.
   */
  failed?: boolean;
}

const EMPTY: SessionTurnsResult = { turns: [], prologue: [] };
const FAILED: SessionTurnsResult = { turns: [], prologue: [], failed: true };
/**
 * 턴 조회 타임아웃. 호출자 signal(세션 전환 취소)과 함께 건다 — 예전엔 signal 이 있으면 타임아웃이 없어
 * 서버가 응답 없이 멈추면 로딩이 끝나지 않았다(ops #16). 긴 세션도 payload=0 이면 수 초 안이라 넉넉히 잡는다.
 */
const TURNS_TIMEOUT_MS = 20_000;

/**
 * GET /api/sessions/:id/turns — {turns, prologue} raw 반환.
 *   원본 loadSessionDetail 의 setDetailTurns/setDetailPrologue/applyDetailFilter 사이드이펙트는
 *   **제거** — 필터/활성 턴/렌더는 호출처(useSessionDetail) 책임.
 *   실패(HTTP/스키마/abort/타임아웃)는 throw 없이 빈 결과 + failed=true(실제 0건과 구분).
 *
 * @param sessionId 대상 세션(falsy 면 빈 결과).
 * @param signal AbortController.signal — 세션 변경 시 직전 요청 abort.
 * @param opts.limit 최근 몇 턴만(본문 없이 받을 때만 쓴다). sinceVersion 과 함께 쓰지 않는다.
 * @param opts.sinceVersion 지난 답의 version(본문 없이 받을 때만 쓴다). 서버가 모르는 번호면 전체가 온다.
 */
export async function fetchSessionTurns(
  sessionId: string | null | undefined,
  signal?: AbortSignal,
  opts?: { includePayload?: boolean; timeoutMs?: number; sinceVersion?: string; limit?: number },
): Promise<SessionTurnsResult> {
  if (!sessionId) return EMPTY;
  try {
    // turns-payload-lazy-load: 화면(use-session-detail)은 늘 includePayload=false 로 payload BLOB 없이 받는다.
    //   본문은 세션 전체를 다시 받지 않고, 활성 턴으로 바뀔 때 그 턴만 fetchTurnPayloads 로 채운다.
    //   서버 기본은 payload 포함이므로 ?payload=0 일 때만 명시.
    // P3(5.0.1): 본문 없이 받을 때(화면 첫 조회·라이브 재조회)는 리마인더도 그 턴에 처음 나온 블록만 받는다(reminders=new).
    //   computeNewRemindersByTurn 결과는 같다(lib/__tests__/system-reminder-new-only). 큰 세션 응답 26MB → 3MB.
    const range = opts?.limit ? `limit=${opts.limit}` : `since_version=${encodeURIComponent(opts?.sinceVersion ?? '')}`;
    const qs = opts?.includePayload === false ? `?payload=0&reminders=new&${range}` : '';
    const url = `${API}/api/sessions/${encodeURIComponent(sessionId)}/turns${qs}`;
    const timeout = AbortSignal.timeout(opts?.timeoutMs ?? TURNS_TIMEOUT_MS);
    const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!res.ok) return FAILED;
    const json: unknown = await res.json();
    const parsed = TurnsEnvelopeSchema.safeParse(json);
    if (!parsed.success) return FAILED;
    const { data, prologue, meta } = parsed.data;
    const result: SessionTurnsResult = { turns: data, prologue: prologue ?? [], version: meta?.version, partial: meta?.partial, removed: meta?.removed };
    if (!meta?.truncated) return result;
    if (meta.total === undefined || meta.auto_count === undefined) return FAILED;
    return { ...result, totals: { turns: meta.total, auto: meta.auto_count } };
  } catch {
    return FAILED;
  }
}

/** 단일 turn 의 행별 payload(on-demand lazy-load 응답 행). */
export interface TurnPayloadRow {
  id: string;
  payload: string | null;
}

const TurnPayloadsEnvelopeSchema = z
  .object({ data: z.array(z.object({ id: z.string(), payload: z.string().nullable() })) })
  .passthrough();

/**
 * GET /api/sessions/:id/turns/:turnId/payloads — 단일 turn 행별 payload 배치.
 *   turns fast 응답(payload 미포함) 이후, 활성 turn 으로 전환될 때 그 turn 의 payload 만 가져온다.
 *   실패/abort 는 빈 배열 폴백(렌더는 preview/tool_detail 로 이미 동작 — enrichment 누락만).
 */
export async function fetchTurnPayloads(
  sessionId: string | null | undefined,
  turnId: string | null | undefined,
  signal?: AbortSignal,
): Promise<TurnPayloadRow[]> {
  if (!sessionId || !turnId) return [];
  try {
    const url = `${API}/api/sessions/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(turnId)}/payloads`;
    const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
    const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!res.ok) return [];
    const json: unknown = await res.json();
    const parsed = TurnPayloadsEnvelopeSchema.safeParse(json);
    return parsed.success ? parsed.data.data : [];
  } catch {
    return [];
  }
}
