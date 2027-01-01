/**
 * features/browse/session-list-view.ts — 세션 화면 왼쪽 목록이 보일 행을 고른다(순수, 5.2 4c-1 · 시안 `sessionList`).
 *
 * 책임:
 *  - 프로젝트 선택·검색으로 좁히고, 정렬(최근 / 컨텍스트 높은 순)하고, 앞에서 한 쪽(PAGE_SIZE)씩 자른다.
 *  - 검색은 첫 입력·프로젝트 이름·세션 ID 를 본다. 가리기가 켜져 있으면 원문을 보지 않고 ID 만 본다
 *    (가린 글을 검색으로 알아낼 수 없게 — E5).
 *  - 컨텍스트 정렬은 서버 값(/api/sessions/context latest_pct)만 쓴다(D5 — 웹에서 다시 계산하지 않는다).
 *    값이 없는 세션은 값이 있는 세션 뒤에 최근 순으로 남는다.
 *  - 컨텍스트를 받아 올 세션 id: 진행 중 세션 먼저(정렬에 필요), 다음에 보이는 쪽. 서버 한 번 상한(maxIds)까지.
 *
 * 의존성: features/browse/Sidebar(sortSessions·SessionLike), features/session-detail/session-title.
 * 호출 흐름: BrowseSidebar → sessionListView(...) → SessionListRow
 */
import { PROJECT_SESSIONS_LIMIT } from './project-sessions';
import { sortSessions, type SessionLike } from './Sidebar';
import { sessionTitleOf } from '../session-detail/session-title';

/** 한 번에 그리는 행 수 — 시안 「1–50 / 10,000」. 더 보기는 같은 수씩 늘린다. */
export const SESSION_LIST_PAGE_SIZE = 50;

export type SessionListSort = 'recent' | 'context';

export interface SessionListQuery {
  project: string | null;
  /** 정규화된 질의(소문자·trim). 빈 문자열이면 좁히지 않는다. */
  search: string;
  sort: SessionListSort;
  /** 보일 행 수(쪽 단위로 늘어난다). */
  limit: number;
  /** 가리기 켜짐 — 검색이 원문(첫 입력·프로젝트)을 보지 않는다. */
  masked: boolean;
}

export interface SessionListView<T> {
  /** 받은 목록을 좁힌 수. 머리·바닥의 세션 수는 sessionCount 로 정한다. */
  total: number;
  /** 지금 그릴 행(앞에서 limit 개). */
  rows: T[];
}

/** 컨텍스트 정렬 키 — 서버 latest_pct(0~1). 값이 없으면 null. */
type CtxPct = (id: string) => number | null;

function matches(s: SessionLike, q: string, masked: boolean): boolean {
  if (!q) return true;
  if (s.id.toLowerCase().includes(q)) return true;
  if (masked) return false;
  const title = sessionTitleOf(s);
  if (title.state === 'text' && title.text.toLowerCase().includes(q)) return true;
  return (s.project_name ?? '').toLowerCase().includes(q);
}

/**
 * 머리·바닥에 적는 세션 수. 목록은 500건까지만 받으므로 꽉 찼으면 서버가 센 수를 쓴다.
 * 검색 결과는 받은 목록 안에서만 찾은 것이라 그 수 그대로다.
 */
export function sessionCount(listed: number, searching: boolean, counted: number | null | undefined): number {
  return !searching && listed >= PROJECT_SESSIONS_LIMIT ? Math.max(listed, counted ?? 0) : listed;
}

export function sessionListView<T extends SessionLike>(
  sessions: readonly T[],
  query: SessionListQuery,
  ctxPct: CtxPct,
): SessionListView<T> {
  const narrowed = sessions.filter(
    (s) => (!query.project || s.project_name === query.project) && matches(s, query.search, query.masked),
  );
  let sorted = sortSessions(narrowed);
  if (query.sort === 'context') {
    // 안정 정렬 — 값이 같거나 없으면 최근 순(sortSessions 결과)을 그대로 둔다.
    sorted = sorted
      .map((s, i) => ({ s, i, pct: ctxPct(s.id) }))
      .sort((a, b) => {
        if (a.pct == null && b.pct == null) return a.i - b.i;
        if (a.pct == null) return 1;
        if (b.pct == null) return -1;
        return b.pct - a.pct || a.i - b.i;
      })
      .map((x) => x.s);
  }
  return { total: sorted.length, rows: sorted.slice(0, Math.max(0, query.limit)) };
}

/**
 * 컨텍스트 값을 받아 올 세션 id — 진행 중(끝나지 않은) 세션 먼저, 다음에 보이는 행. 중복 없이 maxIds 개까지.
 * 끝난 세션은 정렬에서 칠하지 않고(D5) 숫자만 보이므로, 보일 때만 받으면 된다.
 */
export function contextFetchIds(all: readonly SessionLike[], visible: readonly SessionLike[], maxIds: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (id: string): void => {
    if (out.length < maxIds && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };
  for (const s of all) if (s.ended_at == null && s.live_state !== 'ended') push(s.id);
  for (const s of visible) push(s.id);
  return out;
}
