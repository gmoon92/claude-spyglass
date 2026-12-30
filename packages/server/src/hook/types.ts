/**
 * hook 모듈 — 공용 타입 정의
 *
 * 책임:
 *  - hook → /collect 데이터 흐름에서 통과하는 모든 데이터 형상을 정의한다.
 *  - 다른 hook/* 모듈은 모두 여기서 타입만 import한다 (구현 의존 금지).
 *
 * 주요 타입:
 *  - ClaudeHookPayload      : Claude Code 훅이 stdin으로 전달하는 raw 페이로드 (원문)
 *  - NormalizedHookPayload  : Strategy 핸들러가 정제한 내부 형식 (processHookEvent의 입력)
 *  - HookProcessResult      : /collect 엔드포인트 응답 본문
 *  - TokenResult            : transcript 파싱 결과 (신뢰도 정보 포함)
 *  - TranscriptUsage        : transcript에서 추출한 token usage 묶음
 *  - SubagentChildToolCall  : 서브에이전트 transcript에서 발견한 자식 tool_use
 *
 * Deprecated alias (외부 호환):
 *  - CollectPayload = NormalizedHookPayload
 *  - CollectResult  = HookProcessResult
 *
 * 의존성:
 *  - 없음 (순수 타입 모듈, 외부 패키지 X)
 */

/**
 * Claude Code 훅이 stdin으로 전달하는 raw payload 구조.
 *
 * `hook_event_name` 기반으로 어느 필드가 채워지는지 결정된다:
 *  - UserPromptSubmit: prompt
 *  - PreToolUse / PostToolUse: tool_name, tool_input, tool_use_id
 *  - PostToolUse: tool_response, duration_ms
 *  - 서브에이전트 내부 hook: agent_id, agent_type
 */
export interface ClaudeHookPayload {
  hook_event_name: string;   // UserPromptSubmit | PreToolUse | PostToolUse | ...
  session_id: string;
  transcript_path?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
  tool_use_id?: string;
  permission_mode?: string;
  agent_id?: string;
  agent_type?: string;
  // UserPromptSubmit 전용
  prompt?: string;
  // PostToolUse: Claude Code가 실측 측정한 도구 실행 시간 (ms)
  duration_ms?: number;
}

/**
 * 핸들러(Strategy)가 raw 페이로드를 정제한 표준 형식.
 *
 * 흐름: raw ClaudeHookPayload → HookEventHandler.handle() → NormalizedHookPayload → processHookEvent → DB
 * v20: hook raw 페이로드의 감사 메타(permission_mode, agent_id 등)를 함께 운반.
 */
export interface NormalizedHookPayload {
  id: string;
  session_id: string;
  project_name: string;
  timestamp: number;
  event_type: string;
  request_type: 'prompt' | 'tool_call' | 'system';
  tool_name?: string;
  tool_detail?: string;
  model?: string;
  tokens_input: number;
  tokens_output: number;
  tokens_total: number;
  duration_ms?: number;
  payload?: string;
  source: string;
  cache_creation_tokens?: number;
  cache_read_tokens?: number;
  preview?: string;
  tokens_confidence?: string;
  tokens_source?: string;
  // v20: hook raw 페이로드에서 추출한 감사 메타
  permission_mode?: string | null;
  agent_id?: string | null;
  agent_type?: string | null;
  tool_interrupted?: number | null;
  tool_user_modified?: number | null;
  // v24: UserPromptSubmit prompt에서 추출한 슬래시 커맨드 이름.
  //  - 사용자가 `/foo` 입력 시 prompt에 <command-name>foo</command-name>로 들어옴
  //  - Behavior Definitions(type='command') 카탈로그와 매칭되는 키
  slash_command?: string | null;
  /** Migration 078: 프롬프트 행 턴 출처 — prompt-origin.ts classifyPromptOrigin. 다른 행은 없음. */
  prompt_origin?: 'human' | 'auto' | 'unknown' | null;
  /** Migration 097: 사람이 치지 않은 새 지시의 종류 — prompt-origin.ts classifyPrompt. */
  prompt_instruction?: 'peer' | 'scheduled' | null;
  /**
   * 이 도구 호출이 속한 API 응답 id(transcript message.id). 프록시 매칭(proxy_tool_uses)이 없을 때
   * api_request_id 로 쓴다 — 프록시 없는 세션도 같은 응답의 병렬 도구 행을 한 번만 세게(ux-clarity A6·D-3).
   */
  transcript_message_id?: string | null;
}

/** /collect 엔드포인트 응답 본문 */
export interface HookProcessResult {
  success: boolean;
  request_id: string;
  session_id: string;
  saved: boolean;
  error?: string;
}

/**
 * @deprecated v21에서 추가된 명명 정합화. 신규 코드는 NormalizedHookPayload 사용.
 *             외부 import 호환성 유지를 위해 type alias로 export 유지.
 */
export type CollectPayload = NormalizedHookPayload;

/** @deprecated HookProcessResult 사용 권장. */
export type CollectResult = HookProcessResult;

/**
 * transcript 파싱에서 한 토큰(input/output/cache_*)에 대한 결과.
 *
 * - 성공: { value: number, confidence: 'high', source: 'transcript' }
 * - 실패: { value: null, confidence: 'error', source: 'unavailable', error: 'NOT_FOUND'|'PARSE_ERROR'|'NO_USAGE' }
 */
export interface TokenResult {
  value: number | null;
  confidence: 'high' | 'error';
  source: 'transcript' | 'unavailable';
  error?: string;
}

/** transcript에서 한 번에 추출되는 usage 묶음 + 추출된 model 이름 */
export interface TranscriptUsage {
  inputTokens: TokenResult;
  outputTokens: TokenResult;
  cacheCreationTokens: TokenResult;
  cacheReadTokens: TokenResult;
  model: string;
  /**
   * usage 를 읽은 assistant 줄의 응답 id(message.id = Anthropic msg_xxx, 프록시 api_request_id 와 같은 값).
   * parseTranscript 에 toolUseId 를 넘겼고 그 tool_use 가 같은 응답에 있을 때만 채운다(아니면 undefined).
   */
  messageId?: string;
}

/**
 * 서브에이전트 transcript에서 발견된 도구 호출 1건.
 *
 * 메인 세션 hook은 PostToolUse 1건만 받지만, Agent tool 내부에서는 N개의 tool_use가 일어남.
 * Migration 017: parent_tool_use_id로 부모 Agent에 매핑하여 같은 turn에 묶는다.
 *
 * `parentToolUseId` 필드 (anomaly-bloated-sys T-07):
 *  - 기본값: 부모 Agent의 tool_use_id (호출자가 context로 주입)
 *  - 자식 tool_use 가 Skill/Task 계열이면 **자기 자신의 tool_use_id**를 후속 형제의 parent로
 *    승격하여 깊이 ≥ 2 트리를 구성한다. WITH RECURSIVE 깊이 3 검출(T-04)이 정확히 동작하도록.
 *  - 평범한 tool은 직전 Skill/Task 부모를 그대로 따른다.
 *
 * @see extractSubagentToolCalls (transcript.ts)
 * @see persistSubagentChildren  (persist.ts)
 */
export interface SubagentChildToolCall {
  toolUseId: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  timestampMs: number;
  model: string;
  tokensInput: number;
  tokensOutput: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  /**
   * 직속 부모 tool_use_id 추정 — Skill/Task 가 등장하면 그 이후 형제 tool_use가
   * 본 Skill을 부모로 갖는다(rolling parent). null이면 호출자가 Agent tool_use_id로 폴백.
   * @since anomaly-bloated-sys (T-07)
   */
  parentToolUseId: string | null;
}
