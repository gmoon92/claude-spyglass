/**
 * 문서 표 "중단" 열 — 5.1 K12 로 다시 보인다(5.0.1 DH-3 A 로 숨겼던 열).
 * + 기획 확인 #4: 숫자 칸 이름에 단위를 밝힌다(5.0.1 대조 #2 로 첫 숫자 칸이 '불린 턴').
 *
 * 출처: 서버가 대화 본문의 중단 결과를 tool_use_id 로 Skill·Agent 호출에 잇는다. 출처가 켜지기 전 기간은 셀 수 없어
 * 서버가 interrupts 를 null 로, 시작 시각을 interrupts_since 로 준다(화면은 날짜를 계산하지 않는다).
 * 시안: docs-health.html?state=stop-before — 칸 "—"(빈 칸 기호) 흐림 + 칸 툴팁, 머리 툴팁 "중단은 {날짜}부터 셉니다.",
 * 출처 있는 기간의 실제 0 은 흐린 0(가짜 0 금지 — 빈 값 '—' 와 가른다).
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MetaDocsCatalog } from '../MetaDocsCatalog';
import { SORTABLE_KEYS, applySort, type MetaDocRow } from '../meta-docs-sort';
import type { DocHealthRow } from '../../../lib/docs-health-api';
import { loadLocale } from '../../../test-support/locales';

const rows: MetaDocRow[] = [
  { id: 1, type: 'skill', name: 'commit', source: 'projectSettings', source_root: '/p', file_path: '/p/c.md', invocations: 5, last_used_at: 1, total_tokens: 10 },
  { id: 2, type: 'agent', name: 'helper', source: 'projectSettings', source_root: '/p', file_path: '/p/h.md', invocations: 1, last_used_at: 1, total_tokens: 10 },
] as never;
const docs = (a: number | null, b: number | null) => [
  { id: 1, kind: 'skill', name: 'commit', locations: [], interrupts: a, rule: null },
  { id: 2, kind: 'agent', name: 'helper', locations: [], interrupts: b, rule: null },
] as unknown as DocHealthRow[];
const SINCE = Date.UTC(2026, 11, 2, 3);

const render = (healthDocs: DocHealthRow[] | null, interruptsSince: number | null = SINCE) =>
  renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, healthDocs, interruptsSince }));
const cellOf = (html: string, name: string, col: number): string => { // [1] 문서 [2] 제때 불림 … [6] 중단
  const row = html.split('<tr').find((tr) => tr.includes(`data-name="${name}"`)) ?? '';
  return row.split('<td')[col] ?? '';
};
const headOf = (html: string): string => html.match(/<th[^>]*data-meta-sort="interrupts"[^>]*>/)?.[0] ?? '';

describe('MetaDocsCatalog — 중단 열(5.1 K12)', () => {
  it('실패 뒤·최근 적용 앞에 열 머리가 있고 정렬할 수 있다', () => {
    const html = render(docs(2, 0));
    const heads = [...html.matchAll(/data-meta-sort="([^"]+)"/g)].map((m) => m[1]);
    expect(heads.slice(1, 6)).toEqual(['turns', 'rule_misses', 'failures', 'interrupts', 'last_used_at']);
    expect(html).toContain('meta-doc-col-interrupts');
    expect(SORTABLE_KEYS.has('interrupts')).toBe(true);
  });

  it('머리 툴팁은 출처 시작 날짜 — 서버 값이 없으면 툴팁을 달지 않는다', () => {
    expect(headOf(render(docs(2, 0)))).toContain('data-tip="ui:docs-health.interrupts.since-tip"');
    expect(headOf(render(docs(2, 0), null))).not.toContain('data-tip');
  });

  it('출처 있는 기간: 수는 그대로, 실제 0 은 흐린 0(빈 값 — 와 다르다)', () => {
    const html = render(docs(2, 0));
    expect(cellOf(html, 'commit', 6)).toMatch(/>2<\/td>$/);
    expect(cellOf(html, 'helper', 6)).toContain('<span class="meta-doc-na">0</span>');
  });

  it('고른 기간이 전부 출처 이전: 칸마다 흐린 — + 칸 툴팁, 머리 툴팁은 "앞서 비어 있음" 문장', () => {
    const html = render(docs(null, null));
    for (const name of ['commit', 'helper']) {
      expect(cellOf(html, name, 6)).toContain('<span class="meta-doc-na" data-tip="ui:docs-health.interrupts.before-tip">—</span>');
    }
    expect(headOf(html)).toContain('data-tip="ui:docs-health.interrupts.since-before-tip"');
  });

  it('문서 건강을 아직 못 읽었으면 다른 칸처럼 — 하나(툴팁 없음)', () => {
    expect(cellOf(render(null), 'commit', 5)).toContain('<span class="meta-doc-na">—</span>');
  });

  it('정렬: 셀 수 없는 행(null)은 방향과 관계없이 뒤로', () => {
    const r = [{ name: 'a', interrupts: null }, { name: 'b', interrupts: 3 }, { name: 'c', interrupts: 0 }] as MetaDocRow[];
    expect(applySort(r, 'interrupts', 'desc').map((x) => x.name)).toEqual(['b', 'c', 'a']);
    expect(applySort(r, 'interrupts', 'asc').map((x) => x.name)).toEqual(['c', 'b', 'a']);
  });

  it('4개 언어: 열 이름·칸 툴팁·머리 툴팁(날짜 자리 {{date}})', () => {
    for (const lng of ['ko', 'en', 'ja', 'zh'] as const) {
      const ui = loadLocale(lng, 'ui');
      expect(ui['docs-health.catalog.col-interrupts']).toBeTruthy();
      expect(ui['docs-health.interrupts.before-tip']).toBeTruthy();
      expect(ui['docs-health.interrupts.since-tip']).toContain('{{date}}');
      expect(ui['docs-health.interrupts.since-before-tip']).toContain('{{date}}');
    }
    const ko = loadLocale('ko', 'ui');
    expect(ko['docs-health.catalog.col-interrupts']).toBe('중단');
    expect(ko['docs-health.interrupts.before-tip']).toBe('중단을 세기 전 기간입니다.');
    expect(ko['docs-health.interrupts.since-tip']).toBe('중단은 {{date}}부터 셉니다.');
  });

  it('전부 출처 이전의 머리 툴팁은 두 줄 — 첫 줄은 걸칠 때 문장 그대로, 둘째 줄은 기간이 그 전이라는 사실 하나(4개 언어)', () => {
    for (const lng of ['ko', 'en', 'ja', 'zh'] as const) {
      const ui = loadLocale(lng, 'ui');
      const lines = String(ui['docs-health.interrupts.since-before-tip']).split('\n');
      expect(lines, lng).toHaveLength(2);
      expect(lines[0], lng).toBe(ui['docs-health.interrupts.since-tip']);
    }
    expect(loadLocale('ko', 'ui')['docs-health.interrupts.since-before-tip']).toBe('중단은 {{date}}부터 셉니다.\n고른 기간은 모두 그 전입니다.');
  });

  it('기획 확인 #4 → 5.0.1 대조 #2: 첫 숫자 칸은 불린 턴 — 4개 언어 모두 턴 단위를 이름에 밝힌다', () => {
    expect(loadLocale('ko', 'ui')['docs-health.catalog.col-turns']).toBe('불린 턴');
    expect(loadLocale('en', 'ui')['docs-health.catalog.col-turns']).toMatch(/turn/i);
    expect(loadLocale('ja', 'ui')['docs-health.catalog.col-turns']).toMatch(/ターン/);
    expect(loadLocale('zh', 'ui')['docs-health.catalog.col-turns']).toMatch(/轮/);
  });
});
