/**
 * hook 모듈 — 턴 출처(사람/자동) 분류 (4.17 DF3, ADR-008 결정 1, Migration 078 requests.prompt_origin)
 *
 * 왜 있나:
 *   히트율 분모는 "사람이 친 턴" 이다. UserPromptSubmit 으로 들어오는 프롬프트에는 사람 입력과 자동 입력
 *   (백그라운드 작업 알림, 오케스트레이션 메일 알림, 로컬 명령 안내문 등)이 섞여 온다. 훅 payload 에는 출처
 *   표지가 없어(키: session_id·transcript_path·cwd·prompt_id·permission_mode·hook_event_name·prompt)
 *   프롬프트 앞부분 꼴로 가른다. 자연어 해석(LLM)은 쓰지 않는다 — 결정적이어야 같은 입력이 늘 같은 값이 된다.
 *
 * 규칙(앞 공백과 앞쪽 <system-reminder> 블록을 걷어 낸 뒤의 시작 부분):
 *   - auto   : AUTO_PREFIXES 로 시작 / 걷어 낸 뒤 빈 입력
 *              / Orca 알림 문장(@spyglass/types stripToolNotices — 어디에 붙어 있든)을 걷어 내면 빈 입력 또는 AUTO_PATTERNS 로 시작
 *              / 도구가 넣은 지시(TOOL_COMMANDS — `orca orchestration check` 명령이 든 프롬프트, 5.1 기획 1절 1번)
 *              / 다른 세션이 보낸 메시지(PEER_MESSAGE) / 예약해 둔 글의 실행(matchesScheduledText — 등록 기록이 필요해 scheduled-prompt.ts 가 부른다)
 *   - unknown: 문자열이 아님 / UNKNOWN_PREFIXES(누가 보냈는지 앞부분으로 가릴 수 없는 꼴)
 *   - human  : 그 밖 전부(붙여 넣기 `<pasted_content`, 슬래시 명령 `/x`·`<command-name>` 포함).
 *              사람이 친 글 앞뒤에 Orca 알림이 붙어 들어온 프롬프트는 알림을 걷어 낸 사람 글로 본다 — 사람 지시가 담겨 있다.
 *              명령 없는 자유 문장("오르카 메일 확인해 줘")도 사람이다.
 *   새 지시(PromptInstruction, 097 requests.prompt_instruction): 위 auto 가운데 마지막 줄 둘은 사람이 치지 않았지만 하던 일의
 *   이어짐이 아니라 새 지시다. 화면에서는 자동으로 보이고, 히트율 판정에서는 사람 턴처럼 새 묶음을 시작한다.
 *   모르면 unknown — 사람으로 세지 않는다(CON-027). 새 자동 꼴이 생기면 사람으로 잘못 갈 수 있어 규칙 표를
 *   테스트(__tests__/prompt-origin.test.ts)로 고정한다.
 *
 * 호출 흐름: handlers/user-prompt-submit.handler.ts(새 행) · prompt-origin-backfill.ts(4.17 이전 행)
 *   · domain/session-title.ts(세션 제목 — 분류 전 행 판정)
 *   · scheduled-prompt.ts(등록 기록·프록시 표시 조회)
 * 의존성: @spyglass/types stripToolNotices(알림 걷기 규칙 단일 출처) — 그 밖에는 순수 함수
 */

import { SCHEDULE_LOOKBACK_MS, type ScheduledText } from '@spyglass/storage';
import { stripToolNotices } from '@spyglass/types';

export type PromptOrigin = 'human' | 'auto' | 'unknown';
/** 사람이 치지 않은 새 지시 — peer: 다른 세션의 메시지, scheduled: 예약해 둔 글의 실행. 있으면 출처는 늘 auto 다. */
export type PromptInstruction = 'peer' | 'scheduled';
export interface PromptClass { origin: PromptOrigin; instruction: PromptInstruction | null }

/** 자동 입력의 시작 꼴 — 실제로 들어온 앞부분(샌드박스 사본 1,027행) + Claude Code 가 사용자 대신 넣는 안내문. */
const AUTO_PREFIXES: readonly string[] = [
  '<task-notification',            // 백그라운드 작업 끝 알림(218건)
  '[SYSTEM NOTIFICATION',          // 자동 알림 꼴
  '<local-command-caveat>',        // 로컬 명령(! …) 뒤 안내문
  '<local-command-stdout>',        // 로컬 명령 출력
  'This session is being continued from a previous conversation', // 컨텍스트 압축 뒤 이어쓰기 요약
];

/** 자동 입력의 시작 정규식. */
const AUTO_PATTERNS: readonly RegExp[] = [
  /^You have \d+ orchestration messages?\b/, // Orca 오케스트레이션 메일 알림(286건, 앞 공백 있는 것 포함)
];

/**
 * 도구가 넣은 지시 — 이 명령이 든 프롬프트는 메인 세션·Orca 가 워커에 넣은 것이다("메일함에 새 메일(…)이 있다. orca
 * orchestration check 로 읽고…", "메인이다. …", Orca 작업 지시 머리말). 운영 사본 30일 사람 턴 632개 중 27개.
 * 사람이 이 명령을 직접 치는 일은 없다고 본다(기획 결정, 2026-12-11). 목록은 코드에만 두고 설정 스위치는 없다.
 */
const TOOL_COMMANDS: readonly RegExp[] = [
  /\borca\s+orchestration\s+check\b/,
];

/**
 * 앞부분만으로는 사람·자동을 가릴 수 없는 꼴 — 판정 보류.
 * 한도 리셋 문구는 Claude Code 가 넣는지 사람이 이어 하기로 보낸 것인지 페이로드로 알 수 없다(12건).
 */
const UNKNOWN_PREFIXES: readonly string[] = [
  'Your claude.ai usage limit has reset',
];

/**
 * 다른 세션·에이전트가 보낸 메시지를 Claude Code 가 감싸는 태그. 사람이 붙여 넣은 HTML·XML 과 섞이지 않게 정해진 이름과 보낸 이
 * 속성을 함께 본다. 닫는 태그 뒤에 글이 더 있으면 사람이 덧붙인 글로 보아 사람 턴으로 둔다(미리보기는 잘려 닫는 태그가 없을 수 있다).
 */
const PEER_MESSAGE = /^<(cross-session-message|agent-message)\s+from="[^"]*"[^>]*>/;

function isPeerMessage(text: string): boolean {
  const tag = PEER_MESSAGE.exec(text)?.[1];
  if (!tag) return false;
  const close = `</${tag}>`;
  const end = text.lastIndexOf(close);
  return end < 0 || text.slice(end + close.length).trim() === '';
}

/** 이보다 짧은 글(「계속」 따위)은 사람도 똑같이 친다. 공백을 뺀 글자 수. */
const SCHEDULED_MIN_CHARS = 60;
/** 저장된 미리보기(preview.ts)와 같은 길이만 견준다 — 새 행과 지난 행의 판정이 같아진다. */
const SCHEDULED_COMPARE_CHARS = 2000;

const scheduleKey = (text: string): string => text.slice(0, SCHEDULED_COMPARE_CHARS).replace(/\s+/g, '');

/**
 * 같은 세션이나 같은 프로젝트에서 등록한 예약 글과 같은가. 글만 같아서는 모자라고, 글이 길다 · 먼저 등록됐다 · 프록시의 예약 표시가
 * 있다 가운데 둘이 맞아야 한다. 실행된 턴이 같은 글을 다시 등록하므로, 첫 등록이 기록에 없으면 등록이 실행보다 늦게 보인다.
 */
export function matchesScheduledText(
  p: { text: string; at: number; session_id: string; project: string | null; cronMarked: () => boolean },
  registered: readonly ScheduledText[],
): boolean {
  const key = scheduleKey(p.text);
  const same = registered.filter((s) =>
    Math.abs(p.at - s.at) <= SCHEDULE_LOOKBACK_MS
    && (s.session_id === p.session_id || (s.project !== null && s.project === p.project))
    && scheduleKey(s.text) === key);
  if (same.length === 0) return false;
  const long = key.length >= SCHEDULED_MIN_CHARS;
  const before = same.some((s) => s.at < p.at);
  if (long && before) return true;
  return (long || before) && p.cronMarked();
}

/** 앞쪽에 붙은 <system-reminder>…</system-reminder> 블록(여러 개 가능)을 걷어 낸다. */
const LEADING_REMINDERS = /^(?:\s*<system-reminder>[\s\S]*?<\/system-reminder>)+/;

/** 판정에 쓰는 앞부분 — 앞쪽 <system-reminder> 블록과 앞 공백을 걷어 낸 글. 세션 제목(domain/session-title.ts)도 같은 기준을 쓴다. */
export function promptHead(prompt: string): string {
  return prompt.replace(LEADING_REMINDERS, '').trimStart();
}

/** 글만 보고 가르는 분류 — 예약 실행은 등록 기록이 있어야 알 수 있어 여기서는 human 으로 나온다. */
export function classifyPrompt(prompt: unknown): PromptClass {
  const origin = originOf(prompt);
  if (origin === 'human' && isPeerMessage(stripToolNotices(promptHead(prompt as string)))) return { origin: 'auto', instruction: 'peer' };
  return { origin, instruction: null };
}

export const classifyPromptOrigin = (prompt: unknown): PromptOrigin => classifyPrompt(prompt).origin;

const ORIGINS: ReadonlySet<string> = new Set<PromptOrigin>(['human', 'auto', 'unknown']);

/** 저장된 분류가 먼저고, 미분류 행(배경 채우기 전)은 원문을 같은 규칙으로 본다. */
export function promptInputOf(
  stored: { stored_origin: string | null; stored_instruction: string | null },
  text: string | null,
): PromptClass {
  if (stored.stored_origin === null || !ORIGINS.has(stored.stored_origin)) return classifyPrompt(text);
  return { origin: stored.stored_origin as PromptOrigin, instruction: stored.stored_instruction as PromptInstruction | null };
}

function originOf(prompt: unknown): PromptOrigin {
  if (typeof prompt !== 'string') return 'unknown';
  const head = promptHead(prompt);
  if (head === '') return 'auto';
  if (UNKNOWN_PREFIXES.some((p) => head.startsWith(p))) return 'unknown';
  if (AUTO_PREFIXES.some((p) => head.startsWith(p))) return 'auto';
  // 사람 글 앞뒤에 붙은 Orca 알림은 걷어 낸다(규칙은 @spyglass/types tool-notices 한 곳 — storage 판정 발췌도 같이 쓴다).
  const rest = stripToolNotices(head);
  if (rest === '') return 'auto';
  if (AUTO_PATTERNS.some((re) => re.test(rest))) return 'auto';
  if (TOOL_COMMANDS.some((re) => re.test(rest))) return 'auto';
  return 'human';
}
