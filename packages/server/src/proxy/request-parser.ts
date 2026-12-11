/**
 * proxy 모듈 — 요청 본문 파싱 (RequestMeta 추출)
 *
 * 책임:
 *  - 클라이언트가 /v1/messages로 보낸 JSON 본문에서 DB·감사용 메타를 추출.
 *  - 응답이 도착하기 전에 한 번에 파싱 (헤더 단계).
 *
 * 추출 필드:
 *  기본 (v15~):
 *    - model, max_tokens, stream, messages.length, tools.length, last user message preview
 *  v20 감사 추가:
 *    - thinking.type   : extended thinking 모드 ('adaptive' 등)
 *    - temperature     : 샘플링 다양성
 *    - system          : 첫 200자 (변경 추적)
 *    - tools[].name    : JSON array string (어떤 도구가 컨텍스트에 노출됐는지)
 *    - metadata.user_id: Anthropic 측 디바이스/계정 식별자
 *  v21 강화:
 *    - systemReminder  : 모든 user 메시지의 <system-reminder> 블록 누적
 *  5.1 K12:
 *    - interruptedToolUseIds : 마지막 user 메시지의 중단 결과 tool_use_id(문서 건강 '중단' 출처)
 *  v22 dedup (ADR-001/002/007):
 *    - systemHash / systemContent / systemByteSize / systemSegmentCount
 *      body.system 본문 정규화(billing-header 제외 + cache_control 무시) → SHA-256.
 *      v21 systemReminder(user 메시지 안 reminder)와 직교 책임 — 절대 섞지 말 것.
 *      RequestMeta의 4개 필드는 optional `?:` 선언 — handler.ts fallback 객체 리터럴 변경 회피.
 *
 * 외부 노출: parseRequestBody(buffer), extractInterruptedToolUseIds(messages)
 * 호출자: handler.ts (요청 진입 직후)
 * 의존성: types, system-hash (v22 — normalizeSystem 단일 진입점)
 */

import type { RequestMeta } from './types';
import { normalizeSystem } from './system-hash';

/**
 * 요청 본문 ArrayBuffer를 파싱하여 RequestMeta로 반환.
 *
 * 본문이 비었거나 JSON 파싱 실패 시 모든 필드 null/0의 기본값 반환 (예외 던지지 않음).
 */
export function parseRequestBody(buffer: ArrayBuffer): RequestMeta {
  const meta: RequestMeta = {
    model: null, messagesCount: 0, maxTokens: null,
    toolsCount: 0, requestPreview: null, isStreamReq: false,
    thinkingType: null, temperature: null, systemPreview: null,
    toolNames: null, metadataUserId: null, systemReminder: null,
  };
  if (!buffer || buffer.byteLength === 0) return meta;

  try {
    const body = JSON.parse(new TextDecoder().decode(buffer));
    meta.model = typeof body.model === 'string' ? body.model : null;
    meta.maxTokens = typeof body.max_tokens === 'number' ? body.max_tokens : null;
    meta.isStreamReq = body.stream === true;
    meta.temperature = typeof body.temperature === 'number' ? body.temperature : null;

    if (body.thinking && typeof body.thinking === 'object'
        && typeof body.thinking.type === 'string') {
      meta.thinkingType = body.thinking.type;
    }

    if (body.metadata && typeof body.metadata === 'object'
        && typeof body.metadata.user_id === 'string') {
      meta.metadataUserId = body.metadata.user_id;
    }

    // system: string 또는 [{type:'text', text:...}] 배열 — 둘 다 처리
    if (typeof body.system === 'string') {
      meta.systemPreview = body.system.slice(0, 200);
    } else if (Array.isArray(body.system)) {
      const joined = body.system
        .filter((s: { type?: string }) => s.type === 'text')
        .map((s: { text?: string }) => s.text ?? '')
        .join(' ');
      meta.systemPreview = joined.slice(0, 200) || null;
    }

    meta.isSubagent = detectSubagent(body.system);

    // v22: body.system 정규화 + SHA-256 hash (system_prompts 테이블 dedup용).
    // billing-header(매 요청 변동 prefix)·cache_control(메타) 제외 후 idx[1]+ text만 결합.
    // 정규화 단일 진입점 — ADR-002. 같은 페르소나는 항상 동일 hash 보장.
    const norm = normalizeSystem(body.system);
    if (norm) {
      meta.systemHash = norm.hash;
      meta.systemContent = norm.normalized;
      meta.systemByteSize = norm.byteSize;
      meta.systemSegmentCount = norm.segmentCount;
    }

    if (Array.isArray(body.messages)) {
      meta.messagesCount = body.messages.length;
      meta.systemReminder = extractSystemReminders(body.messages);
      meta.requestPreview = extractLastUserPreview(body.messages);
      meta.interruptedToolUseIds = extractInterruptedToolUseIds(body.messages);
    }

    if (Array.isArray(body.tools)) {
      meta.toolsCount = body.tools.length;
      const names = body.tools
        .map((t: { name?: string }) => (typeof t.name === 'string' ? t.name : null))
        .filter((n: string | null): n is string => n !== null);
      meta.toolNames = names.length > 0 ? JSON.stringify(names) : null;
    }
  } catch {
    // 파싱 실패 무시 — meta는 기본값 유지
  }

  return meta;
}

/**
 * 모든 user 메시지의 content에서 <system-reminder> 블록을 모아 반환 (v21).
 *
 * 책임:
 *  - role==='user' 메시지를 전부 순회해 reminder가 들어있는 text 항목 수집.
 *  - content가 string 형태인 경우(레거시 호환)도 동일 검사.
 *  - 멀티턴 대화에서 reminder는 첫 user에만 있는 게 아니라 후속 user에도 누적되므로 전부 모은다.
 *
 * 호출자: parseRequestBody (메시지 파싱 직후 1회)
 * 의존성: 없음 (순수 함수)
 *
 * @returns 발견된 reminder들을 \n으로 연결한 문자열, 없으면 null
 */
function extractSystemReminders(messages: ReadonlyArray<unknown>): string | null {
  const reminders: string[] = [];
  for (const raw of messages) {
    const m = raw as { role?: string; content?: unknown };
    if (m?.role !== 'user') continue;
    const content = m.content;
    if (typeof content === 'string') {
      if (content.includes('<system-reminder>')) reminders.push(content);
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      const c = part as { type?: string; text?: string };
      if (c?.type === 'text' && typeof c.text === 'string'
        && c.text.includes('<system-reminder>')) {
        reminders.push(c.text);
      }
    }
  }
  return reminders.length > 0 ? reminders.join('\n') : null;
}

/**
 * 마지막 user 메시지의 텍스트 200자 미리보기 (UI 행 표시용).
 * content는 string 또는 [{type:'text',text}] 배열 둘 다 처리.
 *
 * 호출자: parseRequestBody
 */
function extractLastUserPreview(messages: ReadonlyArray<unknown>): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as { role?: string; content?: unknown };
    if (m?.role !== 'user') continue;
    const content = m.content;
    const text = typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content
            .filter((c) => (c as { type?: string }).type === 'text')
            .map((c) => (c as { text?: string }).text ?? '')
            .join(' ')
        : '';
    return text.slice(0, 200) || null;
  }
  return null;
}

/** Claude Code 가 사용자가 멈춘 도구 결과 옆에 붙이는 표식 텍스트. */
const TOOL_INTERRUPT_MARK = '[Request interrupted by user for tool use]';

/**
 * 마지막 user 메시지에서 사용자가 멈춘 도구의 tool_use_id 를 뽑는다(5.1 K12).
 *
 * 멈춘 도구는 PostToolUse 가 오지 않는다. 다음 요청의 마지막 user 메시지가
 * [tool_result(is_error), 표식 텍스트, 새 부탁] 모양으로 그 결과를 싣는다(운영 사본에서 확인).
 * 표식이 있는 메시지의 오류 결과만 중단으로 본다 — 표식 없는 오류(없는 스킬·명령 실패)는 중단이 아니다.
 * 지난 대화는 매 요청에 다시 실리므로 마지막 메시지만 본다.
 *
 * 호출자: parseRequestBody → persistProxyRequest(markToolUsesInterrupted)
 */
export function extractInterruptedToolUseIds(messages: ReadonlyArray<unknown>): string[] {
  const last = messages[messages.length - 1] as { role?: string; content?: unknown } | undefined;
  if (last?.role !== 'user' || !Array.isArray(last.content)) return [];
  const parts = last.content as Array<{ type?: string; text?: unknown; tool_use_id?: unknown; is_error?: unknown }>;
  const marked = parts.some((p) => p?.type === 'text' && typeof p.text === 'string' && p.text.startsWith(TOOL_INTERRUPT_MARK));
  if (!marked) return [];
  return parts
    .filter((p) => p?.type === 'tool_result' && p.is_error === true && typeof p.tool_use_id === 'string')
    .map((p) => p.tool_use_id as string);
}

/** billing-header 접두어 — Claude Code 가 body.system 첫 text 에 붙이는 요청 메타. */
const BILLING_HEADER_PREFIX = 'x-anthropic-billing-header:';

/**
 * body.system 의 billing-header 로 서브에이전트 요청인지 판정한다.
 * header 가 없으면 null(판정 불가) — 호출 측은 구분 없이 기존 동작을 유지한다.
 */
export function detectSubagent(system: unknown): boolean | null {
  let header: string | null = null;
  if (typeof system === 'string') {
    if (system.startsWith(BILLING_HEADER_PREFIX)) header = system.split('\n', 1)[0];
  } else if (Array.isArray(system)) {
    for (const s of system as Array<{ type?: string; text?: string }>) {
      if (s?.type === 'text' && typeof s.text === 'string' && s.text.startsWith(BILLING_HEADER_PREFIX)) {
        header = s.text.split('\n', 1)[0];
        break;
      }
    }
  }
  if (header === null) return null;
  return /\bcc_is_subagent=true\b/.test(header);
}
