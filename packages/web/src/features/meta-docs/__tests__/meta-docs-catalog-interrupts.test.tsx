/**
 * 카탈로그 "중단" 열(5.0.1 DH-3) — 시안 docs-health.html 문서 표(문서·불린 턴·규칙 놓침·실패·중단·최근 적용·실제 모델).
 * + 기획 확인 #4: 호출 열 이름은 '호출(번)' — 표의 다른 수(턴)와 단위를 가른다.
 *
 * 데이터: /api/docs-health 의 overview.docs[].interrupts(문서 id 로 찾음). 문서 건강을 아직 못 읽었으면 '-'.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MetaDocsCatalog } from '../MetaDocsCatalog';
import { applySort, type MetaDocRow } from '../meta-docs-sort';
import type { DocHealthRow } from '../../../lib/docs-health-api';
import { loadLocale } from '../../../test-support/locales';

const rows: MetaDocRow[] = [
  { id: 1, type: 'skill', name: 'commit', source: 'projectSettings', source_root: '/p', file_path: '/p/c.md', invocations: 5, last_used_at: 1, total_tokens: 10 },
  { id: 2, type: 'agent', name: 'helper', source: 'projectSettings', source_root: '/p', file_path: '/p/h.md', invocations: 1, last_used_at: 1, total_tokens: 10 },
] as never;
const healthDocs = [
  { id: 1, kind: 'skill', name: 'commit', interrupts: 2, rule: null },
  { id: 2, kind: 'agent', name: 'helper', interrupts: 0, rule: null },
] as unknown as DocHealthRow[];

const cellOf = (html: string, name: string, col: number): string => {
  const row = html.split('<tr').find((tr) => tr.includes(`data-name="${name}"`)) ?? '';
  return row.split('<td')[col] ?? '';
};

describe('MetaDocsCatalog — 중단 열', () => {
  it('규칙 놓침 다음에 중단 열, 문서 건강의 중단 수를 보인다(0 은 흐리게)', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, healthDocs }));
    const heads = [...html.matchAll(/data-meta-sort="([^"]+)"/g)].map((m) => m[1]);
    expect(heads.slice(3, 6)).toEqual(['invocations', 'rule_misses', 'interrupts']);
    expect(html).toContain('ui:docs-health.catalog.col-interrupts');
    expect(cellOf(html, 'commit', 6)).toContain('>2<');
    expect(cellOf(html, 'helper', 6)).toMatch(/meta-doc-na[^>]*>0</);
  });

  it('문서 건강을 아직 못 읽었으면 -', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, healthDocs: null }));
    expect(cellOf(html, 'commit', 6)).toContain('>-<');
  });

  it('중단 많은 순으로 정렬한다(값 없는 행은 뒤)', () => {
    const r = [
      { name: 'a', interrupts: 1 }, { name: 'b', interrupts: null }, { name: 'c', interrupts: 5 },
    ] as unknown as MetaDocRow[];
    expect(applySort(r, 'interrupts', 'desc').map((x) => x.name)).toEqual(['c', 'a', 'b']);
  });

  it("기획 확인 #4: 호출 열 이름은 '호출(번)' 꼴(4개 언어 모두 단위가 붙는다)", () => {
    expect(loadLocale('ko', 'ui')['meta-docs-view.col-invocations']).toBe('호출(번)');
    for (const lang of ['en', 'ja', 'zh'] as const) {
      expect(loadLocale(lang, 'ui')['meta-docs-view.col-invocations']).toMatch(/\(.+\)/);
    }
  });
});
