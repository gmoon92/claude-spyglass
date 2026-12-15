/**
 * 턴 입력 출처 — 흐름 탭 「자동」 꼬리표·[사람 입력만]·「n 턴 · 자동 m」(5.2 S21)의 서버 판정 한 곳.
 *
 * 규칙: requests.prompt_origin(훅이 저장, human|auto|unknown)이 있으면 그대로, 옛 행(NULL)은
 *   classifyPromptOrigin(preview) — 세션 제목(첫 사람 입력 pickFirstHumanPrompt)과 같은 분류기.
 *   프롬프트가 없는 턴은 unknown(사람이라고 꾸미지 않는다). 웹은 분류기를 복제하지 않는다(CON-005).
 */
import { classifyPromptOrigin, type PromptOrigin } from '../hook/prompt-origin';

const ORIGINS: ReadonlySet<string> = new Set<PromptOrigin>(['human', 'auto', 'unknown']);

interface PromptLike { prompt_origin?: string | null; preview?: string | null }

export function turnOrigin(prompt: PromptLike | null | undefined): PromptOrigin {
  if (!prompt) return 'unknown';
  if (prompt.prompt_origin && ORIGINS.has(prompt.prompt_origin)) return prompt.prompt_origin as PromptOrigin;
  return classifyPromptOrigin(prompt.preview ?? undefined);
}

/** 턴 id → 출처. 원 턴(storage TurnItem)에서 만든다 — 정규화된 턴에는 prompt_origin 이 없다. */
export function turnOriginMap(turns: ReadonlyArray<{ turn_id: string; prompt?: PromptLike | null }>): Map<string, PromptOrigin> {
  return new Map(turns.map((t) => [t.turn_id, turnOrigin(t.prompt)]));
}
