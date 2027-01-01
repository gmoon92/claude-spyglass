/**
 * app/window/pages.ts — 창의 화면과 주소
 *
 * 옆 메뉴 셋(오늘 · 대화 · 문서)과 맨 아래 설정. 지금 화면은 주소로 정한다.
 * 호출 흐름: App.AppRoutes · AppShell → pageOf(주소) / pagePath(화면).
 */
import { FIND_PATH, sessionPath, SESSIONS_PATH } from '../browse-route';
import { LEGACY_METADOCS_PATH, ROUTE_PATHS } from '../app-mode-route';

/** 옆 메뉴의 차례. */
export const MENU_PAGES = ['today', 'sessions', 'docs'] as const;
export type MenuPage = (typeof MENU_PAGES)[number];
export type Page = MenuPage | 'settings';

export const PAGE_NAME_KEYS: Record<Page, string> = {
  today: 'ui:window.today', sessions: 'ui:window.sessions', docs: 'ui:window.docs', settings: 'ui:window.settings',
};

const under = (path: string, base: string): boolean => path === base || path.startsWith(`${base}/`);

/** 모르는 주소는 「오늘」이다. 옛 주소는 바꿔 보내기 직전에 한 번 그려지므로 갈 화면으로 본다. */
export function pageOf(pathname: string): Page {
  if (under(pathname, SESSIONS_PATH) || pathname === FIND_PATH) return 'sessions';
  if (under(pathname, ROUTE_PATHS.metadocs) || under(pathname, LEGACY_METADOCS_PATH)) return 'docs';
  if (under(pathname, ROUTE_PATHS.settings)) return 'settings';
  return 'today';
}

/** 화면의 주소. 「대화」는 마지막으로 연 대화로 간다. */
export function pagePath(page: Page, lastSession: string | null): string {
  switch (page) {
    case 'sessions': return lastSession ? sessionPath(lastSession) : SESSIONS_PATH;
    case 'docs': return ROUTE_PATHS.metadocs;
    case 'settings': return ROUTE_PATHS.settings;
    default: return ROUTE_PATHS.browse;
  }
}

/** 「지난 기록 읽기」가 가는 곳. */
export { historyPath } from '../../features/talk-history/paths';
