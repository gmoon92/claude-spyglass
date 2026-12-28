/**
 * app/browse/use-projects.ts — 세션 화면 왼쪽 프로젝트 목록 받기(GET /api/projects).
 *
 * 책임:
 *  - 마운트·기간 변경·SSE 재연결 때 프로젝트 목록을 받는다. 홈 숫자 묶음(/api/dashboard)을 부르지 않으려고 따로 둔다
 *    (5.2 4a-1 — 예전엔 dashboard 응답의 projects 를 썼다. 서버 행 모양은 같다, 870d63c6).
 *  - 첫 응답 전에는 loading — 목록이 "데이터 없음" 대신 스켈레톤(CON-019). 실패면 빈 배열(fetcher 안전 폴백)로 풀린다.
 *  - 답이 오기 전에 떠나도 그 답은 받아 둔다. 세션 화면과 문서 건강이 같은 목록을 나눠 읽는다.
 *
 * 의존성: api/fetchers(fetchProjects), lib/latest-read, app/compute-range(rangeToParams).
 * 호출 흐름: SessionsLayout → useProjects(activeRange, resyncs) → BrowseSidebar projects. projectsLoading 은 메타 문서 왼쪽 목록(MetaProjectList loading)용.
 */
import { useScreenEffect } from '../../lib/screen-visible';
import { latestRead } from '../../lib/latest-read';
import { fetchProjects } from '../../api/fetchers';
import type { ProjectLike } from '../../features/browse/Sidebar';
import type { ActiveRange } from '../../stores/app-store';
import { readView, useKept, viewKey } from '../../stores/view-store';
import { rangeKey, rangeToParams } from '../compute-range';

export interface ProjectsState {
  projects: ProjectLike[];
  projectsLoading: boolean;
}

const NO_PROJECTS: ProjectLike[] = [];

export function useProjects(activeRange: ActiveRange, resyncs: number): ProjectsState {
  const view = viewKey('projects', rangeKey(activeRange));
  const [projects, putProjects] = useKept<ProjectLike[]>(view);
  useScreenEffect(() => {
    let here = true;
    void latestRead('projects', `${view}#${resyncs}`, (signal) => fetchProjects(rangeToParams(activeRange), signal)).then((read) => {
      const rows = read ?? [];
      // 실패도 빈 배열로 온다 — 보던 목록이 있으면 지우지 않고, 떠난 뒤의 것은 두지 않는다.
      if (rows.length > 0 || (here && !readView(view))) putProjects(rows as ProjectLike[]);
    });
    return () => { here = false; };
  }, [activeRange, resyncs, view, putProjects]);
  return { projects: projects ?? NO_PROJECTS, projectsLoading: projects === undefined };
}
