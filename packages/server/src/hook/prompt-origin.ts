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
 *              / Orca 알림 문장(ORCA_NUDGE — 어디에 붙어 있든)을 걷어 내면 빈 입력 또는 AUTO_PATTERNS 로 시작
 *              / 도구가 넣은 지시(TOOL_COMMANDS — `orca orchestration check` 명령이 든 프롬프트, 5.1 기획 1절 1번)
 *   - unknown: 문자열이 아님 / UNKNOWN_PREFIXES(누가 보냈는지 앞부분으로 가릴 수 없는 꼴)
 *   - human  : 그 밖 전부(붙여 넣기 `<pasted_content`, 슬래시 명령 `/x`·`<command-name>` 포함).
 *              사람이 친 글 앞뒤에 Orca 알림이 붙어 들어온 프롬프트는 알림을 걷어 낸 사람 글로 본다 — 사람 지시가 담겨 있다.
 *              명령 없는 자유 문장("오르카 메일 확인해 줘")도 사람이다.
 *   모르면 unknown — 사람으로 세지 않는다(CON-027). 새 자동 꼴이 생기면 사람으로 잘못 갈 수 있어 규칙 표를
 *   테스트(__tests__/prompt-origin.test.ts)로 고정한다.
 *
 * 호출 흐름: handlers/user-prompt-submit.handler.ts(새 행) · prompt-origin-backfill.ts(4.17 이전 행)
 *   · domain/session-title.ts(세션 제목 — 분류 전 행 판정)
 * 의존성: 없음(순수 함수)
 */

export type PromptOrigin = 'human' | 'auto' | 'unknown';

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
 * Orca 오케스트레이션 메일 알림 한 문장. 사람이 치던 글 뒤(또는 앞)에 붙어 한 프롬프트로 들어오기도 해서(운영 사본 9건)
 * 시작 꼴이 아니라 문장 단위로 걷어 낸다.
 */
const ORCA_NUDGE = /You have \d+ orchestration messages?\.\s*Run `orca orchestration check[^`]*`\.?/g;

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

/** 앞쪽에 붙은 <system-reminder>…</system-reminder> 블록(여러 개 가능)을 걷어 낸다. */
const LEADING_REMINDERS = /^(?:\s*<system-reminder>[\s\S]*?<\/system-reminder>)+/;

/** 판정에 쓰는 앞부분 — 앞쪽 <system-reminder> 블록과 앞 공백을 걷어 낸 글. 세션 제목(domain/session-title.ts)도 같은 기준을 쓴다. */
export function promptHead(prompt: string): string {
  return prompt.replace(LEADING_REMINDERS, '').trimStart();
}

/**
 * 사람 글에 붙어 들어온 Orca 알림 문장을 걷어 낸 글 — 놓침 후보 매칭(hit-rate/miss-service)이 사람이 친 부분만 보게 한다.
 * 알림 안의 "orchestration" 이 orchestration 스킬 이름과 맞아 사람 부탁처럼 잡히는 것을 막는다.
 */
export function stripToolNotices(prompt: string): string {
  return prompt.replace(ORCA_NUDGE, ' ').replace(/\s{2,}/g, ' ').trim();
}

export function classifyPromptOrigin(prompt: unknown): PromptOrigin {
  if (typeof prompt !== 'string') return 'unknown';
  const head = promptHead(prompt);
  if (head === '') return 'auto';
  if (UNKNOWN_PREFIXES.some((p) => head.startsWith(p))) return 'unknown';
  if (AUTO_PREFIXES.some((p) => head.startsWith(p))) return 'auto';
  const rest = head.replace(ORCA_NUDGE, ' ').trim();
  if (rest === '') return 'auto';
  if (AUTO_PATTERNS.some((re) => re.test(rest))) return 'auto';
  if (TOOL_COMMANDS.some((re) => re.test(rest))) return 'auto';
  return 'human';
}
