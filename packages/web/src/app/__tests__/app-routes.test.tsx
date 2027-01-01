/**
 * app-routes.test.tsx — React Router v6 라우트→레이아웃 마운트 계약 (P4-06)
 *
 * 원본: main.js applyAppMode(:73-123, body[data-app-mode] CSS 라우팅).
 *   → 선언적 React Router v6 routes 로 전환. appMode 3종을 3 경로/3 레이아웃에 매핑.
 *
 * 검증 전략(SSR — task TDD §2):
 *   renderToStaticMarkup 은 useEffect 를 발화하지 않으므로(SSE/EventSource 미생성),
 *   "어떤 경로가 어떤 레이아웃/컨테이너를 마운트하는가"의 구조 계약만 검증한다.
 *   MemoryRouter(initialEntries) 로 진입 경로를 고정 → 마운트된 레이아웃 testid/마커로 단정.
 *
 * 레이아웃 셸은 각자 data-testid(home-main/sessions-main/meta-docs-root/settings-layout)를 노출한다(SSoT 마커).
 * 5.2 4a-1: 홈('/')과 세션('/sessions'·'/sessions/:id')은 레이아웃이 따로다.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { AppRoutes } from '../App';

// i18n 기본 t(passthrough)는 vitest.setup 가 담당 — window 만 보장(루트 bun test 대응).
beforeAll(async () => {
  const g = globalThis as unknown as { window?: object };
  g.window = g.window ?? ({} as never);
  // lazy 라우트 모듈(MetaDocs/Settings) 프리로드 — ESM 캐시 워밍. App.tsx 의 React.lazy 가 동일 모듈을
  //   import 하므로, 캐시가 데워지면 renderAt 의 flush 루프에서 즉시 resolve 된다(무거운 모듈 그래프의
  //   dynamic import 가 동기 setTimeout flush 만으로는 제때 안 끝나는 문제 회피).
  await Promise.all([import('../MetaDocsLayout'), import('../SettingsLayout')]);
});

/**
 * MemoryRouter 로 경로를 고정해 AppRoutes 를 SSR 마크업으로 렌더한다.
 *
 * lazy 라우트(MetaDocs/Settings, React.lazy) 대응: 동기 renderToStaticMarkup 1회로는 Suspense
 *   fallback(자리 표시)만 나오므로, (1) 1차 렌더로 lazy import 를 트리거하고 (2) 마이크로태스크를 flush 해
 *   React.lazy promise 를 resolve 시킨 뒤 (3) 2차 렌더로 실제 레이아웃 마크업을 얻는다.
 *   renderToStaticMarkup 은 useEffect 를 발화하지 않으므로(SSE/EventSource/폴링 미생성) 기존
 *   "효과 없는 순수 구조 검증" 계약은 그대로 유지된다(클라이언트 렌더 전환 아님).
 */
async function renderAt(path: string): Promise<string> {
  const tree: ReactElement = (
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>
  );
  // 1차 렌더로 lazy 로더(MetaDocs/Settings)를 트리거한다. suspend 중에는 자리 표시(layout-loading)만
  //   나온다 → 이를 "아직 미해결" 신호로 삼아, 사라질 때까지 flush+재렌더.
  //   browse/미지 경로(동기)는 1차에 즉시 non-empty → 루프 미진입. 모듈 그래프가 커 import resolve 가
  //   여러 tick 걸릴 수 있어 최대 20회 macrotask flush(상한 — 무한루프 가드).
  let html = renderToStaticMarkup(tree);
  for (let i = 0; i < 20 && (html.trim() === '' || html.includes('layout-loading')); i++) {
    await new Promise((resolve) => setTimeout(resolve));
    html = renderToStaticMarkup(tree);
  }
  return html;
}

describe('AppRoutes — 화면 코드를 받는 동안', () => {
  // lazy 는 한 번 풀리면 다시 기다리지 않으므로 이 파일에서 가장 먼저 돈다.
  it.each(['/docs', '/settings'])('"%s" 는 빈 화면 대신 자리 표시를 보인다', (path) => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(html).toContain('layout-loading');
    expect(html).toContain('aria-busy="true"');
  });
});

describe('AppRoutes — 경로 → 레이아웃 마운트 매핑', () => {
  it('"/" → 지금 화면', async () => {
    const html = await renderAt('/');
    expect(html).toContain('data-testid="now-screen"');
    expect(html).not.toContain('data-testid="home-main"');
  });

  it('"/usage" → 쓴 양(세션 목록·최근 요청 표 없음)', async () => {
    const html = await renderAt('/usage');
    expect(html).toContain('data-testid="home-main"');
    expect(html).toContain('data-home-primary');
    expect(html).not.toContain('data-testid="browse-sidebar"');
    expect(html).not.toContain('id="requestsBody"');
    expect(html).not.toContain('data-testid="sessions-main"');
    expect(html).not.toContain('data-testid="meta-docs-root"');
    expect(html).not.toContain('data-testid="settings-layout"');
  });

  it('"/sessions" → 세션 레이아웃(목록 + 「모든 세션」 최근 요청 표), 홈 칸 없음', async () => {
    const html = await renderAt('/sessions');
    expect(html).toContain('data-testid="sessions-main"');
    expect(html).toContain('data-testid="browse-sidebar"');
    expect(html).toContain('id="requestsBody"');
    expect(html).not.toContain('data-home-primary');
    expect(html).not.toContain('data-testid="home-main"');
  });

  it('"/sessions/:id" → 세션 레이아웃(목록 + 상세) — 첫 렌더부터 주소로 상세, 홈 칸 없음', async () => {
    const html = await renderAt('/sessions/abc');
    expect(html).toContain('data-testid="sessions-main"');
    expect(html).toContain('data-testid="browse-sidebar"');
    expect(html).toMatch(/id="detailView" class="right-view card active"/);
    expect(html).toContain('chart-mode-detail');
    expect(html).not.toContain('data-home-primary');
    expect(html).not.toContain('data-testid="meta-docs-root"');
  });

  it('옛 "/meta-docs" 는 화면을 그리지 않고 /docs 로 바꿔 보낸다(Navigate — SSR 은 빈 마크업, 이동은 browse-route-sync.test)', async () => {
    const html = await renderAt('/meta-docs');
    expect(html).not.toContain('data-testid="home-main"');
    expect(html).not.toContain('data-testid="sessions-main"');
    expect(html).not.toContain('data-testid="settings-layout"');
  });

  it('"/docs" → MetaDocsLayout 마운트(4.17 주소, 옛 /meta-docs 는 바꿔 보냄 — browse-route-sync.test)', async () => {
    const html = await renderAt('/docs');
    expect(html).toContain('data-testid="meta-docs-root"');
    expect(html).not.toContain('data-testid="home-main"');
  });

  it('"/settings" → SettingsLayout 마운트', async () => {
    const html = await renderAt('/settings');
    expect(html).toContain('data-testid="settings-layout"');
    expect(html).not.toContain('data-testid="home-main"');
  });

  it('모르는 주소 → 지금 화면', async () => {
    const html = await renderAt('/no-such-route');
    expect(html).toContain('data-testid="now-screen"');
  });
});

describe('레이아웃 마운트 계약 — 핵심 컨테이너 region', () => {
  it('홈 레이아웃은 「모델별 사용량」 카드를 마운트한다 — 요청 추이 타임라인·도넛은 없다(4b-1 K4)', async () => {
    const html = await renderAt('/usage');
    expect(html).toContain('data-home-models');
    expect(html).not.toContain('id="timelineChart"');
    expect(html).toContain('data-testid="home-main"');
  });

  it('MetaDocsLayout 은 메타 카탈로그 region 을 마운트한다', async () => {
    const html = await renderAt('/docs');
    expect(html).toContain('class="meta-docs-catalog-area"');
  });

  it('SettingsLayout 은 탭 없이 설정 한 장을 마운트한다', async () => {
    const html = await renderAt('/settings');
    expect(html).toContain('data-testid="settings-sheet"');
    expect(html).not.toContain('data-testid="settings-nav"');
    expect(html).not.toContain('data-settings-tab=');
  });
});
