// app/App.tsx — React Router v6 App 조립 (P4-06)
//
// 원본: main.js(1036) 의 appMode CSS 라우팅(applyAppMode body[data-app-mode]) + init 초기화 +
//   startSSE 결선을 React Router v6 + 최상위 SSE 바인딩으로 대체 설계한다.
//
// 구성:
//   App        — 최상위. BrowserRouter + 최상위 SSE 바인딩(useSSE) + AppModeSync + AppRoutes.
//   AppRoutes  — Routes 정의(테스트 진입점: MemoryRouter 로 감싸 경로별 레이아웃 마운트 검증).
//   AppModeSync— URL → app-store.appMode 단방향 동기(applyAppMode 의 선언적 대체, app-mode-route SSoT).
//   BrowseRouteSync — 세션 상세 주소(/sessions/:id)·홈 앵커 ↔ 탐색 화면 상태(ADR-417 ADR-001).
//   HomeLayout('/')·SessionsLayout('/sessions'·'/sessions/:id') — 5.2 4a-1 에서 BrowseLayout 을 둘로 갈랐다.
//
// init 순서(tasks.json verify §2: store hydrate → 라우터 마운트 → SSE 연결):
//   1) store hydrate: app-store persist 미들웨어가 모듈 로드 시 자동 복원(activeRange). 별도 호출 불요.
//   2) 라우터 마운트: BrowserRouter + AppRoutes.
//   3) SSE 연결: useSSE 의 useEffect 가 마운트 직후 1회 connect — 라우터 마운트 이후 발화 보장(자식 effect 순서).
//
// 진입 전환 경계(P4-07): 본 App 은 작성/테스트만(병존). main.tsx 의 실 entry 전환과
//   index.html <script> 교체는 P4-07 에서 수행한다(현행 main.js 무수정 병존, 회귀 0).
//
// 레이어(architecture.md §1.3): app → features/hooks/stores/components 정방향(역참조 0).

import { Suspense, lazy, useEffect } from 'react';
import type { ReactElement } from 'react';
import {
  BrowserRouter, MemoryRouter, Navigate, Routes, Route,
  useLocation,
} from 'react-router-dom';
import { useAppStore } from '../stores/app-store';
import { useRetention } from '../lib/retention';
import { LEGACY_METADOCS_PATH, ROUTE_PATHS, pathToAppMode } from './app-mode-route';
import { SESSION_ROUTE, SESSIONS_ROUTE } from './browse-route';
import { BrowseRouteSync } from './BrowseRouteSync';
import { HomeLayout } from './HomeLayout';
import { SessionsLayout } from './SessionsLayout';
import { AppShell } from './AppShell';
import { SkeletonRows } from '../components/Skeleton';

// Chunk-6 지연 로딩(감사 §1) — MetaDocs/Settings 는 SSE 무관·사용자 탐색 시에만 진입하므로
//   메인 번들에서 분리해 별도 청크로 lazy fetch 한다(browse 초기 로드 경량화). named export →
//   default 로 래핑(React.lazy 계약). 홈·세션 레이아웃은 기본/폴백 경로라 동기 유지(분리 이득 낮음).
const loadMetaDocsLayout = () => import('./MetaDocsLayout');
const loadSettingsLayout = () => import('./SettingsLayout');
const MetaDocsLayout = lazy(() => loadMetaDocsLayout().then((m) => ({ default: m.MetaDocsLayout })));
const SettingsLayout = lazy(() => loadSettingsLayout().then((m) => ({ default: m.SettingsLayout })));

/** 첫 화면 요청이 먼저 나가게 잠시 뒤에 받는다. */
const LAYOUT_PRELOAD_DELAY_MS = 1_000;

/**
 * 누를 때 받으면 서버가 바쁜 동안 빈 화면이 된다(실측 7.4초). 첫 화면 뒤에 미리 받아 둔다.
 * 실패하면 버린다 — 누를 때 lazy 가 다시 받는다.
 */
export function LayoutPreload(): null {
  useEffect(() => {
    const timer = setTimeout(() => {
      loadMetaDocsLayout().catch(() => undefined);
      loadSettingsLayout().catch(() => undefined);
    }, LAYOUT_PRELOAD_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return null;
}

/**
 * URL → appMode 단방향 동기 — main.js applyAppMode(body[data-app-mode]) 의 선언적 대체.
 *
 *   - URL → store: 라우트 진입/변경 시 pathToAppMode 로 store.appMode 정정(딥링크/뒤로가기 정합).
 *   - store → URL 방향은 없앴다(주 화면 v4 — 레일이 주소로 직접 이동, ADR-417 ADR-001).
 *
 * 두 effect 모두 "이미 일치하면 no-op" 가드 → 무한 navigate/set 루프 차단.
 * 렌더는 없다(동기 전용 컴포넌트).
 */
export function AppModeSync(): null {
  const location = useLocation();
  const appMode = useAppStore((s) => s.appMode);
  const setAppMode = useAppStore((s) => s.setAppMode);

  // URL → store: 현재 경로가 가리키는 모드로 store 정정(불일치 시에만).
  useEffect(() => {
    const modeFromPath = pathToAppMode(location.pathname);
    if (modeFromPath !== appMode) setAppMode(modeFromPath);
    // location.pathname 변화에만 반응.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  // store → URL 방향은 없다(ADR-417 ADR-001 결정 1, CON-002): 레일이 주소로 바로 이동하고, store.appMode 는
  //   주소에서 파생만 한다.
  return null;
}

/**
 * 보관 일수를 알게 되면 저장된 기간 선택(cs.dateRange)을 한 번 맞춘다 — 보관 기간을 덮는 고정 선택지(보관 30일의 '최근 30일')는
 *   기간 메뉴에서 숨기므로 '보관 기간 전체' 로 바꾼다(같은 범위라 결과 같음, 5.1 C5). 탐색·문서 건강 화면이 같은 store 를 쓰니 여기 한 곳.
 * 렌더는 없다.
 */
export function RetentionRangeSync(): null {
  const days = useRetention()?.days;
  const fit = useAppStore((s) => s.fitRangeToRetention);
  useEffect(() => { if (days != null) fit(days); }, [days, fit]);
  return null;
}

/**
 * 옛 /meta-docs(4.16 까지의 메타 문서 주소) → /docs 로 바꿔 보낸다(replace). 하위 경로·쿼리·해시는 그대로 —
 *   즐겨찾기·옛 링크가 한 번에 새 주소로 간다(ADR-417 ADR-001 결정 1).
 */
export function LegacyMetaDocsRedirect(): ReactElement {
  const { pathname, search, hash } = useLocation();
  const rest = pathname.slice(LEGACY_METADOCS_PATH.length);
  return <Navigate replace to={{ pathname: `${ROUTE_PATHS.metadocs}${rest}`, search, hash }} />;
}

/**
 * Routes 정의(테스트 진입점). 라우터 컨텍스트(Browser/Memory)는 호출처가 제공한다.
 *   '/'·그 외       → HomeLayout(미지 경로 폴백 — main.js applyAppMode 무효값 가드 1:1)
 *   '/sessions'·'/sessions/:id' → SessionsLayout(경로 없는 레이아웃 라우트 하나 — 세션을 열고 닫아도 다시 마운트되지 않는다)
 *   '/docs/*'      → MetaDocsLayout(4.17 문서 건강 주소, '/docs/tools' 는 [도구] 탭 자리)
 *   '/meta-docs/*' → '/docs' 로 바꿔 보냄
 *   '/settings'    → SettingsLayout
 */
export function AppRoutes(): ReactElement {
  return (
    // Suspense — lazy(MetaDocs/Settings) 청크를 받는 동안 자리 표시를 보인다.
    //   browse/미지 경로는 동기라 즉시 렌더(Suspense 무발화).
    <Suspense fallback={<SkeletonRows rows={8} className="layout-loading" />}>
      <Routes>
        {/* 세션 화면 — '/sessions'·'/sessions/:id' 가 한 레이아웃 라우트를 공유한다. React Router 는 다른 <Route> 로 옮겨 가면
            element 를 새로 마운트하므로(형제 라우트 = 다른 트리 위치), 각각 <Route element={<SessionsLayout/>}> 로 두면 세션을 열 때마다
            SessionsLayout 이 다시 마운트되어 목록·표를 다시 받는다. 경로 없는 부모 하나에 두면 자식만 바뀌고 SessionsLayout 은 그대로다
            (자식 element 는 없음 — SessionsLayout 이 Outlet 을 쓰지 않고 주소로 상세를 정한다). 홈 ↔ 세션은 다시 마운트돼도 된다. */}
        <Route element={<SessionsLayout />}>
          <Route path={SESSIONS_ROUTE} element={null} />
          <Route path={SESSION_ROUTE} element={null} />
        </Route>
        {/* 홈 — '/' 와 미지 경로(main.js applyAppMode 무효값 가드 1:1, SSR 단일 렌더에서도 결정적). */}
        <Route index element={<HomeLayout />} />
        <Route path="*" element={<HomeLayout />} />
        <Route path={`${ROUTE_PATHS.metadocs}/*`} element={<MetaDocsLayout />} />
        <Route path={`${LEGACY_METADOCS_PATH}/*`} element={<LegacyMetaDocsRedirect />} />
        <Route path={ROUTE_PATHS.settings} element={<SettingsLayout />} />
      </Routes>
    </Suspense>
  );
}

/**
 * App 최상위 — BrowserRouter 컨텍스트 + 모드 동기 + chrome 셸(AppShell)로 감싼 Routes.
 *
 * P4-09: SSE 바인딩은 AppShell 내부로 이관됐다(connected 상태를 ErrorBanner 에 결선 —
 *   onOpen/onError 가 셸의 가시성 상태를 갱신). chrome(rail/footer/modal/banner/warning)이
 *   AppRoutes(좌/우 패널 레이아웃)를 children 으로 감싸 페이지 전체 chrome 을 복원한다.
 * (실 entry 마운트·index.html 진입 전환은 후속 — 본 트리는 작성/테스트 병존, 회귀 0.)
 */
export function App(): ReactElement {
  return (
    <BrowserRouter>
      <AppModeSync />
      <RetentionRangeSync />
      <BrowseRouteSync />
      <LayoutPreload />
      <AppShell>
        <AppRoutes />
      </AppShell>
    </BrowserRouter>
  );
}

/** 테스트 편의 — MemoryRouter 로 감싼 라우트(SSE/Sync 없이 라우트 구조만 검증할 때). */
export function AppRoutesWithMemoryRouter({ initialPath = '/' }: { initialPath?: string }): ReactElement {
  return (
    <MemoryRouter initialEntries={[initialPath]}>
      <AppRoutes />
    </MemoryRouter>
  );
}
