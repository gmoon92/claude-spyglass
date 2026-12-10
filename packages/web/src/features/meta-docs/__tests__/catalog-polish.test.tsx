/**
 * 문서 건강 카탈로그 시안 대조 3건(디자이너 3, 중간 대장 msg_73073565a06f) — 5.0.
 *  #3 1024 가로 넘침: 고정 열 합(규칙 놓침 열 포함)보다 영역이 좁은데 경로만 숨겨 토큰 열이 잘렸다(scrollWidth 745 > 691).
 *  #7 실패 숫자 빨강: 대장 결정 "실패는 중립 숫자".
 *  #9 필터 문구를 요약 띠와 같은 말로: 표시 = 전체·불림·안 불림·헛도는 호출, 타입 = 스킬·에이전트·명령(영문 하드코딩 제거).
 * 배치는 jsdom 으로 잴 수 없어 CSS 규칙을 읽어 고정한다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MetaDocsFilterBar } from '../MetaDocsFilterBar';
import { LANGS, msg } from '../../../test-support/locales';

const CSS = readFileSync(join(__dirname, '../../../../assets/css/meta-docs.css'), 'utf8');
const widthOf = (cls: string): number => Number(CSS.match(new RegExp(`\\.${cls}\\s*\\{\\s*width:\\s*(\\d+)px`))?.[1] ?? NaN);

describe('#3 좁은 카탈로그 영역', () => {
  it('경로를 숨기는 기준 = 고정 열 합 + 경로 최소 160px (규칙 놓침 열 포함)', () => {
    const fixed = ['type', 'name', 'calls', 'misses', 'last', 'tokens'].map((c) => widthOf(`meta-doc-col-${c}`));
    expect(fixed.every(Number.isFinite)).toBe(true);
    const threshold = Number(CSS.match(/@container meta-catalog \(max-width: (\d+)px\)\s*\{\s*\.meta-docs-table \.meta-doc-col-source/)?.[1]);
    expect(threshold).toBe(fixed.reduce((a, b) => a + b, 0) + 160);
  });

  it('좁을 때는 이름 열이 남는 폭에 맞춰 줄어든다(자동 너비 + 말줄임)', () => {
    const block = CSS.match(/@container meta-catalog \(max-width: \d+px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(block).toMatch(/\.meta-doc-col-name\s*\{\s*width:\s*auto/);
    expect(block).toMatch(/text-overflow:\s*ellipsis/);
  });
});

describe('#7 실패 숫자는 중립', () => {
  it('.meta-doc-failures 는 오류 색이 아니라 --text-2', () => {
    const rule = CSS.match(/\.meta-doc-failures\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).not.toContain('var(--error)');
    expect(rule).toContain('color: var(--text-2)');
  });
});

describe('#9 필터 문구', () => {
  it('타입 필터는 영문 하드코딩 대신 문서 종류 언어리소스', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsFilterBar, {
      type: 'all', display: 'all', includeDeleted: false,
      onTypeChange: () => {}, onDisplayChange: () => {}, onIncludeDeletedChange: () => {},
    } as never));
    for (const k of ['skill', 'agent', 'command']) expect(html).toContain(`ui:docs-health.kind.${k}`);
    expect(html).not.toMatch(/>(Agent|Skill|Command)</);
  });

  it('표시 필터는 요약 띠와 같은 말(4개 언어)', () => {
    expect(msg('ko', 'meta-docs-view.filter-used')).toBe('불림');
    expect(msg('ko', 'meta-docs-view.filter-unused')).toBe('안 불림');
    for (const lang of LANGS) {
      expect(msg(lang, 'meta-docs-view.filter-orphan'), lang).toBe(msg(lang, 'docs-health.strip.ghost'));
    }
  });
});
