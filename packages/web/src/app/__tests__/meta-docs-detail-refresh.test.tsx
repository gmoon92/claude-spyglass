/**
 * 문서 상세를 열어 둔 동안 개요가 다시 계산돼도(status 'stale' → 새 값) 판정 카드와 프로젝트 비교는 그대로 있다.
 * 개요 응답의 range.to 는 기간을 고르지 않으면 계산할 때마다 바뀐다 — 그 값으로 읽으면 판정하던 카드가 사라졌다 다시 뜬다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { useAppStore } from '../../stores/app-store';
import { ensureDom } from '../../test-support/ensure-dom';
import { FIXTURE_FROM, FIXTURE_TO, mergedData } from '../../test-support/docs-health-fixture';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RETRY_MS = 1_000;
const cases = {
  doc_id: 11, auto_invocable: true, description_empty: false, human_turns: 46, human_turns_min: 20, direct_calls: 3,
  pending: [{ turn_id: 't1', session_id: 's1', at: 1, excerpt: '원격에 반영해 줘', excerpt_source: 'raw', score: 0.6, name_hit: false, overlap: ['원격'], instead_tools: [] }],
  judged: [], rate: { called: 9, rule_miss: 2, recall_miss: 1, judged_miss: 1, misfire: 0, held: 1 },
  suggest: { add_words: [], counter_words: [], missed_excerpts: [], counter_excerpts: [] }, description: 'push 할 때 쓴다',
};
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
let container: HTMLDivElement;
let root: Root;
let urls: string[];

beforeEach(() => {
  vi.useFakeTimers();
  urls = [];
  let overview = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/cases')) return json({ success: true, status: 'ready', data: cases });
    if (url.includes('/projects')) return json({ success: true, status: 'ready', data: { rows: [] } });
    if (/\/api\/docs-health(\?|$)/.test(url)) {
      overview += 1;
      const shift = (overview - 1) * RETRY_MS;
      const q = new URL(url, 'http://x').searchParams;
      const range = q.has('from') ? { from: Number(q.get('from')), to: Number(q.get('to')) } : { from: FIXTURE_FROM + shift, to: FIXTURE_TO + shift };
      const data = { ...mergedData(), range };
      return json({ success: true, status: overview < 3 ? 'stale' : 'ready', data, retry_after_ms: RETRY_MS });
    }
    return json({ data: [] });
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useAppStore.setState({ activeRange: null });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const count = (re: RegExp): number => urls.filter((u) => re.test(u)).length;
const OVERVIEW = /\/api\/docs-health(\?|$)/;
const DETAIL = /\/docs\/11\/(cases|projects)/;
const card = () => container.querySelector('.dhd-card[data-turn="t1"]');

async function open(activeRange: ReturnType<typeof useAppStore.getState>['activeRange']): Promise<void> {
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default', metaSubTab: 'docs', activeRange });
  await act(async () => { root.render(<MemoryRouter initialEntries={['/docs/11']}><MetaDocsLayout /></MemoryRouter>); });
  for (let i = 0; i < 6; i++) await settle();
}

describe('상세를 열어 둔 동안 개요가 다시 계산될 때', () => {
  it('판정 카드가 사라지지 않고 판정 사례·프로젝트 비교를 다시 읽지 않는다', async () => {
    await open(null);
    const before = card();
    expect(before).not.toBeNull();
    const reads = count(DETAIL);
    let gone = false;
    const watch = new MutationObserver(() => { gone ||= card() !== before; });
    watch.observe(container, { childList: true, subtree: true });
    for (let i = 0; i < 3; i++) await settle(RETRY_MS);
    watch.disconnect();
    expect(count(OVERVIEW)).toBe(3);
    expect({ gone, same: card() === before, reads: count(DETAIL) }).toEqual({ gone: false, same: true, reads });
    // 개요와 같은 요청 기간이라 서버가 같은 계산을 쓴다.
    expect(urls.filter((u) => DETAIL.test(u)).every((u) => !/[?&](from|to)=/.test(u))).toBe(true);
  });

  it('기간을 직접 고르면 그 기간으로 읽고, 바꾸면 다시 읽는다', async () => {
    await open({ type: 'custom', from: 1000, to: 2000 });
    expect(count(/\/docs\/11\/cases\?from=1000&to=2000/)).toBe(1);
    expect(count(/\/docs\/11\/projects\?from=1000&to=2000/)).toBe(1);
    await act(async () => { useAppStore.setState({ activeRange: { type: 'custom', from: 3000, to: 4000 } }); });
    for (let i = 0; i < 6; i++) await settle();
    expect(count(/\/docs\/11\/cases\?from=3000&to=4000/)).toBe(1);
    expect(count(/\/docs\/11\/projects\?from=3000&to=4000/)).toBe(1);
  });
});
