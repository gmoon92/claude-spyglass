/**
 * AppRail.test.tsx — 레일(주 화면 v4 R-1·R-2, 기획자 대장 컨펌 시안 foundation.html)
 *
 * 단정:
 *  - 칸 순서: 홈 · 세션 · 문서 건강 (위) / 알림 · 가리기 · 설정 (아래). 아이콘 아래 이름 글자.
 *  - 현재 화면은 주소에서 정한다(pathToRailPage): '/'·모르는 경로 → 홈, '/sessions…' → 세션, '/docs…'(옛 '/meta-docs…') → 문서 건강,
 *    '/settings' → 설정. 4.17 에는 세션 목록 화면이 없어 '/sessions/:id' 도 세션 칸이다.
 *  - 누르면 그 화면 주소로(railPath) — 세션은 마지막으로 연 세션 상세, 없으면 '/sessions'.
 *  - 문서 건강 칸에 손볼 문서 수(값이 있을 때만), 설정 칸에 고칠 것 점 — 점은 버튼 이름에 합쳐 읽힌다.
 *  - 가리기 버튼: 이름 '가리기' / 켜지면 '가리는 중', aria-pressed.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../test-support/ensure-dom';
import { AppRail, RAIL_PAGES, pathToRailPage, railPath } from '../AppRail';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const K = 'ui:rail';

describe('pathToRailPage · railPath — 주소가 출처', () => {
  it('주소 → 레일 칸', () => {
    expect(pathToRailPage('/')).toBe('home');
    expect(pathToRailPage('/no-such')).toBe('home');
    expect(pathToRailPage('/sessions')).toBe('sessions');
    expect(pathToRailPage('/sessions/abc')).toBe('sessions');
    expect(pathToRailPage('/docs')).toBe('docs');
    expect(pathToRailPage('/docs/tools')).toBe('docs');
    expect(pathToRailPage('/meta-docs')).toBe('docs');
    expect(pathToRailPage('/settings')).toBe('settings');
  });
  it('레일 칸 → 주소, 세션은 마지막으로 연 세션', () => {
    expect(railPath('home', null)).toBe('/');
    expect(railPath('sessions', null)).toBe('/sessions');
    expect(railPath('sessions', 'a/b')).toBe('/sessions/a%2Fb');
    expect(railPath('docs', null)).toBe('/docs');
    expect(railPath('settings', null)).toBe('/settings');
  });
});

describe('AppRail — 마크업', () => {
  const render = (props: Partial<Parameters<typeof AppRail>[0]> = {}) => renderToStaticMarkup(
    <AppRail page="home" docsToFix={null} settingsAlert={false} onSelect={() => {}} onGo={() => {}} {...props} />,
  );

  it('홈·세션·문서 건강·설정 네 칸과 이름 글자, 순서는 위 셋 → 알림 → 가리기 → 설정', () => {
    const html = render();
    expect(RAIL_PAGES).toEqual(['home', 'sessions', 'docs', 'settings']);
    const order = ['data-rail-page="home"', 'data-rail-page="sessions"', 'data-rail-page="docs"', 'data-alerts-toggle', 'data-privacy-mask-toggle', 'data-rail-page="settings"']
      .map((s) => html.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const p of RAIL_PAGES) expect(html).toContain(`${K}.${p}`);
    expect(html).toContain('class="product-rail"');
  });

  it('현재 화면 칸에만 aria-current="page"', () => {
    const html = render({ page: 'docs' });
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(/<button[^>]*data-rail-page="docs"[^>]*>/.exec(html)?.[0]).toContain('aria-current="page"');
  });

  it('손볼 문서 수는 값이 있을 때만, 설정 점은 고칠 것이 있을 때만 — 점은 버튼 이름에 합친다', () => {
    expect(render()).not.toContain('rail-count');
    expect(render()).not.toContain('rail-dot');
    const html = render({ docsToFix: 4, settingsAlert: true });
    expect(html).toMatch(/class="rail-count data-num"[^>]*>4</);
    expect(html).toContain('class="rail-dot"');
    expect(html).toContain(`${K}.settings-alert-aria`);
    expect(html).toContain(`${K}.docs-count-aria`);
    // 숫자가 보이면 범위 툴팁(모든 프로젝트·최근 30일 — 본 화면과 다를 수 있음)
    expect(html).toContain('ui:docs-health.rail.scope-tip');
  });

  it('손볼 문서 0 이면 숫자를 보이지 않는다', () => {
    expect(render({ docsToFix: 0 })).not.toContain('rail-count');
  });
});

describe('AppRail — 누르기', () => {
  let container: HTMLElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
  });

  it('칸을 누르면 onSelect(그 칸)', () => {
    const calls: string[] = [];
    act(() => root.render(<AppRail page="home" docsToFix={null} settingsAlert={false} onSelect={(p) => calls.push(p)} onGo={() => {}} />));
    expect(container.querySelectorAll('[data-rail-page]')).toHaveLength(4);
    act(() => container.querySelector<HTMLElement>('[data-rail-page="docs"]')!.click());
    act(() => container.querySelector<HTMLElement>('[data-rail-page="sessions"]')!.click());
    expect(calls).toEqual(['docs', 'sessions']);
  });
});
