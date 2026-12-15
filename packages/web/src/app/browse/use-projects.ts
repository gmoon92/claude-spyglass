/**
 * app/browse/use-projects.ts — 세션 화면 왼쪽 프로젝트 목록 받기(GET /api/projects).
 *
 * 책임:
 *  - 마운트·기간 변경·SSE 재연결 때 프로젝트 목록을 받는다. 홈 숫자 묶음(/api/dashboard)을 부르지 않으려고 따로 둔다
 *    (5.2 4a-1 — 예전엔 dashboard 응답의 projects 를 썼다. 서버 행 모양은 같다, 870d63c6).
 *  - 첫 응답 전에는 loading — 목록이 "데이터 없음" 대신 스켈레톤(CON-019). 실패면 빈 배열(fetcher 안전 폴백)로 풀린다.
 *
 * 의존성: api/fetchers(fetchProjects), app/compute-range(rangeToParams).
 * 호출 흐름: SessionsLayout → useProjects(activeRange, resyncs) → BrowseSidebar projects·projectsLoading.
 */
import { useEffect, useState } from 'react';
import { fetchProjects } from '../../api/fetchers';
import type { ProjectLike } from '../../features/browse/Sidebar';
import type { ActiveRange } from '../../stores/app-store';
import { rangeToParams } from '../compute-range';

export interface ProjectsState {
  projects: ProjectLike[];
  projectsLoading: boolean;
}

export function useProjects(activeRange: ActiveRange, resyncs: number): ProjectsState {
  const [state, setState] = useState<ProjectsState>({ projects: [], projectsLoading: true });
  useEffect(() => {
    const ctrl = new AbortController();
    void fetchProjects(rangeToParams(activeRange), ctrl.signal).then((rows) => {
      if (!ctrl.signal.aborted) setState({ projects: rows as ProjectLike[], projectsLoading: false });
    });
    return () => ctrl.abort();
  }, [activeRange, resyncs]);
  return state;
}
