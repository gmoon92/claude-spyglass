/**
 * features/browse/project-sessions.ts — 선택 프로젝트의 세션을 따로 읽어 전체 목록에 더하기 (ops #26)
 *
 * 책임:
 *  - 전체 세션 목록은 최근 500건 상한이라, 오래 안 쓴 프로젝트를 고르면 세션이 없거나 일부만 보였다.
 *    선택 프로젝트의 세션을 /api/projects/:name/sessions(날짜 필터 기간 포함)로 따로 읽어 더한다.
 *  - 같은 id 는 전체 목록 쪽(sse-store — SSE 로 토큰·종료가 갱신됨)을 쓴다.
 *
 * 의존성: react(useState/useEffect), api/fetchers fetchSessionsByProject.
 *
 * 호출 흐름: BrowseLayout → useProjectSessions(selectedProject, range, resyncs)
 *   → mergeSessionLists(sse-store.sessions, 프로젝트분) → BrowseSidebar sessions.
 */
import { useScreenEffect } from '../../lib/screen-visible';
import { fetchSessionsByProject, type RangeParams } from '../../api/fetchers';
import { latestRead } from '../../lib/latest-read';
import { readView, useKept, viewKey } from '../../stores/view-store';
import type { Session } from '@spyglass/types';

/** 프로젝트별 조회 상한 — 서버 기본(100)보다 넉넉히. 한 프로젝트 목록이라 화면 부담이 작다. */
export const PROJECT_SESSIONS_LIMIT = 500;

/**
 * 전체 목록에 고른 프로젝트의 세션을 더한다. 더하거나 고칠 것이 없으면 같은 배열(참조 유지).
 * 서버는 이름을 바꾼 프로젝트의 옛 이름 세션까지 준다 — 고른 이름으로 맞춰야 프로젝트로 거를 때 빠지지 않는다.
 */
export function mergeSessionLists<T extends { id: string; project_name: string }>(all: readonly T[], extra: readonly T[], project: string | null): T[] {
  if (project === null || extra.length === 0) return all as T[];
  const named = (s: T): T => (s.project_name === project ? s : { ...s, project_name: project });
  const left = new Map(extra.map((s) => [s.id, s]));
  const merged = all.map((s) => (left.delete(s.id) ? named(s) : s));
  return left.size === 0 && merged.every((s, i) => s === all[i]) ? (all as T[]) : [...merged, ...[...left.values()].map(named)];
}

/**
 * 선택 프로젝트의 세션(기간 안). 프로젝트·기간·재연결 신호가 바뀌면 다시 읽는다.
 * 실패하면 직전 값을 둔다(전체 목록은 그대로 보이므로 따로 실패 표시는 하지 않는다).
 */
const NO_SESSIONS: Session[] = [];

export interface ProjectSessions {
  rows: Session[];
  /** 고른 프로젝트의 첫 답 전 — 전체 목록에 그 프로젝트 세션이 없을 때 「데이터 없음」 을 먼저 보이지 않게. */
  loading: boolean;
}

export function useProjectSessions(project: string | null, range: RangeParams, resyncs: number): ProjectSessions {
  const { from, to } = range;
  const view = viewKey('project-sessions', project, from, to);
  const [rows, putRows] = useKept<Session[]>(view);
  useScreenEffect(() => {
    if (!project) return;
    let here = true;
    // 답이 오기 전에 떠나도 그 답은 받아 둔다(lib/latest-read).
    void latestRead('project-sessions', `${view}#${resyncs}`, (signal) =>
      fetchSessionsByProject(project, PROJECT_SESSIONS_LIMIT, signal, { from, to }),
    ).then((list) => {
      // 실패도 빈 배열로 온다 — 보던 목록이 있으면 지우지 않고, 떠난 뒤에는 빈 답을 남기지 않는다.
      if (list && (list.length > 0 || (here && !readView(view)))) putRows(list);
    });
    return () => { here = false; };
  }, [project, from, to, resyncs, view, putRows]);
  return { rows: rows ?? NO_SESSIONS, loading: project !== null && rows === undefined };
}
