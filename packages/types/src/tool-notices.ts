/**
 * types/tool-notices.ts — 사람 글에 붙어 들어온 도구 알림 문장 걷기 (순수, 5.1 기획 1절 1번 조건 1)
 *
 * 왜: Orca 오케스트레이션 메일 알림("You have N orchestration message(s). Run `orca orchestration check …`.")은 사람이
 *   치던 글 앞뒤에 붙어 한 프롬프트로 들어오기도 한다(운영 사본 30일 9건). 사람이 친 말이 아니므로 판정·점수·발췌 어디서도
 *   보이면 안 된다. 규칙을 한 곳에 두려고 storage(판정 발췌)와 server(출처 분류·매칭)가 같이 쓰는 이 패키지에 둔다.
 *
 * 쓰는 곳: server hook/prompt-origin.ts(출처 분류 — 걷고 남은 글로 판정), server hit-rate/miss-service.ts(매칭 점수·후보 발췌),
 *   storage queries/hit-rate/miss-judgments.ts(판정 행 근거 발췌).
 */

/** Orca 오케스트레이션 메일 알림 한 문장 — 시작 꼴이 아니라 문장 단위로 찾는다(사람 글 뒤에 붙는다). */
export const ORCA_NUDGE_RE = /You have \d+ orchestration messages?\.\s*Run `orca orchestration check[^`]*`\.?/g;

/** 도구 알림 문장을 걷어 낸 글. 공백은 하나로 줄이고 앞뒤를 자른다. 알림뿐이면 빈 문자열. */
export function stripToolNotices(text: string): string {
  return text.replace(ORCA_NUDGE_RE, ' ').replace(/\s{2,}/g, ' ').trim();
}
