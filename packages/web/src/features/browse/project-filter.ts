/**
 * project-filter — 대시보드 프로젝트 필터 판단 (프로젝트 선택 전체 적용).
 *
 * 책임:
 *  - 스토어 선택값(app-store.selectedProject)을 대시보드 필터로 바꾼다(projectFilterOf). 필터 상태의 출처는
 *    스토어 하나다 — 화면 배치 재설계로 홈·세션 화면이 나뉘어도 같은 값을 읽는다.
 *  - 실시간(SSE) 요청 행을 그 프로젝트로 거른다(filterRowsByProject). SSE 행에는 project_name 이 없어서
 *    세션 id 로 판단한다 — 서버가 프로젝트로 좁혀 준 시드 행의 세션(별칭 포함) + 세션 목록에서 그 프로젝트 세션.
 *
 * 의존성: Sidebar.GLOBAL_PROJECT_KEY(메타 문서 화면의 가상 'user (global)' 키 — 대시보드에선 "모든 프로젝트").
 * 호출 흐름: BrowseLayout → projectFilterOf → fetchDashboard/fetchRequestsResult/fetchCacheStats(project) ·
 *  projectSessionIds + filterRowsByProject(피드·타임라인 입력).
 */

import { GLOBAL_PROJECT_KEY } from './Sidebar';

/** 스토어 선택값 → 대시보드 필터. 미선택·메타 문서 가상 키는 null(모든 프로젝트). */
export function projectFilterOf(selectedProject: string | null | undefined): string | null {
  if (!selectedProject || selectedProject === GLOBAL_PROJECT_KEY) return null;
  return selectedProject;
}

/** 그 프로젝트의 세션 id — 시드 행(서버가 좁힘) + 세션 목록 중 그 프로젝트. 필터가 없으면 null. */
export function projectSessionIds(
  project: string | null,
  sessions: ReadonlyArray<{ id: string; project_name?: string | null }>,
  seedRows: ReadonlyArray<{ session_id?: unknown }>,
): ReadonlySet<string> | null {
  if (!project) return null;
  const ids = new Set<string>();
  for (const s of sessions) if (s.project_name === project) ids.add(s.id);
  for (const r of seedRows) if (typeof r.session_id === 'string' && r.session_id) ids.add(r.session_id);
  return ids;
}

/** 행을 그 세션들로 거른다. ids 가 null(필터 없음)이면 같은 배열 그대로. */
export function filterRowsByProject<T extends { session_id?: unknown }>(rows: T[], ids: ReadonlySet<string> | null): T[] {
  if (!ids) return rows;
  return rows.filter((r) => typeof r.session_id === 'string' && ids.has(r.session_id));
}
