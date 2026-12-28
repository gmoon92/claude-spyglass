/**
 * app-shell.test.tsx — AppShell chrome 조립 계약 (P4-09)
 *
 * 원본: index.html 정적 chrome(.app-rail / .footer / #updateModal / #dashboardShallowWarning) +
 *   #errorBanner. P4-06 셸이 좌/우 패널만 조립한 gap(.manual-verify-p4-07 §5)을 메운다.
 *
 * 전략(app-routes.test 선례 — SSR): renderToStaticMarkup 으로 chrome 마운트 구조만 검증.
 *   useEffect 미발화 → SSE/폴링 fetch 미생성(EventSource/네트워크 안전). 배지 초기 loading 렌더.
 *   AppRail/Footer/UpdateBadge 마운트 + 콘텐츠(children) 슬롯을 단정한다(확인 창·띠는 업데이트가 있을 때만).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { AppShell } from '../AppShell';

// i18n 기본 t(passthrough)는 vitest.setup 가 담당 — window 만 보장(루트 bun test 대응).
beforeAll(() => {
  const g = globalThis as unknown as { window?: object };
  g.window = g.window ?? ({} as never);
});
afterAll(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

function renderShell(children: ReactElement, path = '/'): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <AppShell>{children}</AppShell>
    </MemoryRouter>,
  );
}

describe('AppShell — chrome 마운트', () => {
  it('주 화면 v4 틀 — 상단 줄(.app-status, 가로 전체) → 레일(.product-rail 네 칸) → 화면(.product-view) 순서', () => {
    const html = renderShell(<div data-testid="content-slot" />);
    const at = (s: string) => html.indexOf(s);
    expect(at('class="app-status"')).toBeGreaterThan(-1);
    expect(at('class="product-rail"')).toBeGreaterThan(at('class="app-status"'));
    expect(at('class="product-view"')).toBeGreaterThan(at('class="product-rail"'));
    for (const page of ['home', 'sessions', 'docs', 'settings']) {
      expect(html).toContain(`data-rail-page="${page}"`);
    }
    // 화면 칸 안에 기존 레이아웃 그리드(.main-layout)가 들어간다 — 레일 열 없이.
    expect(at('class="main-layout')).toBeGreaterThan(at('class="product-view"'));
  });

  it('홈은 왼쪽 패널이 없어 .main-layout 이 한 칸(main-layout--single)이고 접기 단추가 없다 — 세션 화면은 두 칸·접기 단추(5.2 4a-1)', () => {
    const home = renderShell(<div />, '/');
    expect(home).toContain('class="main-layout main-layout--single"');
    expect(home).not.toContain('id="btnPanelCollapse"');
    for (const path of ['/sessions', '/sessions/abc']) {
      const html = renderShell(<div />, path);
      expect(html).toContain('class="main-layout main-layout--sessions"');
      expect(html).toContain('id="btnPanelCollapse"');
    }
  });

  it('상단 줄에 제품 이름과 도움말 단추 — 꼬리말(.footer)은 없다(도움말은 상단 줄로)', () => {
    const html = renderShell(<div />);
    expect(html).toContain('class="product"');
    expect(html).toContain('data-top-help');
    expect(html).not.toContain('class="footer"');
  });

  it('children(콘텐츠 슬롯)을 chrome 안에 렌더한다', () => {
    const html = renderShell(<div data-testid="content-slot">CONTENT</div>);
    expect(html).toContain('data-testid="content-slot"');
    expect(html).toContain('CONTENT');
  });

  it('업데이트가 없으면 상단 줄 업데이트 배지·확인 창·띠를 그리지 않는다(배지는 상단 줄 한 곳 — 사이드바 배지 없음)', () => {
    const html = renderShell(<div />);
    expect(html).not.toContain('data-top-update'); // state none → 배지 없음.
    expect(html).not.toContain('update-badge');
    expect(html).not.toContain('update-dialog');
    expect(html).not.toContain('data-band');
  });

  it('연결 정상 초기 상태 → ErrorBanner 미렌더(SSE onError 전)', () => {
    const html = renderShell(<div />);
    expect(html).not.toContain('error-banner');
  });

  it('레일 현재 칸은 주소를 따른다(/settings → 설정, /sessions/x → 세션)', () => {
    const settings = renderShell(<div />, '/settings');
    expect(/<button[^>]*data-rail-page="settings"[^>]*>/.exec(settings)?.[0]).toContain('aria-current="page"');
    const session = renderShell(<div />, '/sessions/abc');
    expect(/<button[^>]*data-rail-page="sessions"[^>]*>/.exec(session)?.[0]).toContain('aria-current="page"');
  });
});
