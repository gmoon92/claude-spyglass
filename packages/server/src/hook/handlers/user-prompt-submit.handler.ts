/**
 * hook 모듈 — UserPromptSubmit 이벤트 핸들러 (Strategy 구현체)
 *
 * 책임:
 *  - transcript 파싱 → tokens·model 추출
 *  - 'prompt' event_type으로 INSERT (새 turn_id 자동 채번 — persist에서 처리)
 *
 * 새 세션 첫 prompt 한계:
 *  - transcript에 user 라인만 있으면 model='', tokens=0 (NO_ASSISTANT_LINE)
 *  - proxy 응답 도착 시 backfill로 model 채워짐 (proxy/backfill.ts)
 *
 * 호출자: dispatcher.ts (REGISTRY)
 * 의존성: types, transcript-context, audit-meta, processor, prompt-origin, scheduled-prompt
 */

import { diagLog } from '../../diag-log';
import type { ClaudeHookPayload, HookProcessResult, NormalizedHookPayload } from '../types';
import type { HookEventHandler, HookContext } from '../event-handler';
import { resolveTranscriptContext } from '../transcript-context';
import { extractHookAuditMeta } from '../audit-meta';
import { processHookEvent } from '../processor';
import { finishPendingSync } from '@spyglass/meta-docs';
import { extractSlashCommand, resolveSlashCommand } from '../slash-command';
import { slashCommandFromExpansion } from '../prompt-expansion';
import { classifyPrompt, type PromptClass } from '../prompt-origin';
import { isScheduledPrompt } from '../scheduled-prompt';
import { makeRequestId, deriveTokensConfidence } from './_shared';

export class UserPromptSubmitHandler implements HookEventHandler {
  readonly eventType = 'UserPromptSubmit';

  handle(raw: ClaudeHookPayload, ctx: HookContext): HookProcessResult {
    const { db, now, projectName } = ctx;

    const { transcriptData, modelOverride } = resolveTranscriptContext(raw);

    const tokensInput = transcriptData?.inputTokens.value ?? 0;
    const tokensOutput = transcriptData?.outputTokens.value ?? 0;

    const { tokensConfidence, tokensSource } = deriveTokensConfidence(
      transcriptData?.inputTokens.confidence ?? 'high',
      transcriptData?.outputTokens.confidence ?? 'high',
    );

    const finalPromptModel = modelOverride || transcriptData?.model || undefined;
    diagLog('model-trace',
      `UserPromptSubmit: transcriptModel='${transcriptData?.model ?? ''}' `
        + `override='${modelOverride ?? ''}' → finalModel='${finalPromptModel ?? '(undefined)'}'`,
    );

    // DF4(ADR-008 결정 4): 첫 줄 `/이름` 이 카탈로그(스킬·명령)에 있으면 직접 호출 — slash_command 에 저장.
    //  규칙은 slash-command.ts 하나. 내장 명령(/login)·경로(/Users/…)는 저장하지 않는다.
    //  5.2: UserPromptExpansion 이 먼저 와 있으면 그 이름이 먼저다(prompt-expansion.ts — 있으면 쓰고 없으면 정규식).
    const promptText = typeof (raw as { prompt?: unknown }).prompt === 'string'
      ? (raw as { prompt: string }).prompt
      : undefined;
    // 세션 시작 직후면 카탈로그 동기화가 아직 뒤에서 도는 중일 수 있다 — 여기서 못 찾은 이름은 다시 채워지지 않는다.
    if (raw.cwd && extractSlashCommand(promptText)) finishPendingSync(db, raw.cwd);
    const slashCommand = slashCommandFromExpansion(db, raw.session_id, promptText, now) ?? resolveSlashCommand(db, promptText);

    // Migration 078·097: 사람/자동 턴과 새 지시의 종류. 규칙은 prompt-origin.ts 하나.
    let source: PromptClass = classifyPrompt(promptText);
    if (source.origin === 'human' && promptText !== undefined
      && isScheduledPrompt(db, { text: promptText, at: now, session_id: raw.session_id, project: projectName })) {
      source = { origin: 'auto', instruction: 'scheduled' };
    }

    const payload: NormalizedHookPayload = {
      id: makeRequestId('prompt', ctx),
      session_id: raw.session_id,
      project_name: projectName,
      timestamp: now,
      event_type: 'prompt',
      request_type: 'prompt',
      tool_name: undefined,
      tool_detail: undefined,
      model: finalPromptModel,
      tokens_input: tokensInput,
      tokens_output: tokensOutput,
      tokens_total: tokensInput + tokensOutput,
      payload: JSON.stringify(raw),
      source: 'claude-code-hook',
      cache_creation_tokens: transcriptData?.cacheCreationTokens.value ?? 0,
      cache_read_tokens: transcriptData?.cacheReadTokens.value ?? 0,
      tokens_confidence: tokensConfidence,
      tokens_source: tokensSource,
      slash_command: slashCommand,
      prompt_origin: source.origin,
      prompt_instruction: source.instruction,
      ...extractHookAuditMeta(raw),
    };

    return processHookEvent(db, payload);
  }
}
