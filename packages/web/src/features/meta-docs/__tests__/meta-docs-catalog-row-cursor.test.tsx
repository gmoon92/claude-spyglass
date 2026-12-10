/**
 * 문서 표 행 커서·툴팁 (5.0.1 D1, 디자이너 4 A 대조 msg_0727e423a723 p-docs)
 *
 * 누를 수 있는 문서 행 위 커서가 물음표(help)였다 — 행 전체(tr)에 설명 툴팁(data-tip)이 걸려 [data-tip]{cursor:help} 가 이겼다.
 * 누를 수 있는 행은 손(pointer), 설명 툴팁은 이름 칸에만 둔다. 누를 수 없는 행(문서 파일 없음)은 기본 화살표 그대로.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MetaDocsCatalog } from '../MetaDocsCatalog';
import type { MetaDocRow } from '../meta-docs-sort';

const rows: MetaDocRow[] = [
  { id: 1, type: 'skill', name: 'commit', description: '커밋을 만든다', source: 'projectSettings', source_root: '/p', file_path: '/p/c.md', invocations: 5, last_used_at: 1, total_tokens: 10 },
  { id: null, type: 'agent', name: 'Explore', description: '빌트인 탐색', source: 'builtin', invocations: 2, last_used_at: 1, total_tokens: 10 },
] as never;
const trOf = (html: string, name: string): string => html.split('<tr').find((tr) => tr.includes(`data-name="${name}"`)) ?? '';

describe('MetaDocsCatalog — 행 커서와 설명 툴팁(D1)', () => {
  const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, onRowClick: () => {} }));
  it('행(tr)에는 설명 툴팁을 걸지 않는다', () => {
    for (const n of ['commit', 'Explore']) expect(trOf(html, n).split('>')[0]).not.toContain('data-tip');
  });
  it('설명 툴팁은 이름 칸에 — 누를 수 없는 행은 이유도 함께', () => {
    expect(trOf(html, 'commit')).toMatch(/class="meta-doc-name"[^>]*data-tip="커밋을 만든다"/);
    expect(trOf(html, 'Explore')).toMatch(/class="meta-doc-name"[^>]*data-tip="빌트인 탐색 ui:meta-docs-view\.no-detail-tip"/);
  });
  it('누를 수 있는 행에는 is-clickable, CSS 가 pointer 로 칠한다', () => {
    expect(trOf(html, 'commit').split('>')[0]).toContain('is-clickable');
    expect(trOf(html, 'Explore').split('>')[0]).not.toContain('is-clickable');
    const css = readFileSync(join(__dirname, '../../../../assets/css/meta-docs.css'), 'utf8');
    expect(css).toMatch(/\.meta-doc-row\.is-clickable[^{]*\{[^}]*cursor:\s*pointer/);
  });
});
