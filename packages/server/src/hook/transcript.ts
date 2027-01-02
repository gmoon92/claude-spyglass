/**
 * hook 모듈 — transcript JSONL 파싱
 *
 * 책임:
 *  - Claude Code가 디스크에 쓰는 transcript JSONL 파일을 읽어 토큰 usage + model 추출
 *  - 메인 세션 transcript와 서브에이전트 transcript의 경로 규약을 정의
 *
 * 외부 노출 (export):
 *  - parseTranscript(path)              : 단일 transcript에서 마지막 assistant의 usage·model 추출
 *  - resolveSubagentTranscriptPath(...) : 서브에이전트 전용 transcript 경로 계산
 *  - extractSubagentToolCalls(path)     : 서브 transcript에서 모든 tool_use 항목 추출
 *  - parseAssistantTextLine(bytes)      : 한 줄에서 assistant text 응답 추출 (v22 — 중간 응답 보존용)
 *  - parseAssistantMessageId(bytes)     : assistant 줄의 message.id
 *
 * 호출자:
 *  - transcript-context.ts: hook payload 컨텍스트에 따라 어느 transcript를 볼지 결정 후 호출
 *  - handlers/post-tool-use.handler.ts: Agent 분기에서 자식 tool_use 추출
 *  - assistant-text-sync.ts: 늘어난 줄에서 텍스트 응답 추출
 *
 * 의존성:
 *  - transcript-lines.ts: 필요한 구간만 줄 단위로 읽기. 훅마다 파일 전체를 읽지 않는다(수백 MB 까지 커진다)
 *  - node:fs (readFileSync): 끝난 서브에이전트 기록만 한 번에 읽는다
 *  - diag-log: 진단 로그 (model-trace.log)
 */

import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { diagLog } from '../diag-log';
import { readLinesFromEnd } from './transcript-lines';
import type { TokenResult, TranscriptUsage, SubagentChildToolCall } from './types';

/**
 * transcript JSONL 파일에서 마지막 assistant 메시지의 usage + model 추출.
 *
 * transcript_path의 JSONL은 각 라인이 독립 JSON 객체.
 * 마지막 type='assistant' 라인에서 message.usage, message.model 추출.
 *
 * 반환 형식:
 *  - 파일 미존재: 모든 토큰 value=null, error='NOT_FOUND'
 *  - JSON 파싱 실패: error='PARSE_ERROR'
 *  - usage 필드 부재(드물지만 model만 있는 케이스): error='NO_USAGE', model은 채움
 *  - 성공: value=n, confidence='high', source='transcript'
 *
 * toolUseId(선택, PostToolUse): usage 를 읽은 응답(message.id)이 그 tool_use 를 담은 응답과 같으면 messageId 로 돌려준다.
 *  transcript 는 한 응답의 블록마다 줄을 따로 쓰고 같은 usage 를 반복해 적는다 → 병렬 도구 행들이 같은 usage 를 갖는다.
 *  messageId 가 중복 제거 열쇠(api_request_id)가 된다(storage token-usage.ts). 다르면 비워 둔다 — 그 usage 는 이 도구의
 *  응답 값이 아니므로 열쇠로 묶으면 안 된다.
 *
 * 알려진 한계 — 새 세션 첫 prompt:
 *  transcript에 user 라인만 1개 있을 때(`NO_ASSISTANT_LINE`)는 model='', tokens=0.
 *  이 케이스는 proxy 측 backfill로 보정한다. (proxy/backfill.ts)
 */
export function parseTranscript(transcriptPath: string, toolUseId?: string): TranscriptUsage {
  const errorResult = (err: string): TokenResult => ({
    value: null,
    confidence: 'error',
    source: 'unavailable',
    error: err,
  });

  const successResult = (value: number): TokenResult => ({
    value,
    confidence: 'high',
    source: 'transcript',
  });

  const defaultResult: TranscriptUsage = {
    inputTokens: errorResult('NOT_FOUND'),
    outputTokens: errorResult('NOT_FOUND'),
    cacheCreationTokens: errorResult('NOT_FOUND'),
    cacheReadTokens: errorResult('NOT_FOUND'),
    model: '',
  };

  if (!transcriptPath) {
    diagLog('model-trace', `parseTranscript: empty path → defaultResult(model='')`);
    return defaultResult;
  }

  let fd: number | undefined;
  try {
    fd = openSync(transcriptPath, 'r');
    // 마지막 assistant 메시지 탐색 (뒤에서 앞으로) — 최신 turn의 usage만 필요
    const lines = readLinesFromEnd(fd, fstatSync(fd).size);
    for (const bytes of lines) {
      const line = bytes.toString('utf-8');
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line) as Record<string, unknown>;
        if (entry.type !== 'assistant') continue;

        const message = entry.message as Record<string, unknown> | undefined;
        if (!message) continue;

        const usage = message.usage as Record<string, unknown> | undefined;
        if (!usage) {
          diagLog('model-trace',
            `parseTranscript: NO_USAGE path=${transcriptPath} model='${(message.model as string) ?? ''}'`,
          );
          return {
            inputTokens: errorResult('NO_USAGE'),
            outputTokens: errorResult('NO_USAGE'),
            cacheCreationTokens: errorResult('NO_USAGE'),
            cacheReadTokens: errorResult('NO_USAGE'),
            model: (message.model as string) ?? '',
          };
        }

        const extractedModel = (message.model as string) ?? '';
        diagLog('model-trace', `parseTranscript: OK path=${transcriptPath} model='${extractedModel}'`);
        const lastId = typeof message.id === 'string' ? message.id : undefined;
        return {
          inputTokens: successResult((usage?.input_tokens as number) ?? 0),
          outputTokens: successResult((usage?.output_tokens as number) ?? 0),
          cacheCreationTokens: successResult((usage?.cache_creation_input_tokens as number) ?? 0),
          cacheReadTokens: successResult((usage?.cache_read_input_tokens as number) ?? 0),
          model: extractedModel,
          messageId: lastId && toolUseId && (hasToolUse(message, toolUseId) || isToolUseInMessage(lines, lastId, toolUseId))
            ? lastId
            : undefined,
        };
      } catch {
        diagLog('model-trace', `parseTranscript: PARSE_ERROR path=${transcriptPath}`);
        return {
          inputTokens: errorResult('PARSE_ERROR'),
          outputTokens: errorResult('PARSE_ERROR'),
          cacheCreationTokens: errorResult('PARSE_ERROR'),
          cacheReadTokens: errorResult('PARSE_ERROR'),
          model: '',
        };
      }
    }
    diagLog('model-trace',
      `parseTranscript: NO_ASSISTANT_LINE path=${transcriptPath} → defaultResult(model='')`,
    );
  } catch (err) {
    diagLog('model-trace',
      `parseTranscript: READ_FAIL path=${transcriptPath} err=${(err as Error).message}`,
    );
    // 파일 읽기 실패 → defaultResult (NOT_FOUND)
  } finally {
    if (fd !== undefined) closeSync(fd);
  }

  return defaultResult;
}

/**
 * 마지막 응답(messageId)의 앞쪽 줄에 그 tool_use 가 있는지. linesBefore 는 뒤에서 앞으로 준다.
 *
 * 한 응답의 줄들은 사이에 tool_result 가 끼어도 다른 응답과 섞이지 않는다(2026-12 실측: 기록 1,500개 7.3GB 에서 0건).
 * 그래서 다른 응답을 만나면 멈춘다 — 아직 기록되지 않은 tool_use 를 찾느라 파일 처음까지 읽지 않는다.
 */
function isToolUseInMessage(linesBefore: Iterable<Buffer>, messageId: string, toolUseId: string): boolean {
  for (const bytes of linesBefore) {
    const message = parseAssistantMessage(bytes);
    if (typeof message?.id !== 'string') continue;
    if (message.id !== messageId) return false;
    if (hasToolUse(message, toolUseId)) return true;
  }
  return false;
}

function hasToolUse(message: Record<string, unknown>, toolUseId: string): boolean {
  const { content } = message;
  return Array.isArray(content) && content.some((block) => block?.type === 'tool_use' && block.id === toolUseId);
}

/** 줄이 assistant 응답이면 message, 아니면(다른 종류·깨진 줄) null. */
function parseAssistantMessage(bytes: Buffer): Record<string, unknown> | null {
  return parseAssistantEntry(bytes)?.message ?? null;
}

interface AssistantEntry {
  timestamp?: string;
  version?: unknown;
  message: Record<string, unknown>;
}

function parseAssistantEntry(bytes: Buffer): AssistantEntry | null {
  if (!bytes.includes('"assistant"')) return null; // 대부분의 줄은 파싱하지 않는다
  try {
    const entry = JSON.parse(bytes.toString('utf-8')) as (Partial<AssistantEntry> & { type?: string }) | null;
    if (entry?.type !== 'assistant' || !entry.message) return null;
    return { timestamp: entry.timestamp, version: entry.version, message: entry.message };
  } catch {
    return null;
  }
}

/** assistant 줄의 message.id. 다른 종류의 줄이면 null. */
export function parseAssistantMessageId(bytes: Buffer): string | null {
  const id = parseAssistantMessage(bytes)?.id;
  return typeof id === 'string' ? id : null;
}

/**
 * 서브에이전트 전용 transcript 경로 계산.
 *
 * Claude Code 규약:
 *   메인 transcript: <projects-dir>/<session_id>.jsonl
 *   서브 transcript: <projects-dir>/<session_id>/subagents/agent-<agent_id>.jsonl
 *
 * 호출 시점:
 *  - PreToolUse(서브에이전트 내부): agent_id 자체로 서브 경로 계산
 *  - PostToolUse(Agent tool 종료): tool_response.agentId로 서브 경로 계산
 */
export function resolveSubagentTranscriptPath(
  transcriptPath: string,
  sessionId: string,
  agentId: string,
): string {
  const lastSlash = transcriptPath.lastIndexOf('/');
  const dir = lastSlash >= 0 ? transcriptPath.slice(0, lastSlash) : '';
  return `${dir}/${sessionId}/subagents/agent-${agentId}.jsonl`;
}

/**
 * 서브에이전트 transcript JSONL을 파싱하여 모든 tool_use 항목을 추출 (Migration 017).
 *
 * 표준 Anthropic message format 가정:
 *   각 line = {type: 'assistant', timestamp: ISO8601, message: {model, usage, content: [...]}}
 *   content[].type === 'tool_use' → {id, name, input}
 *
 * usage/model 부여 규칙:
 *  - 한 assistant 응답 안에 여러 tool_use가 있으면 첫 tool_use에만 usage 부여 (1회 청구가 맞음)
 *  - 후속 tool_use는 tokens_*=0 (통계 왜곡 방지)
 *
 * 파일 미존재/파싱 실패 시 빈 배열 반환 (수집은 계속 진행).
 *
 * 호출자: raw-handler.ts (PostToolUse + tool_name='Agent')
 */
export function extractSubagentToolCalls(
  subTranscriptPath: string,
): SubagentChildToolCall[] {
  let content: string;
  try {
    content = readFileSync(subTranscriptPath, 'utf-8');
  } catch {
    return [];
  }

  const result: SubagentChildToolCall[] = [];
  const lines = content.split('\n').filter((l: string) => l.trim());

  // anomaly-bloated-sys T-07: rolling Skill/Task parent.
  //  - 자식 transcript를 시간 순으로 훑으면서 Skill/Task tool_use 를 만나면
  //    이후 형제 tool_use들의 parent_tool_use_id 를 그 Skill/Task 의 id로 승격.
  //  - 또 다른 Skill/Task 가 등장하면 가장 가까운 Skill/Task 를 부모로 교체.
  //  - Skill/Task 외 일반 tool_use 는 부모를 변경하지 않음 (그 형제로 취급).
  //  결과: WITH RECURSIVE(깊이 3, Agent → Skill → Tool) 가 정확히 펼쳐짐.
  let rollingParentToolUseId: string | null = null;

  for (const line of lines) {
    if (!line.includes('"tool_use"')) continue; // 큰 tool_result 줄은 파싱하지 않는다
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (entry.type !== 'assistant') continue;

    const message = entry.message as Record<string, unknown> | undefined;
    if (!message) continue;

    const contentArr = message.content as Array<Record<string, unknown>> | undefined;
    if (!Array.isArray(contentArr)) continue;

    const usage = (message.usage ?? {}) as Record<string, unknown>;
    const model = (message.model as string) ?? '';
    const ts = entry.timestamp as string | undefined;
    const timestampMs = ts ? Date.parse(ts) : Date.now();

    let firstToolUseInResponse = true;
    for (const block of contentArr) {
      if (block.type !== 'tool_use') continue;
      const id = block.id as string | undefined;
      const name = block.name as string | undefined;
      if (!id || !name) continue;

      // usage는 첫 tool_use에만 부여 (assistant 응답당 1회 청구 → 통계 왜곡 방지)
      const tokensInput = firstToolUseInResponse ? ((usage.input_tokens as number) ?? 0) : 0;
      const tokensOutput = firstToolUseInResponse ? ((usage.output_tokens as number) ?? 0) : 0;
      const cacheCreationTokens = firstToolUseInResponse
        ? ((usage.cache_creation_input_tokens as number) ?? 0)
        : 0;
      const cacheReadTokens = firstToolUseInResponse
        ? ((usage.cache_read_input_tokens as number) ?? 0)
        : 0;

      result.push({
        toolUseId: id,
        toolName: name,
        toolInput: (block.input ?? {}) as Record<string, unknown>,
        timestampMs: Number.isFinite(timestampMs) ? timestampMs : Date.now(),
        model,
        tokensInput,
        tokensOutput,
        cacheCreationTokens,
        cacheReadTokens,
        // T-07: 직속 부모. null이면 호출자가 Agent tool_use_id 로 폴백.
        parentToolUseId: rollingParentToolUseId,
      });
      firstToolUseInResponse = false;

      // 다음 형제부터 본 Skill/Task 를 부모로 사용 (자기 자신은 형제 — 부모 변경 후 적용).
      if (isSubagentParentTool(name)) {
        rollingParentToolUseId = id;
      }
    }
  }

  return result;
}

/**
 * Skill/Task 계열인지 판별 — subagent transcript 안에서 자식 트리의 부모가 될 수 있는 도구.
 * Agent 는 subagent transcript 안에 다시 등장하지 않으므로 제외 (메인 transcript에만 존재).
 */
function isSubagentParentTool(toolName: string): boolean {
  return (
    toolName === 'Skill' ||
    toolName === 'Task' ||
    toolName.startsWith('Skill') ||
    toolName.startsWith('Task')
  );
}

/**
 * v22 — 메인 transcript의 assistant 텍스트 응답 1건.
 *
 * 배경:
 *  - Stop 훅은 turn 종료 시 1회만 발생하고 last_assistant_message는 마지막 1건만 담음.
 *  - 한 turn 안에서 어시스턴트가 도구 호출 사이사이 여러 번 텍스트를 출력하지만 hook으로는
 *    중간 응답이 보존되지 않음 → 사용자 화면에 마지막 응답만 보이는 문제.
 *
 * 토큰 부여:
 *  - usage는 한 entry에 한 번만. text 블록만 있는 entry는 그대로 usage 사용.
 *  - 같은 message_id의 텍스트가 여러 줄이면 먼저 나온 것을 남긴다(저장 쪽 INSERT OR IGNORE).
 */
export interface AssistantTextEntry {
  messageId: string;
  text: string;
  timestampMs: number;
  model: string;
  /** 이 줄을 적은 Claude Code 의 버전. 없으면 null. */
  version: string | null;
  tokensInput: number;
  tokensOutput: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
}

/**
 * transcript 한 줄에서 텍스트 응답을 꺼낸다. 한 줄의 text 블록은 모두 합친다.
 *
 * message_id를 idempotent 키로 노출 → 저장 쪽이 응답 행 id를 `resp-msg-<message_id>`로 만든다.
 *
 * @returns 텍스트가 없는 줄, 다른 종류의 줄, 깨진 줄이면 null
 */
export function parseAssistantTextLine(bytes: Buffer): AssistantTextEntry | null {
  if (!bytes.includes('"text"')) return null;
  const entry = parseAssistantEntry(bytes);
  if (!entry) return null;
  const { message } = entry;
  const messageId = message.id as string | undefined;
  if (!messageId || !Array.isArray(message.content)) return null;

  const text = (message.content as Array<Record<string, unknown> | null>)
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block?.text as string)
    .join('\n')
    .trim();
  if (!text) return null;

  const usage = (message.usage ?? {}) as Record<string, unknown>;
  const timestampMs = entry.timestamp ? Date.parse(entry.timestamp) : Date.now();

  return {
    messageId,
    text,
    timestampMs: Number.isFinite(timestampMs) ? timestampMs : Date.now(),
    model: (message.model as string) ?? '',
    version: typeof entry.version === 'string' ? entry.version : null,
    tokensInput: (usage.input_tokens as number) ?? 0,
    tokensOutput: (usage.output_tokens as number) ?? 0,
    cacheCreationTokens: (usage.cache_creation_input_tokens as number) ?? 0,
    cacheReadTokens: (usage.cache_read_input_tokens as number) ?? 0,
  };
}
