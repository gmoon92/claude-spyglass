/**
 * 카탈로그 "중단" 열 — 5.0.1 DH-3 으로 넣었다가 기획 결정으로 숨겼다(셀 출처 없음, 아래).
 * + 기획 확인 #4: 숫자 칸 이름에 단위를 밝힌다(5.0.1 대조 #2 로 첫 숫자 칸이 '불린 턴').
 *
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MetaDocsCatalog } from '../MetaDocsCatalog';
import { SORTABLE_KEYS, type MetaDocRow } from '../meta-docs-sort';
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

// 5.0.1 기획 결정(msg_756bce8ad95a, DH-3 A): '중단' 열을 숨긴다. Skill·Agent 를 사용자가 멈추면 PostToolUse 가 오지 않아
// requests.tool_interrupted 로는 구조상 셀 수 없고(늘 0 — 가짜 0, E2), 다른 출처(PostToolUseFailure.is_interrupt)도 30일 0건이었다.
// 5.1 에서 대화 본문의 중단 결과를 tool_use_id 로 이어 세는 출처를 만들면 다시 보인다. 계산(overview.docs[].interrupts)은 남긴다.
describe('MetaDocsCatalog — 중단 열 숨김(5.0.1)', () => {
  it('열 머리·칸·정렬 키가 없다', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, healthDocs }));
    const heads = [...html.matchAll(/data-meta-sort="([^"]+)"/g)].map((m) => m[1]);
    expect(heads).not.toContain('interrupts');
    expect(heads.slice(1, 5)).toEqual(['turns', 'rule_misses', 'failures', 'last_used_at']);
    expect(html).not.toContain('col-interrupts');
    expect(html).not.toContain('meta-doc-col-interrupts');
  });

  it('중단 정렬 키를 받지 않는다', () => {
    expect(SORTABLE_KEYS.has('interrupts' as never)).toBe(false);
  });

  it('기획 확인 #4 → 5.0.1 대조 #2: 첫 숫자 칸은 불린 턴 — 4개 언어 모두 턴 단위를 이름에 밝힌다', () => {
    expect(loadLocale('ko', 'ui')['docs-health.catalog.col-turns']).toBe('불린 턴');
    expect(loadLocale('en', 'ui')['docs-health.catalog.col-turns']).toMatch(/turn/i);
    expect(loadLocale('ja', 'ui')['docs-health.catalog.col-turns']).toMatch(/ターン/);
    expect(loadLocale('zh', 'ui')['docs-health.catalog.col-turns']).toMatch(/轮/);
  });
});
