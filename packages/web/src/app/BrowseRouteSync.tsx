/**
 * app/BrowseRouteSync.tsx — 탐색 화면의 주소(세션 상세·홈 앵커)와 화면 상태를 맞춘다 (ux-clarity 4.17, ADR-417 ADR-001)
 *
 * 책임:
 *  - 주소가 출처다(ADR-001 결정 2). /sessions/:id 로 들어오면(새로고침·메뉴 막대·링크) store 의 selectedSession·
 *    rightView='detail' 을 그 주소에 맞춘다. store 는 기존 소비자(RequestRow·키보드 단축키·상세 컨테이너)를 한 번에
 *    바꾸지 않으려고 주소를 따라가는 파생값으로 남긴다.
 *  - 옛 주소 /?session=<id> 는 /sessions/<id> 로 바꿔 보낸다(replace — 뒤로 가기에 옛 주소가 남지 않게).
 *  - 화면에서 세션을 고르거나 상세를 닫으면(store 변경 — 클릭·ESC) 주소를 /sessions/<id> 또는 /sessions 로 옮긴다.
 *    고정 경로를 다시 쓰는 것이 아니라 "사용자가 고른 것" 을 주소에 남기는 것이라 CON-002 와 부딪히지 않는다 —
 *    주소와 같으면 아무것도 하지 않아 주소 → store → 주소 고리가 생기지 않는다.
 *    상세를 닫으면 세션 목록(/sessions)으로 간다 — 「← 모든 세션」 과 Esc 는 같은 동작(5.2 D1).
 *  - 앵커(/usage#limits 등, browse-route.ts HOME_ANCHORS): 그 칸이 그려지면 스크롤한다. 데이터가 늦게 와 칸이
 *    나중에 생길 수 있어 몇 초 동안 프레임마다 다시 찾는다.
 *  - /sessions/:id?turn=<턴>(문서 건강 근거 턴): 세션을 열고 store.turnFocus 에 그 턴을 단다 — 상세가 그 턴을 고른다.
 *  - 탐색 화면이 아닐 때(/docs·/settings)는 아무것도 하지 않는다.
 *
 * 의존성: react-router-dom(useLocation·useNavigate), stores/app-store, app/browse-route, app/app-mode-route.
 * 호출 흐름: App → BrowserRouter → BrowseRouteSync(렌더 없음, AppModeSync 옆)
 */
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAppStore } from '../stores/app-store';
import { pathToAppMode } from './app-mode-route';
import { SESSIONS_PATH, currentRoute, legacySessionId, scrollToAnchor, sessionIdFromPath, sessionPath, turnIdFromSearch } from './browse-route';

/** 앵커 칸이 그려지기를 기다리는 최대 프레임 수(약 3초 @60fps). */
const ANCHOR_WAIT_FRAMES = 180;

export function BrowseRouteSync(): null {
  const location = useLocation();
  const navigate = useNavigate();
  const selectedSession = useAppStore((s) => s.selectedSession);
  const rightView = useAppStore((s) => s.rightView);
  const inBrowse = pathToAppMode(location.pathname) === 'browse';

  // 주소 → store(출처는 주소). 주소가 바뀔 때만.
  useEffect(() => {
    if (!inBrowse) return;
    const legacy = location.pathname === '/' ? legacySessionId(location.search) : null;
    if (legacy) {
      navigate({ pathname: sessionPath(legacy), hash: location.hash }, { replace: true });
      return;
    }
    const here = location.pathname + location.hash;
    if (currentRoute(here) !== here) {
      navigate(currentRoute(here), { replace: true });
      return;
    }
    const id = sessionIdFromPath(location.pathname);
    const s = useAppStore.getState();
    if (id) {
      if (s.selectedSession !== id) s.setSelectedSession(id);
      if (s.rightView !== 'detail') s.setRightView('detail');
      // ?turn=<턴>(문서 건강 근거 턴) — 상세가 받기를 마친 뒤 그 턴을 고른다(useTurnFocus). 주소는 그대로 둬 새로 고침해도 같다.
      const turnId = turnIdFromSearch(location.search);
      if (turnId) s.setTurnFocus({ turnId });
    } else if (s.rightView === 'detail') {
      // 뒤로 가기 등으로 세션 주소를 벗어났다 — 상세를 닫고 선택 표시도 푼다(ESC 와 같은 결과).
      s.setRightView('default');
      s.setSelectedSession(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search, location.hash]);

  // store → 주소(사용자가 화면에서 고르거나 닫음). ★첫 렌더는 건너뛴다 — 주소 → store effect 가 store 를 맞추기
  //   전이라, 그대로 비교하면 /sessions/abc 직접 진입이 곧바로 / 로 덮인다(AppModeSync 의 deep-link-race-fix 와 같은 이유).
  const didMount = useRef(false);
  useEffect(() => {
    if (!didMount.current) {
      didMount.current = true;
      return;
    }
    if (!inBrowse) return;
    const current = sessionIdFromPath(location.pathname);
    const open = rightView === 'detail' && selectedSession ? selectedSession : null;
    if (open && current !== open) navigate(sessionPath(open));
    else if (!open && current) navigate(SESSIONS_PATH);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSession, rightView]);

  // 홈 앵커 — 칸이 그려질 때까지 몇 초 동안 프레임마다 찾는다.
  useEffect(() => {
    if (!inBrowse || !location.hash || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
    let frames = 0;
    let handle = 0;
    const tick = (): void => {
      if (scrollToAnchor(location.hash, document) || ++frames >= ANCHOR_WAIT_FRAMES) return;
      handle = window.requestAnimationFrame(tick);
    };
    tick();
    return () => window.cancelAnimationFrame(handle);
  }, [inBrowse, location.hash]);

  return null;
}
