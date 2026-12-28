/**
 * features/session-detail/detail-aux-fetcher.ts — 상세 보조 탭(LLM Input·System 라이브러리) 데이터 fetcher
 *
 * 원본 fetch 경로(레거시 .js):
 *  - llm-input-view.js#ensureSessionProxyList  → GET /api/proxy-requests?session_id=&limit=500
 *  - llm-input-view.js#renderLlmInput          → GET /api/proxy-requests/:id/messages
 *                                              → GET /api/system-prompts/:hash (hash 있을 때)
 *  - system-prompt-library.js#loadSystemPromptLibrary → GET /api/system-prompts?orderBy=last_seen_at&limit=100
 *
 * 본 fetcher 는 fetch → Zod 파싱 → raw 반환만 한다(turns-fetcher.ts 패턴 1:1, render·DOM 0).
 *   colocated 사유: api/fetchers.ts 는 공유 파일(수정 금지)이고, 이 응답들은 상세 보조 탭 전용이라
 *   features/session-detail 안에 둔다(task 지침: "필요한 fetcher 는 features/session-detail 내 colocated 신규").
 *
 * @module features/session-detail/detail-aux-fetcher
 * @see packages/web/assets/js/llm-input-view.js (원본 showLatestLlmInput/renderLlmInput)
 * @see packages/web/assets/js/system-prompt-library.js (원본 loadSystemPromptLibrary)
 */
import { z } from 'zod';

const API = '';
const DEFAULT_TIMEOUT_MS = 8000;
/** 요청 원문은 수 MB 라 목록보다 길게 기다린다. */
const MESSAGES_TIMEOUT_MS = 20_000;

/** 취소 신호와 시간 제한을 함께 건다 — 신호가 있다고 제한을 빼면 서버가 답하지 않을 때 스켈레톤이 끝나지 않는다. */
function signalOf(signal?: AbortSignal, timeoutMs: number = DEFAULT_TIMEOUT_MS): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

// ── proxy 목록(세션 컨텍스트 셀렉터 + latest 선택) ───────────────────────────
const ProxyMetaSchema = z.object({ id: z.string() }).passthrough();
export type ProxyMetaRow = z.infer<typeof ProxyMetaSchema>;
const ProxyListEnvelope = z
  .object({
    data: z.array(ProxyMetaSchema),
    meta: z.object({ session_total: z.number().optional() }).passthrough().optional(),
  })
  .passthrough();

/** 세션 proxy 목록 — rows 는 오름차순(상한을 넘으면 가장 최근 것들), total 은 세션 전체 건수. */
export interface SessionProxyList {
  rows: ProxyMetaRow[];
  total: number;
  /** 읽지 못함 — 실제 0건과 구분한다. */
  failed?: boolean;
}

const EMPTY_PROXY_LIST: SessionProxyList = { rows: [], total: 0 };
const FAILED_PROXY_LIST: SessionProxyList = { rows: [], total: 0, failed: true };

/**
 * GET /api/proxy-requests?session_id=&limit=500 — 세션의 proxy 요청 메타 목록(timestamp 오름차순).
 * 서버는 상한을 넘으면 가장 최근 500건을 주고 meta.session_total 에 전체 건수를 싣는다(버그 H1 —
 * 예전엔 앞에서 500건을 잘라 긴 세션의 최근 대화가 빠졌다). session_total 이 없으면 받은 건수가 전체.
 * 원본 ensureSessionProxyList. 실패/abort 는 빈 목록 + failed.
 */
export async function fetchSessionProxyList(
  sessionId: string | null | undefined,
  signal?: AbortSignal,
): Promise<SessionProxyList> {
  if (!sessionId) return EMPTY_PROXY_LIST;
  try {
    const url = `${API}/api/proxy-requests?session_id=${encodeURIComponent(sessionId)}&limit=500`;
    const res = await fetch(url, { signal: signalOf(signal) });
    if (!res.ok) return FAILED_PROXY_LIST;
    const parsed = ProxyListEnvelope.safeParse(await res.json());
    if (!parsed.success) return FAILED_PROXY_LIST;
    const rows = parsed.data.data;
    return { rows, total: Math.max(rows.length, parsed.data.meta?.session_total ?? 0) };
  } catch {
    return FAILED_PROXY_LIST;
  }
}

// ── proxy 요청 messages(LLM Input 본문) ──────────────────────────────────────
const MessagesDataSchema = z
  .object({
    id: z.string().optional(),
    system_hash: z.string().nullable().optional(),
    system_byte_size: z.number().nullable().optional(),
    messages: z.array(z.unknown()).optional(),
    decode_error: z.string().nullable().optional(),
  })
  .passthrough();
const MessagesEnvelope = z.object({ data: MessagesDataSchema.nullable() }).passthrough();

/** /api/proxy-requests/:id/messages 결과(원본 renderLlmInput 1단계). */
export interface ProxyMessagesResult {
  systemHash: string | null;
  systemSize: number | null;
  messages: unknown[];
  decodeError: string | null;
  /** 읽지 못함 — 빈 대화와 구분한다. */
  failed?: boolean;
}

const EMPTY_MESSAGES: ProxyMessagesResult = {
  systemHash: null,
  systemSize: null,
  messages: [],
  decodeError: null,
};
const FAILED_MESSAGES: ProxyMessagesResult = { ...EMPTY_MESSAGES, failed: true };

/**
 * GET /api/proxy-requests/:id/messages — system_hash + messages 수신. 원본 renderLlmInput:220.
 * 실패/abort/data 누락은 빈 결과 + failed(원본 request-not-found 분기는 표면 빈 메시지로 수렴).
 */
export async function fetchProxyMessages(
  requestId: string | null | undefined,
  signal?: AbortSignal,
): Promise<ProxyMessagesResult> {
  if (!requestId) return EMPTY_MESSAGES;
  try {
    const url = `${API}/api/proxy-requests/${encodeURIComponent(requestId)}/messages`;
    const res = await fetch(url, { signal: signalOf(signal, MESSAGES_TIMEOUT_MS) });
    if (!res.ok) return FAILED_MESSAGES;
    const parsed = MessagesEnvelope.safeParse(await res.json());
    if (!parsed.success || !parsed.data.data) return FAILED_MESSAGES;
    const d = parsed.data.data;
    return {
      systemHash: d.system_hash ?? null,
      systemSize: d.system_byte_size ?? null,
      messages: Array.isArray(d.messages) ? d.messages : [],
      decodeError: d.decode_error ?? null,
    };
  } catch {
    return FAILED_MESSAGES;
  }
}

// ── system 본문 lazy-fetch ────────────────────────────────────────────────────
// usage: 서버가 /:hash 응답에 동봉하는 재사용 비용 집계(getSystemPromptUsageStats).
//   칩의 캐시 효율 신호 + 모달 집계 카드의 SSoT — 클릭 전에도 신호를 띄우려고 본문과 함께 받는다.
const SystemUsageSchema = z
  .object({
    reqs: z.number().nullable().optional(),
    total_input_tokens: z.number().nullable().optional(),
    total_cache_read: z.number().nullable().optional(),
    total_cache_create: z.number().nullable().optional(),
    cache_hit_pct: z.number().nullable().optional(),
    distinct_sessions: z.number().nullable().optional(),
    distinct_models: z.number().nullable().optional(),
    first_seen_at: z.number().nullable().optional(),
    last_seen_at: z.number().nullable().optional(),
  })
  .passthrough();
const SystemPromptSchema = z
  .object({
    hash: z.string().optional(),
    content: z.string().nullable().optional(),
    byte_size: z.number().nullable().optional(),
    segment_count: z.number().nullable().optional(),
    ref_count: z.number().nullable().optional(),
    usage: SystemUsageSchema.nullable().optional(),
  })
  .passthrough();
const SystemPromptEnvelope = z.object({ data: SystemPromptSchema.nullable() }).passthrough();

/** /api/system-prompts/:hash 결과(content + meta). 원본 renderLlmInput:237. */
export interface SystemPromptResult {
  content: string | null;
  meta: z.infer<typeof SystemPromptSchema> | null;
}

/**
 * GET /api/system-prompts/:hash — system 본문 + meta. 원본 renderLlmInput 2단계(hash 있을 때만).
 * 실패/abort 는 {content:null, meta:null}(원본 catch — meta 만 표시 동작 대응).
 */
export async function fetchSystemPrompt(
  hash: string | null | undefined,
  signal?: AbortSignal,
): Promise<SystemPromptResult> {
  if (!hash) return { content: null, meta: null };
  try {
    const url = `${API}/api/system-prompts/${encodeURIComponent(hash)}`;
    const res = await fetch(url, { signal: signalOf(signal) });
    if (!res.ok) return { content: null, meta: null };
    const parsed = SystemPromptEnvelope.safeParse(await res.json());
    if (!parsed.success || !parsed.data.data) return { content: null, meta: null };
    return { content: parsed.data.data.content ?? null, meta: parsed.data.data };
  } catch {
    return { content: null, meta: null };
  }
}

// ── system prompt 라이브러리 목록 ─────────────────────────────────────────────
const SysLibRowSchema = z
  .object({ hash: z.string() })
  .passthrough();
export type SysLibRowRaw = z.infer<typeof SysLibRowSchema>;
const SysLibEnvelope = z.object({ data: z.array(SysLibRowSchema) }).passthrough();

/**
 * GET /api/system-prompts?orderBy=last_seen_at&limit=100 — dedup 카탈로그 목록.
 * 원본 loadSystemPromptLibrary. 실패/abort 는 빈 배열 폴백.
 */
export async function fetchSystemPromptLibrary(
  signal?: AbortSignal,
): Promise<SysLibRowRaw[]> {
  try {
    const url = `${API}/api/system-prompts?orderBy=last_seen_at&limit=100`;
    const res = await fetch(url, { signal: signalOf(signal) });
    if (!res.ok) return [];
    const parsed = SysLibEnvelope.safeParse(await res.json());
    return parsed.success ? parsed.data.data : [];
  } catch {
    return [];
  }
}
