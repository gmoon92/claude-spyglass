/**
 * project-scope — 대시보드 집계를 한 프로젝트로 좁히는 범위 (프로젝트 선택 전체 적용).
 *
 * 책임:
 *  - 프로젝트 이름(별칭 포함)을 그 프로젝트의 세션 id 집합으로 푼다(resolveProjectScope).
 *  - 원본 표 SQL 에 붙일 조건(scopeSql)과, 보관(archive) 원행·프록시 행을 JS 로 거를 판정(inScope)을 준다.
 *
 * 왜 세션 id 집합인가: requests·proxy_requests 에는 project 열이 없고 sessions 에만 있다(requests.session_id →
 *  sessions.id). 보관 원행은 SQL 밖(파일)에서 읽으므로 JOIN 으로는 못 거른다 — 같은 집합 하나로 SQL·JS 를 맞춘다.
 *  시간 단위 요약 표(stats_hourly)에는 프로젝트 축이 없어, 범위가 있으면 각 집계는 원본 표에서 다시 센다.
 *
 * 범위가 null 이면(프로젝트 미선택) 호출처는 기존 경로를 그대로 탄다 — 전체 집계 무변경.
 *
 * 의존성: project-alias.projectNameIn(별칭 풀어쓰기).
 * 호출 흐름: server routes(dashboard·requests·stats·metrics) → resolveProjectScope → request/* 집계 함수의 scope 인자.
 */

import type { Database } from 'bun:sqlite';
import { projectNameIn } from './project-alias';

/** 한 프로젝트의 세션 범위. */
export interface ProjectScope {
  /** 요청한 프로젝트 이름(별칭 풀기 전). getToolFailures·세션 집계처럼 이름을 받는 함수에 그대로 넘긴다. */
  readonly project: string;
  readonly sessionIds: ReadonlySet<string>;
  /** json_each 에 넘길 세션 id 배열(JSON) — SQL 변수 개수 상한을 피한다. */
  readonly idsJson: string;
}

/** 프로젝트 이름 → 범위. 비었으면 null(전체). 세션이 없는 프로젝트는 빈 집합(모든 집계 0). */
export function resolveProjectScope(db: Database, project?: string | null): ProjectScope | null {
  const name = project?.trim();
  if (!name) return null;
  const m = projectNameIn(db, 'project_name', name);
  const rows = db.query(`SELECT id FROM sessions WHERE ${m.sql}`).all(...m.params) as Array<{ id: string }>;
  const ids = rows.map((r) => r.id);
  return { project: name, sessionIds: new Set(ids), idsJson: JSON.stringify(ids) };
}

/** SQL 조건 — `<column> IN (범위 세션)`. */
export function scopeSql(scope: ProjectScope, column = 'session_id'): { sql: string; params: string[] } {
  return { sql: `${column} IN (SELECT value FROM json_each(?))`, params: [scope.idsJson] };
}

/** 범위가 없으면 늘 true. 있으면 세션 id 가 범위 안일 때만(세션 없는 행은 제외). */
export function inScope(scope: ProjectScope | null | undefined, sessionId: string | null | undefined): boolean {
  if (!scope) return true;
  return !!sessionId && scope.sessionIds.has(sessionId);
}
