/**
 * app/browse-route.ts — 세션 상세 주소·홈 앵커 주소 (ux-clarity 4.17, ADR-417 ADR-001)
 *
 * 책임:
 *  - URL 이 화면 상태의 단일 출처다(ADR-001 결정 1). 세션 상세 주소 /sessions/:id 를 만들고 읽는다.
 *    세션 화면(목록 + 「모든 세션」 표)은 /sessions, 상세는 /sessions/:id — 둘 다 SessionsLayout(5.2 4a-1).
 *  - 옛 주소 /?session=<id>(메뉴 막대가 4.17 이전에 보내던 모양)를 세션 id 로 읽는다 — BrowseRouteSync 가 바꿔 보낸다.
 *  - 앵커: 한도 칸은 /usage#limits. 칸 컴포넌트(F04 웹)는 id={HOME_ANCHORS.limits} 를 달기만 하면 된다.
 *    scrollToAnchor 는 그 요소가 그려져 있으면 스크롤한다(없으면 false — 호출처가 다음 프레임에 다시).
 *
 * 의존성: app-mode-route(사용량 주소). 순수 — document 는 인자로 받는다.
 * 호출 흐름: BrowseRouteSync(주소 ↔ store) · 데스크톱 메뉴 막대(같은 모양의 주소를 연다 — desktop tray-state.js)
 */

import { USAGE_PATH } from './app-mode-route';

/** 세션 화면(목록 + 「모든 세션」 표) 경로 — 상세를 닫으면(← · Esc) 여기로 간다(D1). */
export const SESSIONS_PATH = '/sessions';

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
 * 주소가 출처라(ADR-001) 새로 고침해도 같은 턴이 골라진다(BrowseRouteSync → turnFocus).
 */
export function sessionTurnPath(id: string, turnId: string): string {
  return `${sessionPath(id)}?turn=${encodeURIComponent(turnId)}`;
}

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

/** 홈 화면의 앵커 id — 주소 /#<id> 로 그 칸을 연다. */
export const HOME_ANCHORS = {
  /** 구독 한도 칸 — 사용량 머리의 QuotaChip 이 이 id 를 달고, 해시가 이 값이면 팝오버를 연다.
   *  메뉴 막대의 한도 줄이 /usage#limits 로 연다. */
  limits: 'limits',
} as const;

/** 앵커 주소 — 예: /usage#limits. 한도 칸은 사용량 화면에 있다. */
export function homeAnchorPath(anchor: keyof typeof HOME_ANCHORS): string {
  return `${USAGE_PATH}#${HOME_ANCHORS[anchor]}`;
}

/** 옛 한도 주소(/#limits)를 지금 주소로 바꾼다 — 앱이 웹보다 먼저 깔려 있으면 메뉴 막대가 옛 주소를 보낸다. */
export function currentRoute(route: string): string {
  return route === `/#${HOME_ANCHORS.limits}` ? homeAnchorPath('limits') : route;
}

/**
 * 해시(#limits)가 가리키는 요소로 스크롤한다. 요소가 아직 그려지지 않았으면 false.
 * @param hash location.hash(앞의 # 포함)
 */
export function scrollToAnchor(hash: string, doc: Document): boolean {
  const id = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!id) return false;
  const el = doc.getElementById(id);
  if (!el) return false;
  el.scrollIntoView({ block: 'start' });
  return true;
}
