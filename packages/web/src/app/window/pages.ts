/**
 * app/window/pages.ts — 창의 화면과 주소
 *
 * 옆 메뉴 넷(지금 · 대화 · 문서 · 사용량)과 맨 아래 설정. 지금 화면은 주소로 정한다.
 * 호출 흐름: App.AppRoutes · AppShell → pageOf(주소) / pagePath(화면).
 */
import { sessionPath, sessionTurnPath, SESSIONS_PATH } from '../browse-route';
import { LEGACY_METADOCS_PATH, ROUTE_PATHS, USAGE_PATH, WEEKLY_PATH } from '../app-mode-route';

/** 옆 메뉴의 차례. */
export const MENU_PAGES = ['now', 'sessions', 'docs', 'usage'] as const;
export type MenuPage = (typeof MENU_PAGES)[number];
export type Page = MenuPage | 'settings';

export const PAGE_NAME_KEYS: Record<Page, string> = {
  now: 'ui:window.now', sessions: 'ui:window.sessions', docs: 'ui:window.docs', usage: 'ui:window.usage', settings: 'ui:window.settings',
};

/** 새 틀(components/pane)로 바꾼 화면. 나머지는 지금까지의 배치를 쓴다. 다 바뀌면 지운다. */
export const PANE_PAGES: readonly Page[] = ['now'];

const under = (path: string, base: string): boolean => path === base || path.startsWith(`${base}/`);

/** 모르는 주소는 「지금」이다. 지난주 요약은 사용량 안에 든다. */
export function pageOf(pathname: string): Page {
  if (under(pathname, SESSIONS_PATH)) return 'sessions';
  if (under(pathname, ROUTE_PATHS.metadocs) || under(pathname, LEGACY_METADOCS_PATH)) return 'docs';
  if (under(pathname, USAGE_PATH) || under(pathname, WEEKLY_PATH)) return 'usage';
  if (under(pathname, ROUTE_PATHS.settings)) return 'settings';
  return 'now';
}

/** 화면의 주소. 「대화」는 마지막으로 연 대화로 간다. */
export function pagePath(page: Page, lastSession: string | null): string {
  switch (page) {
    case 'sessions': return lastSession ? sessionPath(lastSession) : SESSIONS_PATH;
    case 'docs': return ROUTE_PATHS.metadocs;
    case 'usage': return USAGE_PATH;
    case 'settings': return ROUTE_PATHS.settings;
    default: return ROUTE_PATHS.browse;
  }
}

/** 「지난 기록 읽기」가 가는 곳. 새 기록 화면(features/talk-history)이 나오면 그 주소로 바꾼다. */
export const historyPath = (sessionId: string, turnId: string | null): string =>
  turnId ? sessionTurnPath(sessionId, turnId) : sessionPath(sessionId);
