/**
 * app-shell.test.tsx — AppShell chrome 조립 계약 (P4-09)
 *
 * 원본: index.html 정적 chrome(.app-rail / .footer / #updateModal / #dashboardShallowWarning) +
 *   #errorBanner. P4-06 셸이 좌/우 패널만 조립한 gap(.manual-verify-p4-07 §5)을 메운다.
 *
 * 전략(app-routes.test 선례 — SSR): renderToStaticMarkup 으로 chrome 마운트 구조만 검증.
 *   useEffect 미발화 → SSE/폴링 fetch 미생성(EventSource/네트워크 안전). 배지 초기 loading 렌더.
 *   옆 메뉴 마운트 + 콘텐츠(children) 슬롯을 단정한다(확인 창·띠는 업데이트가 있을 때만).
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
  // 맨 위 줄과 레일을 옆 메뉴가 대신한다(window.test.tsx 가 메뉴를 본다).
  it('옆 메뉴 → 화면(.product-view) 순서이고, 화면 칸 안에 .main-layout 이 든다', () => {
    const html = renderShell(<div data-testid="content-slot" />);
    const at = (s: string) => html.indexOf(s);
    expect(at('class="win-side"')).toBeGreaterThan(-1);
    expect(at('class="product-view"')).toBeGreaterThan(at('class="win-side"'));
    expect(at('class="main-layout')).toBeGreaterThan(at('class="product-view"'));
  });

  it('화면은 한 칸을 통째로 쓴다', () => {
    for (const path of ['/', '/today/2027-01-01', '/docs', '/sessions', '/sessions/abc/all', '/find?q=a', '/settings']) {
      expect(renderShell(<div />, path)).toContain('class="main-layout main-layout--panes"');
    }
  });

  it('「오늘」의 그림은 처음 그릴 때부터 창 전체에 깔린다. 상세와 다른 화면은 깔지 않는다', () => {
    const spread = (path: string): boolean => renderShell(<div />, path).includes('data-spread');
    expect(spread('/')).toBe(true);
    for (const path of ['/today/2027-01-01', '/today?rest=1', '/docs', '/sessions', '/settings']) expect(spread(path)).toBe(false);
  });

  it('children(콘텐츠 슬롯)을 chrome 안에 렌더한다', () => {
    const html = renderShell(<div data-testid="content-slot">CONTENT</div>);
    expect(html).toContain('data-testid="content-slot"');
    expect(html).toContain('CONTENT');
  });

  it('업데이트가 없으면 한 줄 알림·확인 창·띠를 그리지 않는다', () => {
    const html = renderShell(<div />);
    expect(html).not.toContain('data-side-note');
    expect(html).not.toContain('update-dialog');
    expect(html).not.toContain('data-band');
  });

});
