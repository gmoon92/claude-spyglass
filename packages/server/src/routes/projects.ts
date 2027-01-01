/**
 * GET /api/projects — 세션 화면 프로젝트 목록 (5.2 홈·세션 분리)
 *
 * 요청: ?from=&to=(ms, 선택) — 그 기간에 활동한 세션 기준. 없으면 전체. ?limit= — 줄 수(없으면 5, 많아야 200).
 * 응답: { success, data: [{ project_name, session_count, active_count, total_tokens, …, project_alias_no }] }
 *   행은 /api/dashboard 의 projects 와 같다(getProjectStats 상위 5 + 가리기 별칭 번호).
 *   세션 화면은 홈 숫자 묶음(/api/dashboard — 요청·도구·유형 집계까지 계산)을 부르지 않고 이것만 읽는다.
 *
 * 의존성: @spyglass/storage getProjectStats·projectAliasNumbers
 * 호출 흐름: api.ts → routes/read-routes.ts → projectsRouter
 */

import { getProjectStats, projectAliasNumbers } from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';

/** /api/dashboard projects 와 같은 개수(왼쪽 프로젝트 목록). */
const PROJECT_LIMIT = 5;
/** 창 머리의 프로젝트 고르기가 받는 가장 많은 줄. */
const PROJECT_MAX = 200;

function msParam(url: URL, key: string): number | undefined {
  const raw = url.searchParams.get(key);
  if (!raw) return undefined;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : undefined;
}

export const projectsRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/projects' || method !== 'GET') return null;
  const rows = getProjectStats(db, Math.min(Math.max(msParam(url, 'limit') ?? PROJECT_LIMIT, 1), PROJECT_MAX), Date.now(), msParam(url, 'from'), msParam(url, 'to'));
  const nums = projectAliasNumbers(db);
  return jsonResponse({ success: true, data: rows.map((r) => ({ ...r, project_alias_no: nums.get(r.project_name) ?? null })) });
};
