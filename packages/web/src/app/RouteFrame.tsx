/**
 * app/RouteFrame.tsx — 늦게 받는 화면(문서 건강·설정·주간 요약)의 대기 자리.
 *
 * 최종 화면과 같은 바깥 틀(같은 클래스·id)을 그려, 화면 조각이 도착해도 칸의 크기와 자리가 바뀌지 않게 한다.
 * 어느 틀인지는 주소로 정한다.
 *
 * 호출 흐름: App → AppRoutes → <Suspense fallback={<RouteFrame/>}>
 */
import type { ReactElement } from 'react';
import { useLocation } from 'react-router-dom';
import { SkeletonRows } from '../components/Skeleton';
import { USAGE_PATH, WEEKLY_PATH, pathToAppMode } from './app-mode-route';

const FRAME_ROWS = 12;

export function RouteFrame(): ReactElement {
  const { pathname } = useLocation();
  if (pathname === WEEKLY_PATH || pathname === USAGE_PATH) return <main className="right-panel layout-loading"><SkeletonRows rows={FRAME_ROWS} /></main>;
  if (pathToAppMode(pathname) === 'settings') {
    return (
      <section id="settingsView" className="settings-view settings-view--router layout-loading">
        <div className="settings-content"><SkeletonRows rows={FRAME_ROWS} /></div>
      </section>
    );
  }
  return (
    <>
      <aside className="left-panel layout-loading" />
      <section id="metaDocsRoot" className="meta-docs-root"><SkeletonRows rows={FRAME_ROWS} /></section>
    </>
  );
}
