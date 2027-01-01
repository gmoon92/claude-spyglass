// features/browse/BrowseSidebar.tsx — 세션 화면 왼쪽 목록 (5.2 4c-1 · 컨펌 시안 `sessionList`)
//
// 위에서 아래로(시안 순서):
//   1) 머리 — 개수만(「세션 n개」, B3: 「세션 목록」 글자는 화면 이름 「세션」 과 겹치므로 화면 읽기용으로만 둔다).
//   2) 도구 줄 — 프로젝트 선택(지금까지의 프로젝트 표를 대신함, layout-plan 5-3)·정렬(최근 / 컨텍스트)·검색(S2).
//      정렬은 브라우저에 기억한다(D4 — 새 설정 키 없음). 검색은 이 목록만 좁힌다(「모든 세션」 표 검색과 따로).
//   3) 「모든 세션 · 최근 요청」 행(S8) — 누르면 /sessions(상세를 닫은 것과 같다, D1).
//   4) 열 이름 한 줄 「첫 입력 · 컨텍스트 · 사용량」(B5) — 표의 thead 라 행 칸과 폭이 늘 맞는다.
//   5) 세션 행(SessionListRow) — 앞에서 50개, 「더 보기」 로 50개씩(S28 10,000행).
//   6) 바닥 — 「1–50 / n」(넘칠 때) 또는 「n개」, 보관 기간.
//
// 수평 너비 드래그 핸들(.panel-resize-handle)은 그대로 둔다. 프로젝트 ↔ 세션 상하 분할 핸들은 프로젝트 표가 없어져 뺐다.
// 호출 흐름: SessionsLayout → <BrowseSidebar/> (.main-layout 의 왼쪽 칸 aside.left-panel)

import { useMemo, useRef, useState, useCallback, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { type ProjectLike, type SessionLike } from './Sidebar';
import { SessionListRow } from './SessionListRow';
import { SESSION_LIST_PAGE_SIZE, contextFetchIds, sessionCount, sessionListView, type SessionListSort } from './session-list-view';
import { Skeleton } from '../../components/Skeleton';
import { LoadFailed } from '../../components/LoadFailed';
import { SearchBox } from '../../components/SearchBox';
import { useSSEStore } from '../../stores/sse-store';
import { useRetention } from '../../lib/retention';
import { fmt } from '../../lib/formatters';
import { usePersistentFlag } from '../../lib/persistent-flag';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useFrictionBySession } from '../../lib/friction-api';
import { usePanelResize } from './use-panel-resize';
import { useSessionsContext, SESSIONS_CONTEXT_MAX_IDS } from './use-sessions-context';
import { ReadingPlace } from '../../lib/reading-place';
import { useSessionsActivity } from './use-sessions-activity';
import { SessionSkeletonRows } from './skeleton-rows';
import { ShellIcon } from '../../app/shell/ShellIcon';

/** 정렬 기억 — 켜짐 = 컨텍스트 높은 순, 꺼짐 = 최근(D4). */
const SORT_CONTEXT_KEY = 'spyglass.sessions-sort-context';

export interface BrowseSidebarProps {
  projects: readonly ProjectLike[];
  sessions: readonly SessionLike[];
  /** 모든 세션 수(서버가 센 값) — sessions 는 500건까지만 온다. */
  sessionsTotal?: number | null;
  selectedProject: string | null;
  selectedSession: string | null;
  onSelectProject?: (project: string | null) => void;
  onSelectSession?: (id: string) => void;
  /** 「모든 세션 · 최근 요청」 행 — /sessions 로. */
  onSelectAll?: () => void;
  /** 세션 목록 첫 응답 전 — 빈 목록을 스켈레톤으로. */
  sessionsLoading?: boolean;
  /** 세션 목록 조회 실패(ops #15) — 「불러오지 못함 [다시 시도]」. */
  sessionsLoadFailed?: boolean;
}

export function BrowseSidebar({
  projects,
  sessions,
  sessionsTotal,
  selectedProject,
  selectedSession,
  onSelectProject,
  onSelectSession,
  onSelectAll,
  sessionsLoading,
  sessionsLoadFailed,
}: BrowseSidebarProps): ReactElement {
  const { t } = useTranslation();
  const markResync = useSSEStore((s) => s.markResync);
  const resyncs = useSSEStore((s) => s.resyncs);
  const { panelRef, widthHandleRef } = usePanelResize();
  const pa = usePrivacyAlias();
  const retention = useRetention();

  const [sortContext, setSortContext] = usePersistentFlag(SORT_CONTEXT_KEY, false);
  const sort: SessionListSort = sortContext ? 'context' : 'recent';
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(SESSION_LIST_PAGE_SIZE);

  // 1차: 컨텍스트 없이 좁히고 최근 순으로 — 컨텍스트를 받아 올 id(진행 중 먼저 + 보이는 쪽)를 정한다.
  const recentView = useMemo(
    () => sessionListView(sessions, { project: selectedProject, search, sort: 'recent', limit, masked: pa.masked }, () => null),
    [sessions, selectedProject, search, limit, pa.masked],
  );
  const narrowedAll = useMemo(
    () => sessionListView(sessions, { project: selectedProject, search, sort: 'recent', limit: Number.MAX_SAFE_INTEGER, masked: pa.masked }, () => null).rows,
    [sessions, selectedProject, search, pa.masked],
  );
  const ctxIds = useMemo(() => contextFetchIds(narrowedAll, recentView.rows, SESSIONS_CONTEXT_MAX_IDS), [narrowedAll, recentView.rows]);
  const ctxById = useSessionsContext(ctxIds);
  // 2차: 컨텍스트 정렬이면 서버 값으로 다시 줄 세운다(D5). 값이 오기 전이나 받지 못했을 때는 최근 순 그대로라 세션을 열 수 있고,
  //   값은 한 응답에 모두 오므로 순서는 그때 한 번 바뀐다.
  const view = useMemo(
    () =>
      sort === 'context'
        ? sessionListView(narrowedAll, { project: null, search: '', sort, limit, masked: pa.masked }, (id) => ctxById[id]?.latest_pct ?? null)
        : recentView,
    [sort, narrowedAll, limit, pa.masked, ctxById, recentView],
  );
  const listRef = useRef<HTMLDivElement>(null);
  const activityById = useSessionsActivity(view.rows.map((s) => s.id));
  const frictionById = useFrictionBySession(resyncs);

  const onSearch = useCallback((q: string) => {
    setSearch(q);
    setLimit(SESSION_LIST_PAGE_SIZE);
  }, []);
  const onProjectChange = useCallback(
    (v: string) => {
      onSelectProject?.(v || null);
      setLimit(SESSION_LIST_PAGE_SIZE);
    },
    [onSelectProject],
  );
  const selectSession = useCallback((id: string) => onSelectSession?.(id), [onSelectSession]);

  const showing = view.rows.length;
  const total = sessionCount(
    view.total,
    search !== '',
    selectedProject ? projects.find((p) => p.project_name === selectedProject)?.session_count : sessionsTotal,
  );
  // 개수를 모를 때(첫 응답 전·불러오기 실패)는 머리·발 개수를 비운다 — 가짜 「0개」 를 보이지 않는다(H1 · F8 · D8).
  const firstLoad = Boolean(sessionsLoading) && view.total === 0;
  const countUnknown = firstLoad || (sessions.length === 0 && Boolean(sessionsLoadFailed));
  const rangeText = countUnknown
    ? null
    : total > showing
      ? t('ui:sessions-list.range', { from: showing ? 1 : 0, to: fmt(showing), total: fmt(total) })
      : t('ui:sessions-list.count-short', { count: total, n: fmt(total) });

  let body: ReactElement | ReactElement[];
  if (firstLoad) {
    body = <SessionSkeletonRows />;
  } else if (!view.rows.length && sessionsLoadFailed) {
    body = (
      <tr className="session-load-failed">
        <td colSpan={3}>
          <LoadFailed onRetry={markResync} />
        </td>
      </tr>
    );
  } else if (!view.rows.length) {
    body = (
      <tr>
        <td colSpan={3} className="table-empty">
          {search ? t('ui:sessions-list.no-match') : t('ui:left-panel.no-data')}
        </td>
      </tr>
    );
  } else {
    body = view.rows.map((s) => (
      <SessionListRow
        key={s.id}
        s={s}
        selected={selectedSession === s.id}
        ctx={ctxById[s.id] ?? null}
        activity={activityById[s.id] ?? null}
        friction={frictionById.get(s.id) ?? null}
        onSelect={selectSession}
      />
    ));
  }

  return (
    <aside className="left-panel sessions-list" data-testid="browse-sidebar" ref={panelRef}>
      <div
        className="panel-resize-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('ui:html.left-panel.resize-title')}
        ref={widthHandleRef}
      />

      <header className="sessions-list-head">
        <h2 className="screen-reader">{t('ui:sessions-list.heading')}</h2>
        <span className="sessions-list-count num" id="sessionPaneHint">
          {firstLoad ? <Skeleton variant="line" width={72} /> : countUnknown ? null : t('ui:sessions-list.count', { count: total, n: fmt(total) })}
        </span>
      </header>

      <div className="sessions-list-tools">
        <select
          className="sessions-list-project"
          aria-label={t('ui:sessions-list.project-aria')}
          value={selectedProject ?? ''}
          onChange={(e) => onProjectChange(e.target.value)}
        >
          <option value="">{t('ui:sessions-list.project-all')}</option>
          {/* 목록이 오기 전에도 고른 프로젝트 이름을 보인다 — 「모든 프로젝트」 로 보였다가 바뀌지 않게. */}
          {selectedProject && !projects.some((p) => p.project_name === selectedProject) ? (
            <option value={selectedProject}>{pa.project(null, selectedProject)}</option>
          ) : null}
          {projects.map((p) => (
            <option key={p.project_name} value={p.project_name}>
              {pa.project(p.project_alias_no, p.project_name)}
            </option>
          ))}
        </select>
        <div className="sessions-list-sort" role="group" aria-label={t('ui:sessions-list.sort-aria')}>
          <button type="button" aria-pressed={!sortContext} onClick={() => setSortContext(false)}>
            {t('ui:sessions-list.sort-recent')}
          </button>
          <button type="button" aria-pressed={sortContext} onClick={() => setSortContext(true)} data-tip={t('ui:sessions-list.sort-context-tip')}>
            {t('ui:sessions-list.sort-context')}
          </button>
        </div>
        <div className="sessions-list-search feed-search">
          <SearchBox value={search} placeholder={t('ui:sessions-list.search-placeholder')} clearLabel={t('ui:search-box.clear-label')} onSearch={onSearch} />
        </div>
      </div>

      <button type="button" className="sessions-all-row" aria-pressed={!selectedSession} onClick={onSelectAll}>
        <ShellIcon name="sessions" />
        <span className="sessions-all-main">
          <b>{t('ui:sessions-list.all-row')}</b>
          <small>{t('ui:sessions-list.all-row-sub')}</small>
        </span>
        <ShellIcon name="chevron-right" />
      </button>

      <div className="panel-body sessions-list-body" ref={listRef}>
        <table className="sessions-list-table">
          <colgroup>
            <col />
            <col className="sessions-list-col-ctx" />
            <col className="sessions-list-col-usage" />
          </colgroup>
          <thead>
            <tr className="sessions-list-columns">
              <th scope="col">{t('ui:sessions-list.col-title')}</th>
              <th scope="col" className="num">{t('ui:sessions-list.col-context')}</th>
              <th scope="col" className="num">{t('ui:sessions-list.col-usage')}</th>
            </tr>
          </thead>
          <tbody id="browserSessionsBody">{body}</tbody>
        </table>
        {view.total > showing ? (
          <button type="button" className="sessions-list-more" onClick={() => setLimit((n) => n + SESSION_LIST_PAGE_SIZE)}>
            {t('ui:sessions-list.more')}
          </button>
        ) : null}
      </div>
      <ReadingPlace box={listRef} rowsIn="tbody" resetKey={JSON.stringify([sort, search, selectedProject])} />

      <footer className="sessions-list-foot">
        <span className="num" data-sessions-range>{rangeText}</span>
        {/* 짧게 「30일 보관」, 뜻은 툴팁(시안 바닥) — 보관 기간보다 오래된 세션은 원본이 지워지고 요약만 남는다(F12). */}
        <span
          className="sessions-list-retention"
          data-retention-note
          data-tip={retention ? t('ui:left-panel.retention-note', { days: retention.days }) : t('ui:left-panel.retention-note-unknown')}
        >
          {retention ? t('ui:sessions-list.retention', { days: retention.days }) : null}
        </span>
      </footer>
    </aside>
  );
}
