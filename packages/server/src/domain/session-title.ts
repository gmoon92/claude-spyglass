/**
 * 세션 머리 제목 = 첫 사람 입력 (4.17 F31, dev-plan 6-4).
 *
 * 왜 있나: 세션 머리가 ID 앞 8자라 어떤 세션인지 알 수 없었다. 첫 입력을 그대로 쓰면 워커 세션은
 *   "You have 1 orchestration message…" 같은 자동 입력이 제목이 된다. 그래서 DF3 턴 출처로 첫 "사람" 입력을 고른다.
 *
 * 규칙:
 *  - 후보는 storage getSessionPromptPreviews(사람·분류 전 프롬프트, 시간 순).
 *  - prompt_origin='human' 은 그대로, NULL(분류 전)은 hook/prompt-origin.ts classifyPromptOrigin 으로 갈라 human 일 때만.
 *  - 제목 글: 앞쪽 system-reminder 를 걷고(promptHead), 태그를 지우고, 공백을 한 칸으로, TITLE_MAX 자까지.
 *    글이 비면(이미지만·태그만) 또는 풀 수 없으면 다음 후보.
 *  - 고를 것이 없으면 null — 화면은 "자동 입력만 있는 세션" + ID 를 보인다.
 * 가리기(프롬프트 숨김)는 웹이 한다(web/src/lib/privacy-mask.ts). 서버는 원문 일부를 준다.
 *
 * 호출 흐름: routes/sessions.ts GET /api/sessions/:id → first_human_prompt
 * 의존성: hook/prompt-origin.ts (순수 함수)
 */

import { isNod, type SessionPromptPreview } from '@spyglass/storage';
import { hideSecrets } from '@spyglass/types';
import { classifyPromptOrigin, promptHead } from '../hook/prompt-origin';

/** 제목 글 최대 길이. 화면은 한 줄로 더 줄여 보이고, 응답이 미리보기(2000자)만큼 커지지 않게 자른다. */
export const TITLE_MAX = 200;

export interface FirstHumanPrompt {
  request_id: string;
  timestamp: number;
  text: string;
}

export function pickFirstHumanPrompt(candidates: readonly SessionPromptPreview[]): FirstHumanPrompt | null {
  for (const c of candidates) {
    if (c.text == null) continue;
    if (c.prompt_origin !== 'human' && classifyPromptOrigin(c.text) !== 'human') continue;
    const text = titleText(c.text);
    if (text) return { request_id: c.request_id, timestamp: c.timestamp, text };
  }
  return null;
}

/** 이름이 같은 대화를 가를 말 — 맞장구가 아닌 마지막 말. 맞장구뿐이면 그것을 준다. candidates 는 늦은 것부터다. */
export const pickTellingAsk = (candidates: readonly SessionPromptPreview[]): FirstHumanPrompt | null =>
  pickFirstHumanPrompt(candidates.filter((c) => c.text !== null && !isNod(titleText(c.text)))) ?? pickFirstHumanPrompt(candidates);

/** 입력을 한 줄 제목으로. 태그만 있으면 빈 글이다. */
export function titleText(raw: string): string {
  return promptHead(hideSecrets(raw))
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, TITLE_MAX);
}
