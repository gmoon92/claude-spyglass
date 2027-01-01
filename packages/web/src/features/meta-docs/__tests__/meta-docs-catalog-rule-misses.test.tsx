/**
 * 카탈로그 "규칙 놓침" 열 — 시안 docs-health.html 문서 표(문서·불린 턴·규칙 놓침·실패·중단·최근 적용·실제 모델).
 *
 * 데이터: /api/docs-health 의 overview.docs[].rule(문서 id 로 찾음, 카탈로그 행 id = overview.docs[].id).
 *  - 규칙이 있으면 manual_turns(손으로 한 사람 턴). 넓은 규칙이면 BroadRuleTag.
 *  - 규칙 없는 문서는 흐린 '-' 와 툴팁 "규칙 없음". 문서 건강을 아직 못 읽었으면 '-' 만(카탈로그는 막지 않음).
 *  - 정렬 키 rule_misses — 규칙 없는 행은 뒤로.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MetaDocsCatalog } from '../MetaDocsCatalog';
import { applySort, type MetaDocRow } from '../meta-docs-sort';
import type { DocHealthRow } from '../../../lib/docs-health-api';

const rows: MetaDocRow[] = [
  { id: 1, type: 'skill', name: 'commit', source: 'projectSettings', source_root: '/p', file_path: '/p/c.md', invocations: 5, last_used_at: 1, total_tokens: 10 },
  { id: 2, type: 'skill', name: 'notify', source: 'projectSettings', source_root: '/p', file_path: '/p/n.md', invocations: 9, last_used_at: 1, total_tokens: 10 },
  { id: 3, type: 'agent', name: 'helper', source: 'projectSettings', source_root: '/p', file_path: '/p/h.md', invocations: 1, last_used_at: 1, total_tokens: 10 },
] as never;
const rule = (manual: number, broad = false) => ({ called_turns: 1, manual_turns: manual, held_turns: 0, hit_rate: 0.5, broad });
const healthDocs = [
  { id: 1, kind: 'skill', name: 'commit', locations: [], rule: rule(3) },
  { id: 2, kind: 'skill', name: 'notify', locations: [], rule: rule(7, true) },
  { id: 3, kind: 'agent', name: 'helper', locations: [], rule: null },
] as unknown as DocHealthRow[];

const cellOf = (html: string, name: string): string => {
  const row = html.split('<tr').find((tr) => tr.includes(`data-name="${name}"`)) ?? '';
  const tds = row.split('<td');
  return tds[4] ?? ''; // [0] 행 앞, 문서·제때 불림·불린 턴 다음 = 규칙 놓침(5.0.1 대조 #2, 5.1 제때 불림 열)
};

describe('MetaDocsCatalog — 규칙 놓침 열', () => {
  it('열 머리를 불린 턴 다음에 두고, 규칙이 있으면 손으로 한 턴 수를 보인다', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, healthDocs }));
    const heads = [...html.matchAll(/data-meta-sort="([^"]+)"/g)].map((m) => m[1]);
    expect(heads.slice(1, 3)).toEqual(['turns', 'rule_misses']);
    expect(cellOf(html, 'commit')).toContain('>3<');
  });

  it('프로젝트로 좁혀 행 번호가 그 위치의 번호로 바뀌어도 같은 문서의 값을 보인다', () => {
    const docs = [{ ...healthDocs[0]!, locations: [{ id: 91 }] }] as unknown as DocHealthRow[];
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows: [{ ...rows[0]!, id: 91 }], healthDocs: docs }));
    expect(cellOf(html, 'commit')).toContain('>3<');
  });

  it('넓은 규칙이면 숫자 옆에 넓은 규칙 꼬리표', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, healthDocs }));
    expect(cellOf(html, 'notify')).toContain('>7<');
    expect(cellOf(html, 'notify')).toContain('ui:docs-health.broad.label');
  });

  it('규칙 없는 문서는 흐린 — 와 "규칙 없음" 툴팁(5.0.1 대조 #2: 빈 값은 — 하나)', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, healthDocs }));
    expect(cellOf(html, 'helper')).toContain('ui:docs-health.catalog.no-rule');
    expect(cellOf(html, 'helper')).toContain('>—<');
  });

  it('문서 건강을 아직 못 읽었으면 — 만(툴팁 없음)', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, healthDocs: null }));
    expect(cellOf(html, 'commit')).toContain('>—<');
    expect(cellOf(html, 'commit')).not.toContain('no-rule');
  });
});

describe('applySort — rule_misses', () => {
  it('놓침 많은 순, 규칙 없는 행(null)은 뒤', () => {
    const withMisses = rows.map((r) => ({ ...r, rule_misses: r.id === 1 ? 3 : r.id === 2 ? 7 : null }));
    expect(applySort(withMisses, 'rule_misses', 'desc').map((r) => r.name)).toEqual(['notify', 'commit', 'helper']);
    expect(applySort(withMisses, 'rule_misses', 'asc').map((r) => r.name)).toEqual(['commit', 'notify', 'helper']);
  });
});
