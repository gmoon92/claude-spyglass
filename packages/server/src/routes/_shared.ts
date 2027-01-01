/**
 * routes/_shared.ts — REST API 라우터 공통 헬퍼.
 *
 * @description
 *   srp-redesign Phase 2 분해 결과. routes/* 모든 라우터가 의존하는 공통 모듈.
 *   변경 이유: "API 응답 포맷·헤더·에러 형식 변경" — 한 곳만 수정하면 모든 라우트 자동 반영.
 *
 *   기존 api.ts(406줄)에 응답 헬퍼·타입·라우터 로직이 혼재되어 있던 것을 분리:
 *   - 이 파일: 응답 contract (변경 이유: 응답 포맷)
 *   - routes/{domain}.ts: 도메인별 라우트 (변경 이유: 라우트별 비즈니스)
 *   - api.ts: 라우터 fan-out + dashboard 캐시 무효화 export
 */

import type { Database } from 'bun:sqlite';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { WorkerState } from '../docs-health/worker-memo';
import { hideBody } from '../domain/hide-body';

// =============================================================================
// 응답 타입
// =============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  /** ADR-001 P1: turn_id가 NULL인 행 (session-prologue) — turns 응답 옵션 필드 */
  prologue?: unknown;
  /** /api/docs-health 계산 상태(5.0.0 — 계산은 Worker): ready·stale(배경에서 다시 계산 중인 옛 값)·computing(202, data 없음). */
  status?: 'ready' | 'stale' | 'computing';
  /** 다시 준 마지막 답(runtime/answer-cache.ts) — 이 값을 센 시각과 세는 데 걸린 시간(ms). */
  computed_at?: number;
  compute_ms?: number;
  /** status 가 stale·computing 이거나 503 일 때 다시 읽을 간격(ms). */
  retry_after_ms?: number;
  meta?: {
    total?: number;
    /** /api/meta-docs?shape=packed: sources 가 번호로 가리키는 글 표(types/packed-strings.ts) */
    strings?: string[];
    page?: number;
    limit?: number;
    offset?: number;
    p95DurationMs?: number;
    /** ?project= 로 좁힌 프로젝트(없으면 null = 모든 프로젝트) — requests·stats/cache */
    project?: string | null;
    /** ADR-001 P1: prologue 배열 길이 (편의용) */
    prologue_count?: number;
    /** /api/sessions/:id/turns: 자르기 전 전체 턴 중 origin 'auto'(사람이 입력하지 않은) 턴 수 — 5.2 S21 「n 턴 · 자동 m」 */
    auto_count?: number;
    /** prompt 행이 없는 진행 중 세션을 단일 implicit turn으로 합성해 반환한 경우 표지 */
    implicit_turn?: boolean;
    /** /api/proxy-requests?session_id=: 세션 전체 건수(상한을 넘으면 data 는 가장 최근 limit 건) */
    session_total?: number;
    /** 결과가 잘렸는지 — /api/conversations(MAX_ROWS), 목록 API·turns(뒤에 행이 더 있을 때만 true 로 실린다) */
    truncated?: boolean;
    /** 목록 API: 요청한 limit 이 상한을 넘어 낮췄을 때만 — 요청한 값(적용한 값은 limit) */
    requested_limit?: number;
    /** /api/friction: 집계에 쓴 이벤트 수(상한에 걸렸으면 truncated=true) */
    scanned_events?: number;
    /** /api/stats/subagents: 적용한 모델 상한 등급과 초과 행 수 */
    max_tier?: string | null;
    over_cap_count?: number;
    /** /api/instructions/footprint: 표본 세션 수와 읽은 InstructionsLoaded 이벤트 수 */
    sampled_sessions?: number;
    load_events?: number;
    /** /api/sessions/:id/turns: since_turn 범위와 실제 반환한 턴 수(total 은 전체 턴 수). /api/sessions·/api/projects/:name/sessions 의 returned 도 준 줄 수다 */
    since_turn?: number;
    returned?: number;
    /** /api/requests/top: 적용한 기간(ms, 둘 다 포함 — 없으면 null) */
    from?: number | null;
    to?: number | null;
    /** /api/docs-health: 5분 캐시에서 줬는지, 이번 응답 계산 시간(ms) */
    cached?: boolean;
    computed_ms?: number;
  };
}

// =============================================================================
// 응답 빌더
// =============================================================================

/**
 * 통일된 JSON 응답. 모든 routes/* 라우터가 이 함수를 사용 — API 응답 contract SSoT.
 * 비밀번호와 키의 값은 여기서 가린다. 본문을 직접 만드는 곳(sessions.ts turnsResponse, sse.ts)은 스스로 가린다.
 *
 * CORS 헤더는 여기서 부여하지 않는다 — origin 허용 판단·헤더 부여는 /api/* 진입점
 * (api.ts apiRouter)에서 SSoT(@spyglass/types corsHeaders)를 1회 경유해 모든 응답에
 * 일괄 적용한다 ("동일 판단 로직은 한 곳에만"). 97개 호출 측이 req 를 다시 넘길 필요가
 * 없도록 하기 위함이며, 와일드카드('*')는 이 전환으로 완전히 제거됐다.
 */
export function jsonResponse(body: ApiResponse, status = 200): Response {
  return new Response(JSON.stringify(hideBody(body)), {
    status,
    headers: {
      'Content-Type': 'application/json',
    },
  });
}

/**
 * gzip 압축 임계값(byte). 이보다 작은 본문은 압축 이득 < CPU/헤더 오버헤드라 평문 유지.
 * 일반적 MTU(~1500B) 근처 — 대부분의 작은 JSON 응답은 그대로 통과한다.
 */
const GZIP_MIN_BYTES = 1400;
/** 압축은 메인 스레드 밖(스레드 풀)에서 — 1.6MB 응답을 메인에서 압축하면 그동안 다른 요청이 멈춘다. */
const gzipAsync = promisify(gzip);

/**
 * Accept-Encoding 협상 기반 gzip 응답 압축 — `/api/*` 응답 contract 의 cross-cutting 변환.
 *
 *   apiRouter(api.ts) 단일 choke point 에서만 호출된다. CORS 와 동일하게 "한 곳에서 일괄"
 *   적용하는 응답 변환이며, 97개 jsonResponse 호출 측은 압축을 알 필요가 없다.
 *
 * 안전 가드(다른 기능 사이드이펙트 방지):
 *   - SSE(/events)·프록시(/v1)·hook(/collect)·static 은 dispatch.ts 에서 apiRouter 를
 *     거치지 않으므로 애초에 대상이 아니다 — 스트리밍/이벤트 본문을 버퍼링할 위험 없음.
 *   - Accept-Encoding 에 gzip 이 없으면 평문 그대로(비-gzip 클라이언트 폴백).
 *   - 이미 Content-Encoding 이 있으면 건너뜀(이중 압축 방지).
 *   - Content-Type 이 JSON/text 가 아니면 건너뜀(이미 압축된 바이너리 등 무의미·역효과 방지).
 *   - 본문이 임계값 미만이면 평문 유지.
 *
 * Vary: CORS 가 먼저 부여한 `Vary: Origin` 을 보존하며 `Accept-Encoding` 을 **병합**한다
 *   (캐시 정합 — origin·encoding 둘 다에 따라 응답이 달라짐). 따라서 호출 순서는
 *   applyCorsHeaders → compressResponse 여야 한다.
 */
export async function compressResponse(res: Response, req: Request): Promise<Response> {
  if (res.headers.has('Content-Encoding')) return res;

  const accept = req.headers.get('accept-encoding') ?? '';
  if (!/\bgzip\b/i.test(accept)) return res;

  const ctype = res.headers.get('Content-Type') ?? '';
  if (!/application\/json|text\//i.test(ctype)) return res;

  // 본문 버퍼링(여기 도달하는 응답은 jsonResponse 류 버퍼드 JSON — 스트리밍 아님).
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength < GZIP_MIN_BYTES) {
    // 본문은 이미 소비됐으므로 동일 헤더로 재구성(CORS 헤더 포함)해 평문 반환.
    return new Response(buf, { status: res.status, headers: res.headers });
  }

  const gz = await gzipAsync(buf);
  const headers = new Headers(res.headers); // ACAO·Vary:Origin·Content-Type 보존
  headers.set('Content-Encoding', 'gzip');
  const existingVary = headers.get('Vary');
  headers.set('Vary', existingVary ? `${existingVary}, Accept-Encoding` : 'Accept-Encoding');
  headers.delete('Content-Length'); // Bun 이 압축 길이로 재계산
  return new Response(gz, { status: res.status, headers });
}

// =============================================================================
// 라우터 시그니처
// =============================================================================

/**
 * 라우터 함수 시그니처 — 매칭되는 라우트면 Response 반환, 아니면 null.
 *
 * api.ts가 routes/* 라우터를 차례로 시도(fan-out)하며 첫 non-null 응답을 반환한다.
 * null 반환 = "이 라우터가 처리하지 않음 → 다음 라우터 시도".
 */
export type RouteHandler = (
  req: Request,
  db: Database,
  url: URL,
  path: string,
  method: string,
) => Response | null;

/** 주소의 한 칸에 적힌 이름이나 id 를 푼다. 풀 수 없는 % 글자면 적힌 그대로 — 예외를 던지면 500 이 된다. */
export function pathPart(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// =============================================================================
// 목록 limit 상한
// =============================================================================

/**
 * 목록 한 번에 주는 행 수 상한. 서버는 한 스레드라 조회 하나가 도는 동안 프록시를 쓰는 모든 세션이 멈춘다.
 * 허브 조회 스크립트가 보내는 최대값(5000)과 같다.
 */
export const LIST_MAX_LIMIT = 5000;

/** 훅 이벤트 목록(events, events/by-type, sessions/:id/events) 상한. payload 원문이 행마다 실려 5000행이면 50MB 가 넘는다. */
export const EVENTS_MAX_LIMIT = 500;

export interface ListLimit {
  /** 조회에 쓸 값(상한 적용 뒤) */
  limit: number;
  /** 요청한 값(없으면 기본값) */
  requested: number;
}

/**
 * 목록 API 의 ?limit= 해석 — limit 을 받는 라우트는 모두 이 함수를 거친다.
 * 양의 정수가 아니면 400 응답을 돌려준다(SQLite 는 LIMIT -1 이 무제한, NaN 은 datatype mismatch 예외).
 * 상한을 넘으면 거절하지 않고 상한으로 낮춘다 — 잘렸는지는 takeList 가 알린다.
 */
export function parseListLimit(url: URL, fallback = 100, max = LIST_MAX_LIMIT): ListLimit | Response {
  const raw = url.searchParams.get('limit');
  if (raw == null || raw === '') return { limit: fallback, requested: fallback };
  const requested = /^\d+$/.test(raw) ? Number(raw) : 0;
  if (requested < 1) return jsonResponse({ success: false, error: 'limit must be a positive integer' }, 400);
  return { limit: Math.min(requested, max), requested };
}

/** 목록 응답 meta 의 limit 부분 — 상한으로 낮췄으면 requested_limit, 뒤에 남은 행이 있으면 truncated 가 붙는다. */
export function limitMeta({ limit, requested }: ListLimit, truncated: boolean) {
  return { limit, ...(requested > limit && { requested_limit: requested }), ...(truncated && { truncated }) };
}

/**
 * 목록을 읽고 응답 meta 의 limit 부분을 만든다. 한 행 더 읽어 뒤에 남은 행이 있는지 본다 — 건수를 따로 세면 표를 한 번 더 훑는다.
 * @param read 앞에서부터 n 행을 읽는다. 최근 n 행을 오래된 순으로 주는 조회에는 쓰지 못한다(남는 행이 맨 앞에 온다)
 */
export function takeList<T>(page: ListLimit, read: (n: number) => T[]) {
  const rows = read(page.limit + 1);
  const truncated = rows.length > page.limit;
  return { rows: truncated ? rows.slice(0, page.limit) : rows, meta: limitMeta(page, truncated) };
}

/** ms epoch 쿼리 파라미터 — 없으면 null, 0 이상 정수가 아니면 undefined(호출부가 400 으로 응답). */
export function parseMsParam(v: string | null): number | null | undefined {
  if (v == null || v === '') return null;
  if (!/^\d+$/.test(v)) return undefined;
  return Number(v);
}

/**
 * 상태 → HTTP 응답(routes/docs-health.ts 와 같은 방식). extra 는 값이 있을 때만 붙인다.
 *   200 ready · 200 stale(지난 값, 다시 계산 중) · 202 computing(data 없음) · 500(계산 실패, 또는 Worker 를 쓸 수 없음)
 */
export function workerStateResponse<T>(state: WorkerState<T>, extra: (data: T) => Record<string, unknown> = () => ({})): Response {
  switch (state.status) {
    case 'computing':
      return jsonResponse({ success: true, status: 'computing', retry_after_ms: state.retryAfterMs }, 202);
    case 'failed':
      return jsonResponse({ success: false, error: state.error }, 500);
    case 'stale':
      return jsonResponse({ success: true, status: 'stale', data: state.data, retry_after_ms: state.retryAfterMs, ...extra(state.data) });
    default:
      return jsonResponse({ success: true, status: 'ready', data: state.data, ...extra(state.data) });
  }
}
