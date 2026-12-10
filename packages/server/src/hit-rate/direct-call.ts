/**
 * hit-rate/direct-call.ts — 프롬프트가 문서를 `/이름` 으로 직접 불렀나 (HR2, ADR-009 2 "직접 호출은 따로 센다")
 *
 * 저장된 `requests.slash_command`(DF4 가 채운다)가 있으면 그것을 쓰고, 없으면 프롬프트 앞부분 `/이름` 을 본다.
 * 카탈로그에 있는지는 보지 않는다 — 판정은 규칙 문서 이름과 같을 때만 쓰므로 충분하다.
 *
 * @module server/hit-rate/direct-call
 */

/** 프롬프트가 `/이름` 으로 시작할 때 그 이름(`/Users/…` 같은 경로는 아니다). */
export function directDocOf(prompt: string | null | undefined): string | null {
  if (!prompt) return null;
  const m = /^\/([A-Za-z0-9][A-Za-z0-9:_-]*)(?=\s|$)/.exec(prompt.trimStart());
  return m ? m[1] : null;
}

/** 저장된 slash_command(선행 `/` 없음) → 없으면 원문 앞부분. */
export function directDocOfPrompt(slashCommand: string | null | undefined, prompt: string | null | undefined): string | null {
  const stored = slashCommand?.replace(/^\//, '').trim();
  return stored ? stored : directDocOf(prompt);
}
