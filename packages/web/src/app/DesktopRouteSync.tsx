/**
 * app/DesktopRouteSync.tsx — 데스크톱 메뉴 막대가 고른 화면으로 화면 안에서 옮긴다(렌더 없음)
 *
 * 앱이 창을 통째로 다시 불러오면 받아 둔 값이 사라지고 빈 화면이 보인다. 등록해 두면 앱이 주소만 보낸다.
 * 브라우저와 옛 앱에는 이 다리가 없어 아무것도 하지 않는다.
 *
 * 호출 흐름: 데스크톱 page-route.js → preload navigation.onOpen → navigate.
 */
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

interface DesktopNavigationBridge {
  onOpen?: (cb: (route: string) => void) => () => void;
}

export function DesktopRouteSync(): null {
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  const here = pathname + search + hash;
  const latest = useRef({ navigate, here });
  latest.current = { navigate, here };
  /** 앵커를 떼어 둔 주소 — 뗀 화면이 그려진 뒤에 다시 붙인다. */
  const reattach = useRef<string | null>(null);

  useEffect(() => {
    const bridge = (window as unknown as { electronAPI?: { navigation?: DesktopNavigationBridge } }).electronAPI?.navigation;
    if (typeof bridge?.onOpen !== 'function') return undefined;
    return bridge.onOpen((route) => {
      reattach.current = null;
      if (latest.current.here !== route) { latest.current.navigate(route); return; }
      // 이미 그 주소다 — 앵커(#limits)는 바뀔 때만 칸을 열므로, 떼었다가 다시 붙인다.
      const at = route.indexOf('#');
      if (at < 0) return;
      reattach.current = route;
      latest.current.navigate(route.slice(0, at), { replace: true });
    });
  }, []);

  useEffect(() => {
    const route = reattach.current;
    if (route === null || here === route) return;
    reattach.current = null;
    latest.current.navigate(route, { replace: true });
  }, [here]);

  return null;
}
