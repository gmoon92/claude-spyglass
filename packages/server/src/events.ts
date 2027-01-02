/**
 * Events Collector - POST /events
 *
 * @description 와일드카드 훅에서 전달되는 raw hook payload를 claude_events 테이블에 저장
 *              + Stop 이벤트의 last_assistant_message를 requests 테이블에 'response' 타입으로 저장
 */

import { randomUUID } from 'node:crypto';
import type { Database } from 'bun:sqlite';
import {
  BATCH_EVENT,
  createEvent,
  createRequest,
  endSession,
  getLatestProxyResponseBefore,
  getRequestById,
  getSessionById,
  metaUsageFailureTarget,
  reactivateSession,
  recordMetaUsageFailure,
  type ClaudeEvent,
} from '@spyglass/storage';
import { ensureSession, getLastTurnId, getTurnIdAt, parseTranscript, projectNameFromCwd, recordSessionHubEnv, takeHubEnv, takeProjectRoot } from './hook';
import { syncAssistantTexts } from './hook/assistant-text-sync';
import { broadcastNewRequest, broadcastSessionUpdate } from './sse';
import { normalizeRequest } from './domain/request-normalizer';
import { enrichRowWithAnomalies } from './domain/anomaly-enricher';
import { diagJson } from './diag-log';
import { logDiscardedPayload } from './hook/discard-diag';
import { recordInstructionLoad } from './hook/doc-loads';
import { recordForkedSkills } from './hook/forked-skills';
import { linkExpansionToPrompt, PROMPT_EXPANSION_EVENT } from './hook/prompt-expansion';
import { readEventStamp } from './hook/event-stamp';
import { finishPendingSync, syncCwdInBackground } from '@spyglass/meta-docs';
import { corsHeaders } from '@spyglass/types';

export interface RawHookPayload {
  hook_event_name: string;
  session_id: string;
  transcript_path?: string;
  cwd?: string;
  agent_id?: string;
  agent_type?: string;
  /** Stop 이벤트에서 Claude의 마지막 assistant 메시지 본문 */
  last_assistant_message?: string;
  [key: string]: unknown;
}

export async function eventsCollectHandler(req: Request, db: Database): Promise<Response> {
  if (req.method !== 'POST') {
    return json(req, { error: 'Method not allowed' }, 405);
  }

  const receivedAt = Date.now();
  let payload: RawHookPayload;
  try {
    payload = await req.json();
  } catch {
    return json(req, { error: 'Invalid JSON' }, 400);
  }

  if (!payload.hook_event_name || !payload.session_id) {
    // hook_event_name 누락분만 discard 진단 — session_id 만 빠진 정상 이벤트는 노이즈라 제외.
    if (!payload.hook_event_name) {
      logDiscardedPayload(payload, 'missing hook_event_name (/events)');
    }
    return json(req, { error: 'Missing required fields: hook_event_name, session_id' }, 400);
  }

  // 발생 시각·식별자(훅 헤더). 같은 식별자를 이미 저장했으면 뒤따르는 처리(응답 저장·실패 집계)까지 모두 건너뛴다.
  const { at, eventId } = readEventStamp(req.headers, receivedAt);
  if (eventId && db.query('SELECT 1 FROM claude_events WHERE event_id = ?').get(eventId)) {
    return json(req, { success: true, event_id: eventId });
  }

  // 허브 환경 태그(hub_env) — 검증해 꺼내고 payload 에서는 지운다(claude_events.payload 에는 원본만 남긴다).
  const hubEnv = takeHubEnv(payload);
  // 프로젝트 루트 — 세션 이름 파생(Stop 의 ensureSession)에만 쓰고 payload 에서는 지운다.
  const projectRoot = takeProjectRoot(payload);

  // /collect와 동일하게 hook-payload.jsonl로 raw 보존 (SessionStart/End/Stop/Notification 등)
  diagJson('hook-payload', {
    hook_event_name: payload.hook_event_name,
    session_id: payload.session_id,
    tool_name: null,
    tool_use_id: null,
    cwd: payload.cwd ?? null,
    raw: payload,
  });

  const p = payload as Record<string, unknown>;
  const stopHookActive = typeof p.stop_hook_active === 'boolean'
    ? (p.stop_hook_active ? 1 : 0)
    : null;

  const event: ClaudeEvent = {
    event_id: eventId ?? crypto.randomUUID(),
    event_type: payload.hook_event_name,
    session_id: payload.session_id,
    transcript_path: payload.transcript_path ?? null,
    cwd: payload.cwd ?? null,
    agent_id: payload.agent_id ?? null,
    agent_type: payload.agent_type ?? null,
    timestamp: at,
    payload: JSON.stringify(payload),
    schema_version: 1,
    permission_mode: (p.permission_mode as string) ?? null,
    source: (p.source as string) ?? null,
    end_reason: (p.reason as string) ?? null,
    model: (p.model as string) ?? null,
    stop_hook_active: stopHookActive,
    task_id: (p.tool_use_id as string) ?? (p.task_id as string) ?? null,
    task_subject: (p.description as string) ?? (p.subject as string) ?? null,
    notification_type: (p.notification_type as string) ?? (p.type as string) ?? null,
  };

  try {
    createEvent(db, event);

    // 허브 요약 #1: Skill/Agent 호출 자체 오류를 stats_meta_usage_hourly 에 +1 (사용자 중단 제외).
    //   실패 정보는 payload 안에만 있어 SQL 트리거로 셀 수 없다. 요약 실패가 이벤트 저장을 막지 않게 격리.
    if (event.event_type === 'PostToolUseFailure') {
      try {
        const target = metaUsageFailureTarget(payload);
        if (target) recordMetaUsageFailure(db, { sessionId: event.session_id, timestamp: event.timestamp, ...target });
      } catch (err) {
        console.warn('[events] meta usage failure record skipped:', err);
      }
    }

    if (event.event_type === BATCH_EVENT) {
      try {
        recordForkedSkills(db, event, payload);
      } catch (err) {
        console.warn('[events] forked skill record skipped:', err);
      }
    }

    if (event.event_type === 'SessionEnd') {
      endSession(db, event.session_id, event.timestamp);
      // v22: 활성 → 비활성 전환 실시간 브로드캐스트 (sidebar 마커 즉시 갱신)
      broadcastSessionUpdate({
        session_id: event.session_id,
        action: 'ended',
        ended_at: event.timestamp,
      });
    } else if (event.event_type === 'SessionStart') {
      // compact/resume: 동일 session_id로 SessionStart 재발생 시 ended_at 클리어
      reactivateSession(db, event.session_id);
      broadcastSessionUpdate({
        session_id: event.session_id,
        action: 'started',
        started_at: event.timestamp,
        ended_at: null,
      });
      // v24: Behavior Definitions 카탈로그 동기화 — 해당 cwd의 project chain 스캔.
      //  응답 뒤에 나눠 돈다(동기로 돌면 0.4~2.9초 동안 모든 요청이 멈췄다). 실패는 synchronizer 가 기록한다.
      if (event.cwd) void syncCwdInBackground(db, event.cwd);
    } else if (event.event_type === 'PreCompact') {
      // 압축 시작 — requests 행이 생기지 않아 new_request 가 안 나가므로 따로 알린다.
      // 웹 세션 상세가 이 신호로 컨텍스트 값을 다시 받아 '압축 후 측정 대기' 로 바꾼다.
      broadcastSessionUpdate({
        session_id: event.session_id,
        action: 'compacting',
      });
    } else if (event.event_type === 'Stop') {
      // Stop: 사용자가 본 Claude 응답 텍스트를 requests 테이블에 'response' 타입으로 저장
      saveAssistantResponse(db, payload, event.timestamp, projectRoot);
    } else if (event.event_type === 'InstructionsLoaded') {
      // 실린 지침 파일의 그때 내용 해시 — 파일은 응답한 뒤에 읽는다(Migration 090).
      recordInstructionLoad(db, event, payload);
    } else if (event.event_type === PROMPT_EXPANSION_EVENT) {
      // `/이름` 직접 부름 확정(5.2) — 먼저 저장된 프롬프트 행에 확장 이름을 단다. 확장이 먼저 오면 프롬프트 저장이 맞춘다.
      //  실패해도 이벤트 저장(200)은 유지 — 정규식 값이 대체 수단으로 남는다.
      try {
        if (event.cwd) finishPendingSync(db, event.cwd);
        linkExpansionToPrompt(db, event.session_id, payload, event.timestamp);
      } catch (err) {
        console.warn('[events] prompt expansion link skipped:', err);
      }
    }

    // Stop 은 위 saveAssistantResponse 에서 세션 행이 보장된다. 그 외 이벤트는 행이 있을 때만 기록되고
    // 없으면 /collect 첫 이벤트나 다음 Stop 에서 다시 시도된다.
    recordSessionHubEnv(db, event.session_id, hubEnv);

    return json(req, { success: true, event_id: event.event_id });
  } catch (error) {
    console.error('[Events] Failed to save event:', error);
    return json(req, { error: 'Failed to save event' }, 500);
  }
}

/**
 * Stop 이벤트의 last_assistant_message를 requests 테이블에 'response' 타입으로 INSERT 후 SSE 브로드캐스트.
 *
 * 동작 원칙:
 *  - last_assistant_message 부재 시 no-op (조용히 종료)
 *  - turn_id는 직전 prompt의 turn_id와 동일하게 매핑 → Turn 탭에서 같은 카드에 표시
 *  - tokens/model은 transcript 마지막 assistant 라인에서 best-effort로 추출
 *  - 실패해도 /events 응답 200 유지 (claude_events 저장은 이미 성공)
 */
function saveAssistantResponse(
  db: Database,
  payload: RawHookPayload,
  timestamp: number,
  projectRoot: string | null,
): void {
  try {
    const sessionId = payload.session_id;
    const transcriptPath = payload.transcript_path ?? '';
    const projectName = projectNameFromCwd(payload.cwd, projectRoot);

    // requests.session_id → sessions(id) FK 보장. 도구 훅 경로(processor)와 동일한 SSoT 재사용.
    // 세션 행이 없는 상태에서 Stop 이 먼저 도착하면 아래 INSERT 가 전부 FK 위반으로 실패한다.
    if (!ensureSession(db, { session_id: sessionId, project_name: projectName, timestamp })) {
      return;
    }

    // ADR-001 P1: turn 마지막 어시스턴트 메시지를 transcript 백필로 먼저 INSERT.
    // 이렇게 하면 같은 메시지가 다음 turn의 PostToolUse 백필에서 중복 INSERT 되는 일이 없고,
    // entry별 자체 timestamp로 turn_id가 정확히 매핑된다.
    // (PostToolUse가 더 발생하지 않는 turn 종료 직전 메시지는 여기서만 살릴 수 있다.)
    let lastEntryMessageId: string | null = null;
    if (transcriptPath) {
      try {
        lastEntryMessageId = syncAssistantTexts(db, transcriptPath, { sessionId, projectName });
      } catch (e) {
        console.error('[Events] transcript backfill on Stop failed:', e);
      }
    }

    // 1차: Stop 훅 payload에서 last_assistant_message 추출
    let message = typeof payload.last_assistant_message === 'string'
      ? payload.last_assistant_message
      : null;
    let proxyFallback: ReturnType<typeof getLatestProxyResponseBefore> = null;

    // 2차: 비어 있으면 같은 session의 최근 proxy 응답으로 fallback (ADR-001 P0).
    // 윈도우 120s — 운영 평균 응답 ~60s, 최대 ~224s를 고려한 절충값.
    if (!message || !message.trim()) {
      proxyFallback = getLatestProxyResponseBefore(db, sessionId, timestamp, 120_000);
      if (proxyFallback?.response_preview && proxyFallback.response_preview.trim()) {
        message = proxyFallback.response_preview;
      } else {
        return;
      }
    }

    // ADR-001 P1: 마지막 메시지가 transcript 백필로 이미 저장됐다면 자체 INSERT 생략.
    // 백필 행이 토큰/모델 메타를 더 정확히 보유하므로 그대로 SSoT로 채택.
    if (lastEntryMessageId) {
      const existsRow = db.query<{ 1: number }, [string]>(
        'SELECT 1 FROM requests WHERE id = ? LIMIT 1',
      ).get(`resp-msg-${lastEntryMessageId}`);
      if (existsRow) return;
    }

    // tokens/model: transcript 파싱 best-effort, 실패 시 proxy fallback
    const usage = transcriptPath ? parseTranscript(transcriptPath) : null;
    const transcriptOk = usage !== null
      && usage.inputTokens.confidence !== 'error'
      && usage.outputTokens.confidence !== 'error';

    let tokensInput = 0;
    let tokensOutput = 0;
    let cacheCreate = 0;
    let cacheRead = 0;
    let model: string | null = null;
    let tokensConfidence: 'high' | 'low' | 'error';
    let tokensSource: 'transcript' | 'proxy' | 'unavailable';

    if (transcriptOk && usage) {
      tokensInput = usage.inputTokens.value ?? 0;
      tokensOutput = usage.outputTokens.value ?? 0;
      cacheCreate = usage.cacheCreationTokens.value ?? 0;
      cacheRead = usage.cacheReadTokens.value ?? 0;
      model = usage.model || null;
      tokensConfidence = 'high';
      tokensSource = 'transcript';
    } else if (proxyFallback) {
      tokensInput = proxyFallback.tokens_input;
      tokensOutput = proxyFallback.tokens_output;
      cacheCreate = proxyFallback.cache_creation_tokens;
      cacheRead = proxyFallback.cache_read_tokens;
      model = proxyFallback.model;
      tokensConfidence = (tokensInput > 0 || tokensOutput > 0) ? 'low' : 'error';
      tokensSource = (tokensInput > 0 || tokensOutput > 0) ? 'proxy' : 'unavailable';
    } else {
      tokensConfidence = 'error';
      tokensSource = 'unavailable';
    }

    // turn_id 매핑: Stop 시각 기준 가장 가까운 prompt의 turn_id (ADR-001 P1).
    // 단순히 getLastTurnId를 쓰면 다음 turn이 시작된 직후 도착한 Stop 처리 시
    // 새 turn에 잘못 묶일 수 있어 시각 기반 조회를 우선한다.
    const turnId = getTurnIdAt(db, sessionId, timestamp)
      ?? getLastTurnId(db, sessionId)
      ?? undefined;

    // ADR-001 P1-E: transcript 마지막 entry의 message_id가 곧 proxy의 api_request_id.
    // 이 매칭은 시간 윈도우 의존이 0초이며 Anthropic 외부 ID 동일성으로 확정적이다.
    // 미스 시(transcript 미존재 등) 기존 v19 시간 기반 cross-link로 폴백.
    let resolvedApiRequestId: string | null = lastEntryMessageId ?? null;
    if (!resolvedApiRequestId) {
      const apiReqIdRow = db.query<{ api_request_id: string }, [string, number]>(
        `SELECT api_request_id FROM proxy_requests
         WHERE session_id = ? AND api_request_id IS NOT NULL
           AND timestamp <= ?
         ORDER BY timestamp DESC LIMIT 1`,
      ).get(sessionId, timestamp);
      resolvedApiRequestId = apiReqIdRow?.api_request_id ?? null;
    }

    const id = `resp-${timestamp}-${randomUUID().slice(0, 8)}`;
    const previewText = message.slice(0, 2000);

    createRequest(db, {
      id,
      session_id: sessionId,
      timestamp,
      type: 'response',
      tool_name: undefined,
      tool_detail: undefined,
      turn_id: turnId,
      model: model ?? undefined,
      tokens_input: tokensInput,
      tokens_output: tokensOutput,
      tokens_total: tokensInput + tokensOutput,
      duration_ms: 0,
      payload: JSON.stringify(payload),
      source: 'claude-code-hook',
      cache_creation_tokens: cacheCreate,
      cache_read_tokens: cacheRead,
      preview: previewText,
      tool_use_id: null,
      event_type: 'assistant_response',
      tokens_confidence: tokensConfidence,
      tokens_source: tokensSource,
      api_request_id: resolvedApiRequestId,
    });

    const session = getSessionById(db, sessionId);
    // ADR-001/002: 저장된 raw 행을 다시 SELECT → 정규화 → 송출 (페이로드 SSoT 단일화)
    // anomaly-bloated-sys ADR-003: bloated_sys / agent_spike 필드 부여
    const rawRow = getRequestById(db, id);
    if (rawRow) {
      const normalized = enrichRowWithAnomalies(db, normalizeRequest(rawRow));
      broadcastNewRequest(normalized, {
        session_total_tokens: session?.total_tokens ?? (tokensInput + tokensOutput),
        event_phase: 'created',
      });
    }
  } catch (error) {
    console.error('[Events] Failed to save assistant response:', error);
  }
}

// CORS 헤더는 origin 허용 판단까지 SSoT(corsHeaders)가 책임진다 — req 의 Origin 을 넘긴다.
function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(req) },
  });
}
