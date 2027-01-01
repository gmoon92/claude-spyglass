/**
 * 5.0.1 문서 건강 대조 #2·#4(디자이너 3 msg_8a513b29f83f, 중간 대장 msg_9c5a8b127f32).
 *  #2 문서 표 칸을 시안대로 — 문서(종류 아이콘 · 이름 · 중립 종류 글자) · 불린 턴 · 규칙 놓침 · 실패 · 최근 적용 · 실제 모델.
 *     시안의 중단 칸은 5.0.1 기획 결정(DH-3 A, main ce4c58b6)으로 숨겼다.
 *     경로·토큰은 상세 패널 '문서 정보'로. 종류 알약 색 없앰, 미등록 줄은 노란 배경 없이 점만, '· 미사용' 꼬리 없음,
 *     빈 값·0 은 모두 '—', 날짜는 상세 패널과 같은 '월 일 시:분'.
 *  #4 스크롤하면 sticky 표 머리가 sticky 필터 띠 밑에 깔렸다 → 필터 띠를 sticky 에서 빼고 표 머리를 top 0 에.
 * 살릴 것: 빌트인 행(id 없음) 기본 커서·툴팁(7baa003e).
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { MetaDocsCatalog } from '../MetaDocsCatalog';
import type { MetaDocRow } from '../meta-docs-sort';
import type { DocHealthRow } from '../../../lib/docs-health-api';
import { fmtDayTime } from '../../../lib/formatters';
import { parseDocsHealth } from '../../../lib/docs-health-api';
import { mergedData } from '../../../test-support/docs-health-fixture';
import { DocsHealthDetail } from '../../docs-health/DocsHealthDetail';
import { LANGS, msg } from '../../../test-support/locales';

// 판정 사례를 주지 않는 서버(404) — 5.0 판정 칸을 그린다. 응답 전에는 본문이 스켈레톤이다(docs-health-frame.test).
vi.mock('../../docs-health/judge/use-doc-cases', () => ({
  useDocCases: () => ({ status: 'unavailable', data: null, done: null, failed: false, busy: false, judge: () => {}, undo: () => {}, reload: () => {}, revision: 0 }),
}));

const T = new Date(2026, 10, 24, 23, 18).getTime();
const rows: MetaDocRow[] = [
  { id: 1, type: 'skill', name: 'commit', source: 'projectSettings', source_root: '/p', file_path: '/p/c.md', invocations: 9, failures: 2, last_used_at: T, total_tokens: 1200 },
  { id: 2, type: 'agent', name: 'helper', source: 'projectSettings', source_root: '/p', file_path: '/p/h.md', invocations: 3, last_used_at: T, total_tokens: 10 },
  { id: 3, type: 'skill', name: 'idle', source: 'projectSettings', source_root: '/p', file_path: '/p/i.md', invocations: 0, last_used_at: null, total_tokens: 0 },
  { id: null, type: 'skill', name: 'ghost-x', invocations: 2, last_used_at: T, total_tokens: 5 },
  { id: null, type: 'agent', name: 'Explore', invocations: 4, last_used_at: T, total_tokens: 5 },
] as never;
const healthDocs = [
  { id: 1, kind: 'skill', name: 'commit', locations: [], turns: 7, failures: 2, interrupts: 1, rule: { called_turns: 7, manual_turns: 3, held_turns: 0, hit_rate: 0.7, broad: false } },
  { id: 2, kind: 'agent', name: 'helper', locations: [], turns: 3, failures: 0, interrupts: 0, rule: null },
  { id: 3, kind: 'skill', name: 'idle', locations: [], turns: 0, failures: 0, interrupts: 0, rule: { called_turns: 0, manual_turns: 0, held_turns: 0, hit_rate: null, broad: false } },
] as unknown as DocHealthRow[];
const agentModels = new Map([['helper', [{ model: 'claude-haiku-5-5', runs: 3 }]]]) as never;

const render = (props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, healthDocs, agentModels, ...props }));
const rowOf = (html: string, name: string): string => html.split('<tr').find((tr) => tr.includes(`data-name="${name}"`)) ?? '';
const cells = (html: string, name: string): string[] => rowOf(html, name).split('<td').slice(1);
const text = (cell: string): string => cell.replace(/^[^>]*>/, '').replace(/<[^>]+>/g, '').trim();
const css = readFileSync(join(__dirname, '../../../../assets/css/meta-docs.css'), 'utf8');

describe('#2 문서 표 칸', () => {
  it('머리 8칸: 문서·제때 불림(5.1)·불린 턴·규칙 놓침·실패·중단·최근 적용·실제 모델(중단은 5.1 K12)', () => {
    const html = render();
    const heads = [...html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => (m[1].match(/ui:[\w.-]+/) ?? [''])[0]);
    expect(heads).toEqual([
      'ui:docs-health.catalog.col-doc',
      'ui:docs-health.judge.rate.label',
      'ui:docs-health.catalog.col-turns',
      'ui:docs-health.catalog.col-misses',
      'ui:docs-health.catalog.col-failures',
      'ui:docs-health.catalog.col-interrupts',
      'ui:meta-docs-view.col-last-used',
      'ui:docs-health.catalog.col-model',
    ]);
    expect(html).not.toContain('meta-doc-col-source');
    expect(html).not.toContain('meta-doc-col-tokens');
    expect(cells(html, 'commit')).toHaveLength(8);
  });

  it('문서 칸 = 이름 + 중립 종류 글자(색 알약 없음)', () => {
    const html = render();
    const doc = cells(html, 'commit')[0];
    expect(doc).toContain('class="meta-doc-name" data-tip="commit">commit<');
    expect(doc).toContain('class="meta-doc-kind">ui:docs-health.kind.skill<');
    expect(html).not.toMatch(/tool-chip-(skill|agent)|meta-doc-type-/);
  });

  it('숫자 칸: 불린 턴은 문서 건강의 턴, 실패는 따로 칸, 0·빈 값은 — (중단의 실제 0 만 흐린 0, 5.1 K12)', () => {
    const html = render();
    expect(cells(html, 'commit').slice(2, 6).map(text)).toEqual(['7', '3', '2', '1']);
    expect(cells(html, 'idle').slice(2, 8).map(text)).toEqual(['—', '—', '—', '0', '—', '—']);
    // 규칙 없는 문서·문서 건강 못 읽음도 같은 —('-' 섞임 없음)
    expect(text(cells(html, 'helper')[3])).toBe('—');
    expect(render({ healthDocs: null })).not.toMatch(/>-</);
  });

  it('문서 칸 이름 앞에 16px 종류 아이콘(시안 icons.svg skill·agent·terminal, ops #5 와 나눔)', () => {
    const html = render();
    expect(cells(html, 'commit')[0]).toMatch(/<svg class="icon meta-doc-kind-icon"[^>]*aria-hidden="true"/);
    expect(cells(html, 'helper')[0]).toContain('<rect x="4.5" y="8" width="15" height="11" rx="3">');
    expect(css).toMatch(/\.meta-doc-kind-icon\s*\{[^}]*width:\s*16px[^}]*height:\s*16px/);
  });

  it("'· 미사용' 꼬리 없음", () => {
    expect(css).not.toMatch(/content:\s*' · (unused|미사용|未使用)'/);
  });

  it('최근 적용은 상세 패널과 같은 형식(월 일 시:분)', () => {
    expect(text(cells(render(), 'commit')[6])).toBe(fmtDayTime(T));
    expect(fmtDayTime(T)).not.toMatch(/^\d{4}-/);
  });

  it('실제 모델 칸: 에이전트는 모델 칩, 스킬은 — (이름 옆에는 칩 없음)', () => {
    const html = render();
    expect(cells(html, 'helper')[7]).toContain('model-chip');
    expect(cells(html, 'helper')[0]).not.toContain('model-chip');
    expect(text(cells(html, 'commit')[7])).toBe('—');
  });

  it('미등록 줄은 점만 — 노란 배경·왼쪽 굵은 테두리 없음, 미등록 표지는 종류 글자 옆', () => {
    const html = render();
    const doc = cells(html, 'ghost-x')[0];
    expect(doc).toContain('meta-doc-orphan-dot');
    expect(doc).toContain('ui:meta-docs-view.orphan-path-label');
    const orphanRules = [...css.matchAll(/\.meta-doc-row\.meta-doc-orphan[^{]*\{([^}]*)\}/g)].map((m) => m[1]).join('');
    expect(orphanRules).not.toMatch(/background|border-left/);
  });

  it('빌트인 행은 그대로 누를 수 없음(기본 커서·툴팁, 7baa003e)', () => {
    const row = rowOf(render({ onRowClick: () => {} }), 'Explore');
    expect(row).toMatch(/class="[^"]*is-static/);
    expect(row).toContain('ui:meta-docs-view.no-detail-tip');
    expect(cells(render(), 'Explore')[0]).toContain('ui:meta-docs-view.external-path-label');
  });

  it('새 키 4개 언어', () => {
    for (const lang of LANGS) {
      for (const k of ['col-doc', 'col-turns', 'col-failures', 'col-model', 'col-turns-tip', 'col-model-tip']) {
        expect(msg(lang, `docs-health.catalog.${k}`), `${lang} ${k}`).toBeTruthy();
      }
      expect(msg(lang, 'docs-health.detail.facts.path'), lang).toBeTruthy();
      expect(msg(lang, 'docs-health.detail.facts.tokens'), lang).toBeTruthy();
    }
  });
});

describe('#2 경로·토큰은 상세 패널 문서 정보로', () => {
  it('문서 정보에 경로(가리기)·토큰 줄', () => {
    const d = parseDocsHealth(mergedData())!;
    const h = renderToStaticMarkup(createElement(MemoryRouter, null,
      createElement(DocsHealthDetail, { dateRange: {}, data: d, docId: 11, onClose: () => {}, onOpenDoc: () => {}, tokens: { total: 1200, agentRun: null } })));
    const facts = h.slice(h.indexOf('dhd-facts'));
    expect(facts).toContain('ui:docs-health.detail.facts.path');
    expect(facts).toMatch(/privacy|dh-mask|data-privacy/i);
    expect(facts).toContain('ui:docs-health.detail.facts.tokens');
    expect(facts).toContain('1.2k');
  });
});

describe('D2 누를 수 있는 행은 행 전체가 손가락(디자이너 4 msg_947b15f1554d)', () => {
  it('누를 수 있는 행 안의 툴팁 요소도 행 커서를 물려받고, 못 누르는 행은 기본 화살표 그대로', () => {
    expect(css).toMatch(/\.meta-doc-row\.is-clickable, \.meta-doc-row\.is-clickable td \{ cursor: pointer; \}/);
    expect(css).toMatch(/\.meta-doc-row\.is-clickable \[data-tip\][^{]*\{[^}]*cursor:\s*inherit/);
    expect(css).toMatch(/\.meta-doc-row\.is-static, \.meta-doc-row\.is-static td \{ cursor: default; \}/);
  });
});

describe('#4 표 머리가 필터 띠 밑에 깔리지 않는다', () => {
  it('필터 띠는 sticky 가 아니고, 표 머리는 top 0', () => {
    const filters = css.match(/\n\.meta-docs-filters\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(filters).not.toMatch(/position:\s*sticky/);
    const th = css.match(/\.meta-docs-table thead th\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(th).toMatch(/position:\s*sticky/);
    expect(th).toMatch(/top:\s*0/);
  });
});
