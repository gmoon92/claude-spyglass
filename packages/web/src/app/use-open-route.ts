/**
 * app/use-open-route.ts — 받은 주소로 옮긴다. 이미 그 주소여도 앵커 칸(#limits)을 다시 연다.
 *
 * 앵커는 바뀔 때만 칸을 열어, 한도 창을 닫은 뒤 같은 주소로 다시 가면 아무 일도 일어나지 않는다.
 *
 * 호출 흐름: 데스크톱 메뉴 막대(DesktopRouteSync) · 설정의 알림(SettingsTools) → open(주소) → navigate.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { currentRoute } from './browse-route';

export function useOpenRoute(): (route: string) => void {
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  const here = pathname + search + hash;
  const latest = useRef({ navigate, here });
  latest.current = { navigate, here };
  /** 앵커를 떼어 둔 주소 — 뗀 화면이 그려진 뒤에 다시 붙인다. */
  const reattach = useRef<string | null>(null);

  useEffect(() => {
    const route = reattach.current;
    if (route === null || here === route) return;
    reattach.current = null;
    latest.current.navigate(route, { replace: true });
  }, [here]);

  return useCallback((to) => {
    const route = currentRoute(to);
    reattach.current = null;
    if (latest.current.here !== route) { latest.current.navigate(route); return; }
    const at = route.indexOf('#');
    if (at < 0) return;
    reattach.current = route;
    latest.current.navigate(route.slice(0, at), { replace: true });
  }, []);
}
