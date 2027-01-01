/**
 * features/browse/project-sessions.ts — 선택 프로젝트의 세션을 따로 읽어 전체 목록에 더하기 (ops #26)
 *
 * 책임:
 *  - 전체 세션 목록은 최근 500건부터 읽어, 오래 안 쓴 프로젝트를 고르면 세션이 없거나 일부만 보였다.
 *    선택 프로젝트의 세션을 /api/projects/:name/sessions(날짜 필터 기간 포함)로 따로 읽어 더한다.
 *  - 같은 id 는 전체 목록 쪽(sse-store — SSE 로 토큰·종료가 갱신됨)을 쓴다.
 *
 * 의존성: react(useState/useEffect), api/fetchers fetchSessionsByProject.
 *
 * 호출 흐름: BrowseLayout → useProjectSessions(selectedProject, range, resyncs)
 *   → mergeSessionLists(sse-store.sessions, 프로젝트분) → BrowseSidebar sessions.
 */
import { useMemo, useState } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { fetchSessionsByProject, type RangeParams } from '../../api/fetchers';
import { latestRead } from '../../lib/latest-read';
import { readView, useKept, viewKey } from '../../stores/view-store';
import { askedOf, keepSameRows, useSessionPages, type MoreSessions } from './session-pages';
import type { Session } from '@spyglass/types';

/** 이름을 맞춘 줄 — 목록이 바뀔 때마다 새로 만들면 그 줄이 모두 다시 그려진다. */
const renamed = new WeakMap<object, object>();

/**
 * 전체 목록에 고른 프로젝트의 세션을 더한다. 더하거나 고칠 것이 없으면 같은 배열(참조 유지).
 * 서버는 이름을 바꾼 프로젝트의 옛 이름 세션까지 준다 — 고른 이름으로 맞춰야 프로젝트로 거를 때 빠지지 않는다.
 */
export function mergeSessionLists<T extends { id: string; project_name: string }>(all: readonly T[], extra: readonly T[], project: string | null): T[] {
  if (project === null || extra.length === 0) return all as T[];
  const named = (s: T): T => {
    if (s.project_name === project) return s;
    const was = renamed.get(s) as T | undefined;
    if (was?.project_name === project) return was;
    const now = { ...s, project_name: project };
    renamed.set(s, now);
    return now;
  };
  const left = new Map(extra.map((s) => [s.id, s]));
  const merged = all.map((s) => (left.delete(s.id) ? named(s) : s));
  return left.size === 0 && merged.every((s, i) => s === all[i]) ? (all as T[]) : [...merged, ...[...left.values()].map(named)];
}

/**
 * 선택 프로젝트의 세션(기간 안). 프로젝트·기간·재연결 신호가 바뀌면 다시 읽는다.
 * 실패하면 직전 값을 둔다. 직전 값도 없으면 failed — 전체 목록에서 거른 줄만으로는 이 프로젝트의 수를 말할 수 없다.
 */
const NO_SESSIONS: Session[] = [];

export interface ProjectSessions {
  rows: Session[];
  /** 고른 프로젝트의 첫 답 전 — 전체 목록에 그 프로젝트 세션이 없을 때 「데이터 없음」 을 먼저 보이지 않게. */
  loading: boolean;
  /** 고른 프로젝트의 첫 답을 받지 못했다. */
  failed: boolean;
  /** 이 프로젝트에 아직 받지 않은 세션이 있으면 더 부르는 길. */
  more: MoreSessions | null;
}

interface KeptSessions { rows: Session[]; total: number }

export const projectSessionsView = (project: string | null, { from, to }: RangeParams): string => viewKey('project-sessions', project, from, to);

export function useProjectSessions(project: string | null, range: RangeParams, resyncs: number): ProjectSessions {
  const { from, to } = range;
  const view = projectSessionsView(project, range);
  const [kept, put] = useKept<KeptSessions>(view);
  const { asked, attempt, more } = useSessionPages(view);
  const [failedView, setFailedView] = useState<string | null>(null);
  useScreenEffect(() => {
    if (!project) return;
    let here = true;
    setFailedView(null);
    // 답이 오기 전에 떠나도 그 답은 받아 둔다(lib/latest-read).
    void latestRead('project-sessions', `${view}#${resyncs}#${asked}#${attempt}`, (signal) =>
      fetchSessionsByProject(project, asked, signal, { from, to }),
    ).then((r) => {
      const ok = r !== null && !r.failed;
      if (ok && asked === askedOf(view)) put({ rows: keepSameRows((readView(view)?.value as KeptSessions | undefined)?.rows ?? [], r.rows), total: r.total ?? r.rows.length });
      if (here && !ok) setFailedView(view);
    });
    return () => { here = false; };
  }, [project, from, to, resyncs, view, put, asked, attempt]);
  const rows = kept?.rows ?? NO_SESSIONS;
  const failed = failedView === view;
  const first = project !== null && kept === undefined;
  return {
    rows,
    loading: first && !failed,
    failed: first && failed,
    more: useMemo(() => (project ? more(rows.length, kept?.total, failed) : null), [project, more, rows, kept, failed]),
  };
}
