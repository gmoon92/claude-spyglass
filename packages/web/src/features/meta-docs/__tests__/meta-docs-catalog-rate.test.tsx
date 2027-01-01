/**
 * 카탈로그 "제때 불림" 열(5.1 기획 결정 msg_2c00e0521ec3, 이름은 용어 결정 msg_e1730bddb790) — "문서" 바로 다음 첫 숫자 열.
 *
 * 데이터: /api/docs-health overview.docs[].rate(서버 K1 — called·rule_miss·judged_miss·recall_miss·denominator). 웹은 계산하지 않고
 *   분모로 표기만 고른다(K5): 0 '사례 없음', 1~9 '사례 n/10', 10 이상 %. 색 없음(K10).
 *  - K2 직접 부르는 문서(auto_invocable=false, 명령 포함)는 '직접 부름'.
 *  - 부르는 문서가 아닌 행(CLAUDE.md·rules)은 '—' + 툴팁.
 *  - rate 가 없는 옛 서버·문서 건강을 아직 못 읽음은 '—'.
 *  - 열 이름·툴팁은 패널 칸과 같은 키(제때 불림, 기획 용어 결정). 옛 이름(미등록) 행은 — + 툴팁.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MetaDocsCatalog } from '../MetaDocsCatalog';
import type { MetaDocRow } from '../meta-docs-sort';
import type { DocHealthRow } from '../../../lib/docs-health-api';

const row = (id: number, type: string, name: string) => ({
  id, type, name, source: 'projectSettings', source_root: '/p', file_path: `/p/${name}.md`, invocations: 1, last_used_at: 1, total_tokens: 10,
});
const rows: MetaDocRow[] = [
  row(1, 'skill', 'push'), row(2, 'skill', 'notify'), row(3, 'skill', 'quiet'), row(4, 'agent', 'helper'),
  row(5, 'command', 'deploy'), row(6, 'skill', 'oldsrv'), row(7, 'claude-md', 'CLAUDE.md'),
  { ...row(0, 'skill', 'renamed'), id: null },
] as never;
const rate = (called: number, denominator: number) => ({ called, rule_miss: denominator - called, judged_miss: 0, recall_miss: 0, denominator });
const healthDocs = [
  { id: 1, kind: 'skill', name: 'push', locations: [], rule: null, auto_invocable: true, rate: rate(9, 13) },
  { id: 2, kind: 'skill', name: 'notify', locations: [], rule: null, auto_invocable: true, rate: rate(3, 5) },
  { id: 3, kind: 'skill', name: 'quiet', locations: [], rule: null, auto_invocable: true, rate: rate(0, 0) },
  { id: 4, kind: 'agent', name: 'helper', locations: [], rule: null, auto_invocable: false, rate: rate(0, 0) },
  { id: 5, kind: 'command', name: 'deploy', locations: [], rule: null, auto_invocable: null, rate: rate(0, 0) },
  { id: 6, kind: 'skill', name: 'oldsrv', locations: [], rule: null, auto_invocable: true, rate: null },
  { id: 7, kind: 'claude-md', name: 'CLAUDE.md', locations: [], rule: null, auto_invocable: null, rate: null },
] as unknown as DocHealthRow[];

const cellOf = (html: string, name: string): string => {
  const tr = html.split('<tr').find((x) => x.includes(`data-name="${name}"`)) ?? '';
  return tr.split('<td')[2] ?? ''; // [0] 행 앞, [1] 문서, [2] 제때 불림
};
const html = (docs: DocHealthRow[] | null = healthDocs) => renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, healthDocs: docs }));

describe('MetaDocsCatalog — 제때 불림 열', () => {
  it('열 머리는 문서 바로 다음, 툴팁은 용어집 문장', () => {
    const h = html();
    const heads = [...h.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[0]);
    expect(heads[1]).toContain('ui:docs-health.judge.rate.label');
    expect(heads[1]).toContain('ui:docs-health.judge.rate.label-tip');
  });

  it('K5: 분모 10 이상 %, 1~9 사례 n/10, 0 사례 없음 — 색 없음', () => {
    const h = html();
    expect(cellOf(h, 'push')).toContain('data-ratio="rate"');
    expect(cellOf(h, 'push')).toContain('>69<');
    expect(cellOf(h, 'notify')).toContain('data-ratio="count"');
    expect(cellOf(h, 'quiet')).toContain('data-ratio="empty"');
    expect(cellOf(h, 'push')).not.toMatch(/warn|danger|good/);
  });

  it('K2 직접 부르는 문서·명령은 직접 부름', () => {
    const h = html();
    expect(cellOf(h, 'helper')).toContain('ui:docs-health.catalog.rate-manual');
    expect(cellOf(h, 'deploy')).toContain('ui:docs-health.catalog.rate-manual');
  });

  it('부르는 문서가 아닌 행은 — + 툴팁, 옛 서버(rate 없음)·못 읽음은 — 만', () => {
    const h = html();
    expect(cellOf(h, 'CLAUDE.md')).toContain('>—<');
    expect(cellOf(h, 'CLAUDE.md')).toContain('ui:docs-health.catalog.rate-not-callable');
    expect(cellOf(h, 'oldsrv')).toContain('>—<');
    expect(cellOf(h, 'oldsrv')).not.toContain('rate-not-callable');
    expect(cellOf(html(null), 'push')).toContain('>—<');
  });

  it('옛 이름(미등록 호출) 행은 — + "등록된 문서가 없어 세지 않습니다."', () => {
    const c = cellOf(html(), 'renamed');
    expect(c).toContain('>—<');
    expect(c).toContain('ui:docs-health.catalog.rate-unregistered');
  });
});
