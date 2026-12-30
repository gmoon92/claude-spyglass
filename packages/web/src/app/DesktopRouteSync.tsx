/**
 * app/DesktopRouteSync.tsx — 데스크톱 메뉴 막대가 고른 화면으로 화면 안에서 옮긴다(렌더 없음)
 *
 * 앱이 창을 통째로 다시 불러오면 받아 둔 값이 사라지고 빈 화면이 보인다. 등록해 두면 앱이 주소만 보낸다.
 * 브라우저와 옛 앱에는 이 다리가 없어 아무것도 하지 않는다.
 *
 * 호출 흐름: 데스크톱 page-route.js → preload navigation.onOpen → useOpenRoute.
 */
import { useEffect } from 'react';
import { useOpenRoute } from './use-open-route';

interface DesktopNavigationBridge {
  onOpen?: (cb: (route: string) => void) => () => void;
}

export function DesktopRouteSync(): null {
  const open = useOpenRoute();

  useEffect(() => {
    const bridge = (window as unknown as { electronAPI?: { navigation?: DesktopNavigationBridge } }).electronAPI?.navigation;
    return typeof bridge?.onOpen === 'function' ? bridge.onOpen(open) : undefined;
  }, [open]);

  return null;
}
