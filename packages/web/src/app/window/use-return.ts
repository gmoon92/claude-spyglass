/**
 * app/window/use-return.ts — 다른 화면으로 넘어갔다가 온 곳으로 돌아오기
 *
 * 떠날 때 온 곳의 주소를 새 주소의 state 에 적는다. 방문 기록을 한 칸 되돌리는 방식은 그 화면에서 다른 줄을
 * 고르면 어긋난다. 보던 줄과 스크롤 자리는 숨겨 둔 화면(KeepScreens)에 그대로 있다.
 *
 * 호출 흐름: 화면 → useLeave()(주소) · useBack() → PaneScreen back · AppShell(Esc) → useReturn(). TalksScreen · AppShell → underFile().
 */
import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate, type Location } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { PaneLink } from '../../components/pane/PaneScreen';
import { FIND_PATH } from '../browse-route';
import { PAGE_NAME_KEYS, pageOf } from './pages';

interface From { path: string; state: unknown }

const fromOf = (location: Pick<Location, 'state'>): From | null => {
  const from = (location.state as { from?: From } | null)?.from;
  return typeof from?.path === 'string' ? from : null;
};

const pathOf = (path: string): string => path.split(/[?#]/)[0]!;

/** 파일의 코드 변경 이력은 보던 대화 위에 열린다. 그 밑에 있는 「대화」의 주소이고, 이력이 아니면 지금 주소다. 「대화」에서 연 것이 아니면 null. */
export function underFile(location: Location): string | null {
  let [pathname, search, at] = [location.pathname, location.search, fromOf(location)];
  if (pathname !== FIND_PATH || !new URLSearchParams(search).has('file')) return pathname;
  // 이력에서 이력을 또 열 수 있다.
  while (pathname === FIND_PATH && new URLSearchParams(search).has('file')) {
    if (at === null) return null;
    [pathname, search] = [pathOf(at.path), at.path.slice(pathOf(at.path).length)];
    at = fromOf({ state: at.state });
  }
  return pageOf(pathname) === 'sessions' ? pathname : null;
}

/** 다른 화면의 주소를 연다. 돌아올 곳을 함께 적는다. 이미 그 자리면 그대로 둔다. 돌아올 곳이 제자리가 되면 닫히지 않는다. */
export function useLeave(): (path: string) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback((path) => {
    const from: From = { path: location.pathname + location.search + location.hash, state: location.state };
    if (path !== from.path) navigate(path, { state: { from } });
  }, [navigate, location]);
}

/** 같은 화면에서 다른 줄을 고른다. 돌아갈 곳은 그대로 둔다. */
export function useStay(): (path: string) => void {
  const navigate = useNavigate();
  const { state } = useLocation();
  return useCallback((path) => navigate(path, { replace: true, state }), [navigate, state]);
}

/** 온 곳. 메뉴로 열었으면 null. */
export function useReturn(): { nameKey: string; back: () => void } | null {
  const navigate = useNavigate();
  const location = useLocation();
  return useMemo(() => {
    const from = fromOf(location);
    const pathname = pathOf(from?.path ?? '');
    return from && {
      nameKey: pathname === FIND_PATH ? 'ui:window.find' : PAGE_NAME_KEYS[pageOf(pathname)],
      back: () => navigate(from.path, { replace: true, state: from.state }),
    };
  }, [navigate, location]);
}

/** 온 곳의 이름을 단 단추. PaneScreen 의 back 에 그대로 넣는다. */
export function useBack(): PaneLink | undefined {
  const { t } = useTranslation();
  const from = useReturn();
  return from ? { label: t(from.nameKey), run: from.back } : undefined;
}
