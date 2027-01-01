/**
 * app/browse-route.ts — 세션 상세 주소를 만들고 읽는다. 옛 주소를 지금 주소로 바꾼다.
 *
 * 주소가 화면 상태의 단일 출처다(ADR-417 ADR-001). 순수 — 주소 글만 다룬다.
 * 호출 흐름: AppShell(마지막으로 연 대화) · App.OldAddressRedirect · use-open-route(메뉴 막대, 알림)
 */
import { parsePath } from 'react-router-dom';
import { LEGACY_METADOCS_PATH, ROUTE_PATHS, USAGE_PATH, WEEKLY_PATH } from './app-mode-route';
import { dayPath, TODAY_PANELS, todayPanelPath } from './today-route';

/** 세션 화면(목록 + 「모든 세션」 표) 경로 — 상세를 닫으면(← · Esc) 여기로 간다(D1). */
export const SESSIONS_PATH = '/sessions';

/** 찾기. 대화 목록 위의 찾는 칸이라 대화 화면이 함께 맡는다. */
export const FIND_PATH = '/find';

const SESSION_PATH_RE = /^\/sessions\/([^/]+)\/?$/;

/** 세션 상세 주소. id 는 주소에 안전하게 인코딩한다. */
export function sessionPath(id: string): string {
  return `/sessions/${encodeURIComponent(id)}`;
}

/** 경로가 세션 상세면 그 id, 아니면 null(홈·목록·하위 경로·깨진 인코딩). */
export function sessionIdFromPath(pathname: string): string | null {
  const m = SESSION_PATH_RE.exec(pathname);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}

/**
 * 세션 상세 + 그 안의 턴 주소 — 문서 건강 근거 턴(5.0.0 D4·DH-8). 예: /sessions/abc?turn=t-9
 * 주소가 출처라(ADR-001) 새로 고침해도 같은 턴이 골라진다(currentRoute 가 「자세히」로 보낸다).
 */
export function sessionTurnPath(id: string, turnId: string): string {
  return `${sessionPath(id)}?turn=${encodeURIComponent(turnId)}`;
}

/** 문서 장면에서 그 「또」가 골라진 자리. */
export const againPath = (id: string, day?: string): string => `/docs?${new URLSearchParams({ again: id, ...(day !== undefined && { day }) })}`;

/** 주소 쿼리의 턴 id(?turn=) — 없거나 비면 null. */
export function turnIdFromSearch(search: string): string | null {
  const t = new URLSearchParams(search).get('turn');
  return t ? t : null;
}

/** 옛 주소 /?session=<id> 의 id — 없거나 비면 null. */
export function legacySessionId(search: string): string | null {
  const id = new URLSearchParams(search).get('session');
  return id ? id : null;
}

/** 한도 칸(QuotaChip)의 id. 옛 주소의 해시이기도 하다. */
export const HOME_ANCHORS = { limits: 'limits' } as const;

/** 옛 「사용량」의 줄이 간 곳. 모든 요청의 표는 없어졌고 도구마다의 실패는 「문서」의 도구가 맡는다. */
function usageRoute(row: string, search: string): string {
  switch (row) {
    case 'top': return dayPath(Date.now());
    case 'full': return todayPanelPath(TODAY_PANELS.running);
    case 'week': return todayPanelPath(TODAY_PANELS.lastWeek);
    case 'limit': return todayPanelPath(TODAY_PANELS.limit);
    case 'requests': {
      const tool = new URLSearchParams(search).get('tool');
      return `${ROUTE_PATHS.metadocs}/tools${tool ? `/${encodeURIComponent(tool)}` : ''}`;
    }
    default: return ROUTE_PATHS.browse;
  }
}

/**
 * 옛 주소를 지금 주소로 바꾼다. 옛 주소가 아니면 그대로 준다.
 * 즐겨찾기뿐 아니라 먼저 깔린 앱의 메뉴 막대와 알림도 옛 주소를 보낸다.
 */
export function currentRoute(route: string): string {
  const { pathname = '/', search = '', hash = '' } = parsePath(route);
  const session = pathname === ROUTE_PATHS.browse ? legacySessionId(search) : null;
  if (session) return sessionPath(session);
  if (hash === `#${HOME_ANCHORS.limits}` && (pathname === ROUTE_PATHS.browse || pathname === USAGE_PATH)) return usageRoute('limit', '');
  if (pathname === WEEKLY_PATH || pathname === `${WEEKLY_PATH}/`) return usageRoute('week', '');
  if (`${pathname}/`.startsWith(`${USAGE_PATH}/`)) return usageRoute(pathname.slice(USAGE_PATH.length + 1).replace(/\/$/, ''), search);
  if (`${pathname}/`.startsWith(`${LEGACY_METADOCS_PATH}/`)) return ROUTE_PATHS.metadocs + route.slice(LEGACY_METADOCS_PATH.length);
  const turn = sessionIdFromPath(pathname) ? turnIdFromSearch(search) : null;
  return turn ? `${pathname}/all/${encodeURIComponent(turn)}` : route;
}
