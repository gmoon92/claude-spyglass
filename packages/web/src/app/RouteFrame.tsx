/**
 * app/RouteFrame.tsx — 늦게 받는 화면(설정)의 대기 자리.
 *
 * 새 화면과 같은 바깥 틀(목록 | 상세)을 비워 그려, 화면이 도착해도 칸이 움직이지 않게 한다.
 * 호출 흐름: App → AppRoutes → <Suspense fallback={<RouteFrame/>}>
 */
import type { ReactElement } from 'react';
import { useTheme } from '../themes/theme-store';

export function RouteFrame(): ReactElement {
  const { attributes } = useTheme();
  return (
    <div className="pane layout-loading" aria-busy="true" {...attributes}>
      <div className="pane-list" />
      <main className="pane-detail" />
    </div>
  );
}
