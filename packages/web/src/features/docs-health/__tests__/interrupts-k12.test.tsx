/**
 * 상세 패널 "중단" 칸과 응답 읽기 — 5.1 K12(문서 표와 같은 규칙).
 *
 *  - 서버가 고른 기간이 전부 중단 출처 이전이면 docs[].interrupts 를 null 로, 출처 시작 시각을 interrupts_since 로 준다.
 *    읽을 때 null 을 0 으로 바꾸지 않는다(가짜 0 금지).
 *  - 상세: 규칙 없는 문서는 불린 턴과 실패 사이, 규칙 문서는 판정 수 줄에 "중단". 출처 이전 "—" + 칸 툴팁,
 *    출처 기간의 실제 0 은 흐린 0. 머리(dt) 툴팁은 출처 시작 날짜. 시안 docs-health-detail.html?rel=5.1&state=stop-before.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { parseDocsHealth, type DocsHealth } from '../../../lib/docs-health-api';
import { FIXTURE_FROM, mergedData } from '../../../test-support/docs-health-fixture';
import { DocsHealthDetail } from '../DocsHealthDetail';

type Raw = { docs: Array<Record<string, unknown>>; interrupts_since?: unknown };
// 판정 사례를 주지 않는 서버(404) — 5.0 판정 칸을 그린다. 응답 전에는 본문이 스켈레톤이다(docs-health-frame.test).
vi.mock('../judge/use-doc-cases', () => ({
  useDocCases: () => ({ status: 'unavailable', data: null, done: null, failed: false, busy: false, judge: () => {}, undo: () => {}, reload: () => {}, revision: 0 }),
}));

const withInterrupts = (vals: Record<number, number | null>, since: number | null = FIXTURE_FROM): DocsHealth => {
  const raw = mergedData() as unknown as Raw;
  raw.interrupts_since = since;
  for (const d of raw.docs) if (d.id as number in vals) d.interrupts = vals[d.id as number];
  return parseDocsHealth(raw)!;
};
const html = (d: DocsHealth, docId: number) =>
  renderToStaticMarkup(<MemoryRouter><DocsHealthDetail dateRange={{}} data={d} docId={docId} onClose={() => {}} onOpenDoc={() => {}} /></MemoryRouter>);
const countsOf = (h: string): string[] => [...h.matchAll(/<dl class="dhd-counts">([\s\S]*?)<\/dl>/g)].map((m) => m[1]);
const interruptItem = (h: string): string =>
  countsOf(h).join('').split('<div>').find((d) => d.includes('ui:docs-health.detail.count.interrupts')) ?? '';

describe('parseDocsHealth — 중단(5.1 K12)', () => {
  it('출처 시작 시각을 읽고, 셀 수 없는 행의 null 은 0 으로 바꾸지 않는다', () => {
    const d = withInterrupts({ 11: null, 12: 0 });
    expect(d.overview?.interrupts_since).toBe(FIXTURE_FROM);
    expect(d.overview?.docs.find((x) => x.id === 11)?.interrupts).toBeNull();
    expect(d.overview?.docs.find((x) => x.id === 12)?.interrupts).toBe(0);
  });

  it('옛 서버처럼 시작 시각이 없으면 null', () => {
    const raw = mergedData() as unknown as Raw;
    delete raw.interrupts_since;
    expect(parseDocsHealth(raw)?.overview?.interrupts_since).toBeNull();
  });
});

describe('DocsHealthDetail — 중단 칸(5.1 K12)', () => {
  it('규칙 없는 문서: 불린 턴과 실패 사이, 실제 0 은 흐린 0, 머리 툴팁은 시작 날짜', () => {
    const h = html(withInterrupts({ 12: 0 }), 12);
    const counts = countsOf(h)[0];
    const order = ['count.called', 'count.interrupts', 'count.failures'].map((k) => counts.indexOf(`ui:docs-health.detail.${k}`));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const item = interruptItem(h);
    expect(item).toContain('data-tip="ui:docs-health.interrupts.since-tip"');
    expect(item).toMatch(/<dd class="data-num dhd-faint">0<\/dd>/);
  });

  it('규칙 문서도 판정 수 줄에 중단 수를 보인다', () => {
    const item = interruptItem(html(withInterrupts({ 11: 3 }), 11));
    expect(item).toMatch(/<dd class="data-num">3<\/dd>/);
  });

  it('고른 기간이 전부 출처 이전: — + 칸 툴팁, 머리 툴팁은 "앞서 비어 있음" 문장', () => {
    const item = interruptItem(html(withInterrupts({ 12: null }), 12));
    expect(item).toContain('data-tip="ui:docs-health.interrupts.since-before-tip"');
    expect(item).toMatch(/<dd class="data-num dhd-faint" data-tip="ui:docs-health.interrupts.before-tip">—<\/dd>/);
  });
});
