/**
 * 빈 DB 문서 건강 대조(디자이너 4, 중간 대장 msg_a0a420a04d26) 3건 — 5.0.0 경미.
 *  DE1 카탈로그 빈 문구: 줄표로 둘을 한 줄에 → 첫 줄 "아직 없습니다" + 둘째 줄 흐린 안내(4개 언어).
 *  DE2 문서가 0개인데 연계 흐름 절이 제목·설명·빈 상자로 나옴 → 숨김.
 *  DE3 요약 칩이 0 인데도 노랑·빨강 테두리 → 값이 0 이면 중립(색은 할 일 있을 때만).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MetaDocsCatalog } from '../../meta-docs/MetaDocsCatalog';
import { DocsHealthFlowSection } from '../flow/DocsHealthFlowSection';
import { MetaDocsSummaryCards } from '../../meta-docs/MetaDocsSummaryCards';
import { LANGS, msg } from '../../../test-support/locales';

describe('DE1 카탈로그 빈 문구', () => {
  it('첫 줄과 흐린 둘째 줄로 나눠 그린다', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows: [] }));
    expect(html).toContain('ui:meta-docs-view.empty-global-title');
    expect(html).toContain('class="state-empty-hint">ui:meta-docs-view.empty-global-hint');
  });
  it('4개 언어 — 첫 줄에 줄표·SessionStart 가 없고 둘째 줄이 있다', () => {
    expect(msg('ko', 'meta-docs-view.empty-global-title')).toBe('메타 문서가 아직 없습니다');
    expect(msg('ko', 'meta-docs-view.empty-global-hint')).toBe('새 세션을 시작하면 자동으로 읽어 옵니다');
    for (const lang of LANGS) {
      expect(msg(lang, 'meta-docs-view.empty-global-title'), lang).not.toMatch(/[—–]|SessionStart/);
      expect(msg(lang, 'meta-docs-view.empty-global-hint'), lang).toBeTruthy();
    }
  });
});

describe('DE2 문서가 0개면 연계 흐름 절을 숨긴다', () => {
  it('docCount 0 이면 아무것도 그리지 않고, 1 이상이면 그린다', () => {
    expect(renderToStaticMarkup(createElement(DocsHealthFlowSection, { activeRow: null, docCount: 0 }))).toBe('');
    expect(renderToStaticMarkup(createElement(DocsHealthFlowSection, { activeRow: null, docCount: 3 }))).toContain('<section');
  });
});

describe('DE3 요약 칩 0 은 중립', () => {
  // 등록 문서 없이 미등록 호출 2개 — 사용 0·미사용 0·미등록 2
  const rows = [
    { id: null, type: 'skill', name: 'ghost-a', invocations: 1 },
    { id: null, type: 'skill', name: 'ghost-b', invocations: 2 },
  ] as never;
  it('값이 0 인 칩에 is-zero, 0 이 아니면 없음', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsSummaryCards, { rows, onSelectDisplay: () => {} }));
    expect(html).toMatch(/meta-docs-summary-card--unused is-zero/);
    expect(html).not.toMatch(/meta-docs-summary-card--orphan is-zero/);
  });
  it('is-zero 칩은 테두리·배경·숫자 색을 중립으로(CSS)', () => {
    const cssText = readFileSync(join(__dirname, '../../../../assets/css/meta-docs.css'), 'utf8');
    const rule = cssText.match(/\.meta-docs-summary-card\.is-zero\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/border-color:\s*var\(--border\)/);
    expect(cssText).toMatch(/\.meta-docs-summary-card\.is-zero \.meta-docs-summary-card-value\s*\{[^}]*color:\s*var\(--text-2\)/);
  });
});
