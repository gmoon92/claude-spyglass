/**
 * meta-docs-badge-filter.test.tsx — 요약 배지를 누르면 배지 숫자와 같은 행만 보이는지
 *
 * 버그: '사용' 배지(예: 10)를 누르면 display='all' 로 바뀌어 사용·미사용·미등록 호출을 모두 합친 목록(예: 83행)이
 *   보였다. 배지 숫자와 누른 뒤 보이는 행 수가 달랐다.
 * 고친 뒤: '사용' 배지 → display='used'(등록 문서 중 호출 있음). 배지 세 개 모두 "배지 숫자 = 누른 뒤 행 수".
 *   표시 필터 바에도 '사용만' 이 생겨 배지로 고른 상태가 필터 바에서도 보인다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { ensureDom } from '../../../test-support/ensure-dom';
import { MetaDocsSummaryCards } from '../MetaDocsSummaryCards';
import { MetaDocsFilterBar } from '../MetaDocsFilterBar';
import { applyDisplayFilter, computeRowCounts, type DisplayFilter, type MetaDocRow } from '../meta-docs-sort';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROWS: MetaDocRow[] = [
  { id: 1, type: 'skill', name: 'commit', invocations: 5 },
  { id: 2, type: 'skill', name: 'idle', invocations: 0 },
  { id: 3, type: 'command', name: 'cmd', invocations: 2 },
  { id: 4, type: 'agent', name: 'quiet', invocations: 0 },
  { id: null, type: 'agent', name: 'ghost-agent', invocations: 15 }, // 정의 없는 호출(빌트인 아님)
];

describe("applyDisplayFilter 'used'", () => {
  it('등록 문서 중 호출 있는 것만 — 미사용·미등록 호출 제외', () => {
    expect(applyDisplayFilter(ROWS, 'used').map((r) => r.name)).toEqual(['commit', 'cmd']);
  });
});

describe('배지 클릭 → 배지 숫자와 같은 행', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('세 배지 모두: 누른 뒤 표시 필터 결과 행 수 = 배지 숫자', () => {
    const picked: DisplayFilter[] = [];
    act(() => {
      root.render(createElement(MetaDocsSummaryCards, { rows: ROWS, onSelectDisplay: (d: DisplayFilter) => picked.push(d) }));
    });
    const cards = Array.from(host.querySelectorAll<HTMLButtonElement>('.meta-docs-summary-card'));
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      const shown = Number(card.querySelector('.meta-docs-summary-card-value')?.textContent);
      act(() => card.click());
      const display = picked[picked.length - 1];
      expect(display).toBe(card.dataset.value);
      expect(applyDisplayFilter(ROWS, display).length).toBe(shown);
    }
    expect(picked).toEqual(['used', 'unused', 'orphan']);
    expect(computeRowCounts(ROWS)).toEqual({ used: 2, unused: 2, orphan: 1 });
  });
});

describe('표시 필터 바', () => {
  it("'사용만' 버튼이 있고 display='used' 면 활성", () => {
    const html = renderToStaticMarkup(
      createElement(MetaDocsFilterBar, { type: 'all', display: 'used', includeDeleted: false }),
    );
    expect(html).toContain('ui:meta-docs-view.filter-used');
    expect(html).toMatch(/data-value="used"[^>]*class="[^"]*active|class="[^"]*active[^"]*"[^>]*data-value="used"/);
  });
});
