/**
 * help-glossary.test.tsx — `?` 도움말 창의 [용어]·[단축키] 탭(5.0.1 F09). 용어는 기획 확정본(glossary-501.md) 18개,
 * 키 help.glossary.<키>.term/.desc — 화면 툴팁도 같은 키를 쓴다. 히트율은 5.1 이라 없다.
 */
import '../../test-support/ensure-dom';
import { describe, it, expect } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { GLOSSARY, KeyboardHelpModal } from '../KeyboardHelpModal';
import { LANGS, msg } from '../../test-support/locales';

const ALL = GLOSSARY.flatMap((g) => g.terms);

describe('도움말 창 탭', () => {
  it('[용어]가 먼저 열리고 [단축키] 패널은 숨겨 둔다 — 두 패널 모두 마크업에 있다', () => {
    const html = renderToStaticMarkup(<KeyboardHelpModal open onClose={() => {}} />);
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*data-help-tab="glossary"/);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*data-help-tab="keys"/);
    expect(html).toMatch(/role="tabpanel"[^>]*data-help-panel="keys"[^>]*hidden/);
    expect(html).toMatch(/role="tabpanel"[^>]*data-help-panel="glossary"(?![^>]*hidden)/);
  });

  it('용어 18개를 세 묶음(사용량과 한도·문서 건강·저장과 가리기)으로, 히트율은 없다', () => {
    expect(GLOSSARY.map((g) => g.section)).toEqual(['usage', 'docs', 'storage']);
    expect(ALL).toHaveLength(18);
    expect(ALL).not.toContain('hit-rate');
    const html = renderToStaticMarkup(<KeyboardHelpModal open onClose={() => {}} />);
    for (const s of ['usage', 'docs', 'storage']) expect(html).toContain(`ui:help.glossary.section.${s}`);
    for (const k of ALL) {
      expect(html).toContain(`ui:help.glossary.${k}.term`);
      expect(html).toContain(`ui:help.glossary.${k}.desc`);
    }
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

  it('4개 언어에 모든 용어·묶음 이름이 있고 줄표·가운데점이 없다, 보관 기간은 서버 일수를 받는다', () => {
    const keys = ['help.title', 'help.tab.glossary', 'help.tab.keys',
      ...GLOSSARY.map((g) => `help.glossary.section.${g.section}`),
      ...ALL.flatMap((k) => [`help.glossary.${k}.term`, `help.glossary.${k}.desc`])];
    for (const lang of LANGS) {
      for (const k of keys) {
        const v = msg(lang, `ui:${k}`);
        expect(v, `${lang} ${k}`).toBeTruthy();
        expect(v, `${lang} ${k}`).not.toMatch(/·|—/);
      }
      expect(msg(lang, 'ui:help.glossary.retention.desc')).toContain('{{days}}');
      expect(msg(lang, 'ui:help.glossary.retention.desc')).toContain('{{summaryDays}}');
    }
  });
});
