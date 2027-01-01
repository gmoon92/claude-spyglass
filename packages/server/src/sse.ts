/**
 * SSE (Server-Sent Events) Streaming
 *
 * @description 실시간 데이터 변경 브로드캐스트 — hook(requests)과 proxy(proxy_requests) 두 채널을
 *              브라우저로 push. 채널별 이벤트 타입: 'new_request' / 'new_proxy_request'.
 *
 * ADR-002 (log-view-unification):
 *   `new_request` 이벤트는 hook 채널 단일 진입점이며, 페이로드는 NormalizedRequest + event_phase.
 *   `event_phase: 'created' | 'updated'` discriminator로 신규/갱신을 구분 (별도 이벤트 타입 신설 X).
 *   클라이언트는 `data-request-id` 존재 여부로 in-place 갱신 vs prepend 분기.
 *
 * 느린 구독자: 읽지 않는 연결에 보낸 것은 서버 메모리에 쌓인다. 연결마다 MAX_BACKLOG_BYTES 를 넘으면 끊는다.
 *   화면은 오류를 받거나 핑이 멎으면 다시 붙고, 빠진 구간은 다시 읽어 메운다(web app/app-sse.ts markResync, tui useSSE refill).
 */

import { hideBody } from './domain/hide-body';
import type { NormalizedRequest } from './domain/request-normalizer';
import { corsHeaders, SSE_PING_MS } from '@spyglass/types';
import { logVerbose } from '@spyglass/storage';

// =============================================================================
// 타입 정의
// =============================================================================

/**
 * SSE 이벤트 타입
 *
 * - 'new_request'       : 훅(hooks) 데이터 (requests 테이블 신규 행)
 * - 'new_proxy_request' : 프록시 데이터 (proxy_requests 테이블 신규 행)
 *                         별도 채널 — payload 시그니처가 다르고 source='proxy' 마커 포함
 *                         @see docs/plans/proxy-sse-integration/adr.md ADR-001
 */
export type SSEEventType =
  | 'new_request'
  | 'new_proxy_request'
  | 'session_update'
  | 'token_update'
  | 'stats_update'
  | 'again_update' // 「또」의 금이나 물을 것이 바뀌었다(again/door.ts)
  | 'ping'
  | 'server_shutdown';

/**
 * SSE 이벤트 데이터
 */
export interface SSEEvent {
  type: SSEEventType;
  timestamp: number;
  data?: Record<string, unknown>;
}

// =============================================================================
// 연결 관리
// =============================================================================

type Controller = ReadableStreamDefaultController<Uint8Array>;

/**
 * 한 연결에 쌓아 둘 수 있는 양. 소켓 버퍼(약 1.3MB)가 찬 뒤부터 쌓인다.
 * 14일치 이벤트 107,524건에서 하나의 최대가 1.03MB(훅 원문을 통째로 싣는다), 가장 바쁜 1분의 합이 7.7MB 였다 —
 * 1분쯤 멈췄다 돌아오는 화면은 끊지 않고, 멈춘 채로 있는 화면만 끊는 값이다.
 */
export const MAX_BACKLOG_BYTES = 8 * 1024 * 1024;

/** 활성 SSE 연결 → 그 연결의 핑 타이머. */
const connections = new Map<Controller, ReturnType<typeof setInterval>>();

/** SSE 연결 추가 — 첫 메시지를 보내고 핑을 건다. */
function addConnection(controller: Controller): void {
  // 주기적 핑 — 화면은 이것이 끊기면 연결이 죽은 것으로 보고 다시 붙는다(types SSE_SILENCE_MS)
  connections.set(controller, setInterval(() => {
    sendEvent(controller, { type: 'ping', timestamp: Date.now(), data: { connections: connections.size } });
  }, SSE_PING_MS));
  logVerbose(`[SSE] Client connected. Total: ${connections.size}`);

  // 초기 연결 메시지 전송
  sendEvent(controller, {
    type: 'ping',
    timestamp: Date.now(),
    data: { message: 'Connected to spyglass' },
  });
}

/** SSE 연결 제거(멱등). */
function removeConnection(controller: Controller): void {
  const ping = connections.get(controller);
  if (ping === undefined) return;
  clearInterval(ping);
  connections.delete(controller);
  logVerbose(`[SSE] Client disconnected. Total: ${connections.size}`);
}

/**
 * 밀린 연결을 끊는다. close() 는 쌓인 것을 다 보낼 때까지 들고 있으므로(읽지 않으면 영영) error() 로 버린다.
 */
function dropConnection(controller: Controller): void {
  removeConnection(controller);
  console.warn(`[SSE] Dropped a subscriber that stopped reading (${MAX_BACKLOG_BYTES / 1024 / 1024}MB behind)`);
  try {
    // 쌓인 것은 바로 풀리지만 소켓은 안 닫힐 때가 있다 — 그때는 핑이 멎은 것을 보고 화면이 스스로 다시 붙는다.
    // 까닭을 넘기면 Bun 이 잡히지 않은 오류로 보고 스택까지 찍으므로 위에서 한 줄로 남긴다.
    controller.error();
  } catch {
    // 이미 닫힌 연결
  }
}

// =============================================================================
// 이벤트 전송
// =============================================================================

const encoder = new TextEncoder();

/**
 * 단일 연결에 이벤트 전송. 쌓인 양이 상한에 닿은 연결은 보내지 않고 끊는다
 * (desiredSize = 상한 − 쌓인 바이트, 닫힌 연결은 0, 오류로 끝난 연결은 null).
 */
function sendEvent(controller: Controller, event: SSEEvent): void {
  if ((controller.desiredSize ?? 0) <= 0) {
    dropConnection(controller);
    return;
  }
  try {
    const data = JSON.stringify(event);
    const chunk = encoder.encode(`event: ${event.type}\ndata: ${data}\n\n`);
    controller.enqueue(chunk);
  } catch (error) {
    console.error('[SSE] Failed to send event:', error);
  }
}

/**
 * 모든 연결에 이벤트 브로드캐스트
 */
export function broadcastUpdate(event: Omit<SSEEvent, 'timestamp'>): void {
  const fullEvent: SSEEvent = {
    ...hideBody(event),
    timestamp: Date.now(),
  };
  for (const controller of [...connections.keys()]) sendEvent(controller, fullEvent);
}

/**
 * `new_request` SSE 이벤트 메타.
 *  - `session_total_tokens`: 세션 누적 토큰 (사이드바 갱신용)
 *  - `event_phase`: 'created' (default) | 'updated' — discriminator (ADR-002)
 */
export interface NewRequestMeta {
  session_total_tokens: number;
  event_phase?: 'created' | 'updated';
}

/**
 * SSE `new_request` 페이로드 빌더 (pure function — 테스트 가능, ADR-002).
 *
 * NormalizedRequest 본문에 메타(session_total_tokens, event_phase)를 합쳐
 * SSE 이벤트로 송출할 객체를 만든다. 외부 effect 없음.
 *
 * 분리 목적:
 *  - broadcastNewRequest는 connections Set에 의존(외부 effect)이라 단위 테스트 어렵다.
 *  - 페이로드 contract만 검증하기 위해 pure function으로 추출.
 */
export function buildNewRequestEvent(
  req: NormalizedRequest,
  meta: NewRequestMeta,
): Omit<SSEEvent, 'timestamp'> {
  return {
    type: 'new_request',
    data: {
      ...req,
      session_total_tokens: meta.session_total_tokens,
      event_phase: meta.event_phase ?? 'created',
    },
  };
}

/**
 * 새/갱신 요청 알림 브로드캐스트 (ADR-002).
 *
 * @param req - 정규화된 Request 본문 (NormalizedRequest, sub_type/trust_level/model 폴백 포함)
 * @param meta - 추가 메타: event_phase ('created'|'updated'), session_total_tokens
 *
 * `event_phase`:
 *  - 'created' (default) — 첫 INSERT (또는 pre_tool→tool 병합 첫 노출)
 *  - 'updated' — 기존 행이 backfill/UPDATE로 갱신됨 → 클라가 in-place 갱신 (ADR-007)
 */
export function broadcastNewRequest(
  req: NormalizedRequest,
  meta: NewRequestMeta,
): void {
  broadcastUpdate(buildNewRequestEvent(req, meta));
}

/**
 * 프록시 신규 요청 브로드캐스트 — proxy.ts 전용
 *
 * 훅 데이터(`broadcastNewRequest`)와 별도 채널로 흘려보낸다.
 * payload에 `source: 'proxy'` 마커를 명시해 클라이언트가 출처를 구분할 수 있게 한다.
 *
 * @see docs/plans/proxy-sse-integration/adr.md ADR-001
 *
 * v22 (system-prompt-exposure ADR-005): system_hash·system_byte_size 두 필드 추가.
 *  - system 본문(content, 최대 28KB)은 절대 동봉하지 않음 — N 클라이언트 부하 방지.
 *  - 본문 lazy-fetch는 GET /api/system-prompts/:hash (T-08).
 */
export interface ProxyBroadcastPayload {
  id: string;
  /** Claude Code 세션 id(x-claude-code-session-id). 세션 상세 LLM Input 의 실시간 갱신 필터 키 —
   *  웹 use-detail-aux 가 proxyFeed 에서 이 값으로 현재 세션 매칭 → requestId 점프 → messages 재조회. */
  session_id: string | null;
  timestamp: number;
  method: string;
  path: string;
  status_code: number | null;
  response_time_ms: number | null;
  model: string | null;
  tokens_input: number;
  tokens_output: number;
  cache_creation_tokens: number;
  cache_read_tokens: number;
  tokens_per_second: number | null;
  is_stream: boolean;
  messages_count: number;
  max_tokens: number | null;
  tools_count: number;
  request_preview: string | null;
  stop_reason: string | null;
  response_preview: string | null;
  error_type: string | null;
  error_message: string | null;
  first_token_ms: number | null;
  api_request_id: string | null;
  /** v22: system_prompts 참조. 본문은 미동봉, lazy-fetch는 GET /api/system-prompts/:hash. */
  system_hash?: string | null;
  /** v22: UI 'X KB' 라벨용 hot data. */
  system_byte_size?: number | null;
}

export function broadcastNewProxyRequest(p: ProxyBroadcastPayload): void {
  broadcastUpdate({
    type: 'new_proxy_request',
    data: { source: 'proxy', ...p },
  });
}

/**
 * 세션 업데이트 브로드캐스트.
 *
 * 발생 케이스:
 *  - 'token_update': hook이 새 요청을 저장해 total_tokens 증가했을 때
 *  - 'started'     : 새 세션 첫 hook 도달 또는 SessionStart 훅
 *  - 'ended'       : SessionEnd 훅 도달 (ended_at 채워짐)
 *  - 'compacting'  : PreCompact 훅 도달 (컨텍스트 압축 시작 — 다음 요청 전까지 현재 컨텍스트 값이 압축 전 값)
 *
 * 웹 측은 'session_update' 이벤트 listener에서 캐시 갱신 + 사이드바 재렌더.
 */
export function broadcastSessionUpdate(sessionData: {
  session_id: string;
  total_tokens?: number;
  request_count?: number;
  action?: 'started' | 'ended' | 'token_update' | 'compacting';
  started_at?: number;
  ended_at?: number | null;
  project_name?: string;
}): void {
  broadcastUpdate({
    type: 'session_update',
    data: sessionData,
  });
}

// =============================================================================
// 핸들러
// =============================================================================

/**
 * SSE 엔드포인트 핸들러
 */
export function sseRouter(req: Request): Response {
  let activeController: Controller | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      activeController = controller;
      addConnection(controller);
    },

    cancel() {
      if (activeController) removeConnection(activeController);
    },
  }, new ByteLengthQueuingStrategy({ highWaterMark: MAX_BACKLOG_BYTES }));

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      // CORS 헤더는 origin 허용 판단까지 SSoT(corsHeaders)가 책임.
      ...corsHeaders(req),
    },
  });
}

// =============================================================================
// 유틸리티
// =============================================================================

/**
 * 현재 연결 수 조회
 */
export function getConnectionCount(): number {
  return connections.size;
}

/**
 * 모든 연결 종료
 */
export function closeAllConnections(): void {
  for (const controller of [...connections.keys()]) {
    removeConnection(controller);
    try {
      controller.close();
    } catch {
      // 이미 닫힌 연결 무시
    }
  }
  logVerbose('[SSE] All connections closed');
}
