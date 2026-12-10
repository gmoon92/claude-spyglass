/**
 * help-glossary.test.tsx — `?` 도움말 창의 [용어]·[단축키] 탭(F09). 용어 문장은 화면 툴팁과 같은 언어리소스 키를 다시 쓴다.
 *
 * 다루는 용어: 사용량(비용 무게, 계산 방식) · 컨텍스트 창(구독 한도와 다름) · 5시간·주간 구독 한도 · 캐시 적중률.
 */
import '../../test-support/ensure-dom';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { KeyboardHelpModal } from '../KeyboardHelpModal';
import { USAGE_METHOD } from '../../features/dashboard/usage-method';
import { LANGS, msg } from '../../test-support/locales';

describe('도움말 창 탭', () => {
  it('[용어]가 먼저 열리고 [단축키] 패널은 숨겨 둔다 — 두 패널 모두 마크업에 있다', () => {
    const html = renderToStaticMarkup(<KeyboardHelpModal open onClose={() => {}} />);
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*data-help-tab="glossary"/);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*data-help-tab="keys"/);
    expect(html).toMatch(/role="tabpanel"[^>]*data-help-panel="keys"[^>]*hidden/);
    expect(html).toMatch(/role="tabpanel"[^>]*data-help-panel="glossary"(?![^>]*hidden)/);
  });

  it('용어 넷은 화면 툴팁과 같은 키를 쓴다', () => {
    const html = renderToStaticMarkup(<KeyboardHelpModal open onClose={() => {}} />);
    for (const key of [
      'ui:usage-insights.label', 'ui:usage-insights.label-tip', 'ui:usage-insights.method', 'ui:usage-insights.not-billing',
      'ui:stat-tooltip.context-growth.desc',
      'ui:quota.aria', 'ui:quota.source-tip', 'ui:quota.throttled-tip',
      'ui:obs-tooltip.cache-hit.title', 'ui:obs-tooltip.cache-hit.desc',
    ]) expect(html, key).toContain(key);
    // 계산 방식 배수는 사용량 칸과 같은 출처(USAGE_METHOD).
    for (const [, factor] of USAGE_METHOD) expect(html).toContain(factor);
  });

  it('탭을 누르면 패널이 바뀐다', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => root.render(<KeyboardHelpModal open onClose={() => {}} />));
    const panel = (id: string) => container.querySelector<HTMLElement>(`[data-help-panel="${id}"]`)!;
    expect(panel('keys').hidden).toBe(true);
    act(() => { container.querySelector<HTMLButtonElement>('[data-help-tab="keys"]')!.click(); });
    expect(panel('keys').hidden).toBe(false);
    expect(panel('glossary').hidden).toBe(true);
    expect(container.querySelector('[data-help-tab="keys"]')!.getAttribute('aria-selected')).toBe('true');
    act(() => root.unmount());
    container.remove();
  });

  it('새로 더한 키(탭 이름·용어 제목·두 문장)는 4개 언어에 있고 줄표·가운데점이 없다', () => {
    for (const lang of LANGS) {
      for (const k of ['help.title', 'help.tab.glossary', 'help.tab.keys', 'help.glossary.context.title', 'help.glossary.context.vs-quota', 'help.glossary.quota.desc']) {
        const v = msg(lang, `ui:${k}`);
        expect(v, `${lang} ${k}`).toBeTruthy();
        expect(v, `${lang} ${k}`).not.toMatch(/·|—/);
      }
    }
  });
});
