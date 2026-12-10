/**
 * features/session-detail/session-title.ts — 세션 제목 = 첫 사람 입력 (4.17 F31, dev-plan 6-4)
 *
 * 서버가 상세(GET /api/sessions/:id)와 목록(GET /api/sessions 등)에 같은 first_human_prompt 를 싣는다
 * (server domain/session-title.ts pickFirstHumanPrompt). 화면은 이 함수 하나로 상태를 읽는다.
 *  - text   : 첫 사람 입력(서버가 태그·공백을 정리하고 200자로 자름)
 *  - none   : 사람 입력이 없다 → "자동 입력만 있는 세션" + ID
 *  - unknown: 필드가 없다(옛 서버·아직 모름) → 지금 표시(ID·옛 첫 입력)를 유지
 *
 * 호출 흐름: detail-view.ts parseAnomaliesResponse(상세 머리) · components/render/SessionRow.tsx(목록)
 */
export type SessionTitle = { state: 'text'; text: string } | { state: 'none' } | { state: 'unknown' };

export function sessionTitleOf(row: unknown): SessionTitle {
  if (!row || typeof row !== 'object' || !('first_human_prompt' in row)) return { state: 'unknown' };
  const v = (row as { first_human_prompt: unknown }).first_human_prompt;
  if (v === null) return { state: 'none' };
  const text = (v as { text?: unknown } | undefined)?.text;
  return typeof text === 'string' && text ? { state: 'text', text } : { state: 'unknown' };
}

/** 가리기 별칭 번호(4.17 E5, 서버 Migration 081) — 세션 alias_no·프로젝트 project_alias_no. 없으면 null(번호 없이 가림). */
export interface SessionAlias { session: number | null; project: number | null }

export function sessionAliasOf(row: unknown): SessionAlias {
  const r = (row && typeof row === 'object' ? row : {}) as { alias_no?: unknown; project_alias_no?: unknown };
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return { session: n(r.alias_no), project: n(r.project_alias_no) };
}
