/**
 * 정의 파일이 없는 호출 중 빌트인·플러그인이 정의한 것을 가르는 규칙 — 단일 출처.
 *
 * 카탈로그(web meta-docs-sort isExternalDefinition)와 문서 건강 개요(server docs-health/overview 의 헛도는 호출)가
 * 같이 쓴다. 두 곳이 따로 목록을 들고 있으면 화면 숫자가 어긋난다(카탈로그 '미등록 호출 2' ↔ 문서 건강 '헛도는 호출 59').
 *
 * 규칙: 이름에 ':' 가 있으면 플러그인(`플러그인:이름`), 아니면 아래 빌트인 목록에 있으면 빌트인.
 */

/** Claude Code 가 직접 정의한 빌트인 에이전트 이름 — 사용자 파일에 정의가 없어 카탈로그에 등록되지 않는다. */
export const BUILTIN_AGENTS: ReadonlySet<string> = new Set([
  'general-purpose', 'Explore', 'Plan', 'statusline-setup', 'claude-code-guide', 'output-style-setup', 'fork',
]);

/** Claude Code 가 직접 정의한 빌트인 스킬 이름. */
export const BUILTIN_SKILLS: ReadonlySet<string> = new Set([
  'claude-in-chrome', 'update-config', 'keybindings-help', 'simplify', 'fewer-permission-prompts', 'loop',
  'schedule', 'claude-api', 'init', 'security-review', 'code-review', 'run', 'plugin-authoring',
  'workflow-authoring', 'dataviz', 'artifact-design', 'artifact-diagramming', 'artifact-capabilities',
]);

/** 이 이름의 호출이 빌트인·플러그인 정의인가(정의 파일이 없어도 정상 사용). */
export function isExternalDocName(type: string | null | undefined, name: string | null | undefined): boolean {
  const n = String(name ?? '');
  if (n === '') return false;
  if (n.includes(':')) return true;
  if (type === 'agent') return BUILTIN_AGENTS.has(n);
  if (type === 'skill') return BUILTIN_SKILLS.has(n);
  return false;
}
