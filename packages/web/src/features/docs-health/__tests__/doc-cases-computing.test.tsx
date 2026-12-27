/**
 * bug-02 — 문서 상세를 처음 열 때 서버가 계산 중(202)이면 다시 읽어 판정 카드·넣을 말·효과·프로젝트 비교를 띄운다.
 *
 * 버그(5.1 부터, 검증팀장 실측): 캐시가 빈 서버의 /api/docs-health/docs/:id/cases 는 202 {status:'computing', retry_after_ms}.
 *   readDoc 이 202 를 ok 로 보고 data 없는 본문을 풀어 'unreadable' — 다시 읽지 않아 카드가 조용히 빠졌다.
 * 규칙: 연계 흐름(use-docs-flow)과 같다 — retry_after_ms 마다 다시 읽고, 180초를 넘으면 읽지 못함. effect·projects 도 같은 readDoc.
 * 같은 보고의 가벼운 것: 손볼 문서 행의 「고칠 점 ›」 이 span 이라 눌리지 않았다 — 이름 단추와 같이 문서를 연다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fetchDocCases } from '../../../lib/docs-health-cases-api';
import { useDocCases } from '../judge/use-doc-cases';
import { ProjectCompare } from '../ProjectCompare';
import { DocsHealthOverview } from '../DocsHealthOverview';
import { mergedData } from '../../../test-support/docs-health-fixture';
import { COMPUTING_GIVE_UP_MS, parseDocsHealth } from '../../../lib/docs-health-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const computing = (retry = 10) => new Response(JSON.stringify({ success: true, status: 'computing', retry_after_ms: retry }), { status: 202 });
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, status: 'ready', data }), { status: 200 });
const CASES = {
  doc_id: 11, auto_invocable: true, description_empty: false, human_turns: 46, human_turns_min: 20, direct_calls: 0,
  pending: [{ turn_id: 't1', session_id: 's1', at: 1, excerpt: '푸시해 줘', excerpt_source: 'raw', score: 0.6, name_hit: true, overlap: ['푸시'], instead_tools: ['Bash'] }],
  judged: [], rate: { called: 9, rule_miss: 2, recall_miss: 0, judged_miss: 0, misfire: 0, held: 0 },
  suggest: { add_words: ['푸시'], counter_words: [], missed_excerpts: [], counter_excerpts: [] }, description: '푸시할 때 쓴다',
};
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  globalThis.__setTestT?.((key, vars) => (vars ? `${key}(${Object.entries(vars).map(([k, v]) => `${k}=${String(v)}`).join(',')})` : key));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function CasesProbe(): ReactElement {
  const s = useDocCases(11, { from: 1, to: 2, project: null });
  return <p data-status={s.status}>{s.data ? `pending=${s.data.pending.length}` : ''}</p>;
}

describe('문서 상세 — 계산 중(202) 다음 200', () => {
  it('판정 데이터(useDocCases)가 다시 읽혀 ready 가 된다 — 카드가 뜬다', async () => {
    const f = vi.fn().mockResolvedValueOnce(computing()).mockResolvedValueOnce(ok(CASES));
    vi.stubGlobal('fetch', f);
    act(() => root.render(<CasesProbe />));
    await wait(60);
    expect(f).toHaveBeenCalledTimes(2);
    const p = container.querySelector('p')!;
    expect(p.getAttribute('data-status')).toBe('ready');
    expect(p.textContent).toBe('pending=1');
  });

  it('프로젝트 비교(같은 readDoc)도 다시 읽어 표를 그린다', async () => {
    const row = (project: string) => ({ project, called: 3, rule_miss: 1, recall_miss: 0, judged_miss: 0, human_turns: 40, has_rule: true });
    const rows = [row('hub'), row('toy')]; // 두 프로젝트 이상일 때 표를 그린다
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(computing()).mockResolvedValueOnce(ok({ rows })));
    act(() => root.render(<ProjectCompare docId={11} docName="push" query={{ from: 1, to: 2, project: null }} />));
    await wait(60);
    expect([...container.querySelectorAll('tbody tr')].map((tr) => tr.children[0]!.textContent)).toEqual(['hub', 'toy']);
  });
});

describe('readDoc 계산 중 규칙', () => {
  it('서버가 계산을 포기하는 180초 전에는 먼저 포기하지 않는다', async () => {
    vi.useFakeTimers();
    const started = Date.now();
    vi.stubGlobal('fetch', vi.fn(async () => (Date.now() - started < 170_000 ? computing(1_500) : ok(CASES))));
    const p = fetchDocCases(11, {});
    await vi.advanceTimersByTimeAsync(175_000);
    expect((await p).kind).toBe('ready');
  });

  it(`${COMPUTING_GIVE_UP_MS / 1000}초를 넘게 계산 중이면 읽지 못함(unreadable)`, async () => {
    vi.useFakeTimers();
    const f = vi.fn(async () => computing(1_500));
    vi.stubGlobal('fetch', f);
    const p = fetchDocCases(11, {});
    await vi.advanceTimersByTimeAsync(COMPUTING_GIVE_UP_MS + 3_000);
    expect(await p).toEqual({ kind: 'unreadable' });
    const calls = f.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.mock.calls.length).toBe(calls); // 포기한 뒤 더 읽지 않는다
  });

  it('기다리는 동안 취소되면 더 읽지 않는다', async () => {
    vi.useFakeTimers();
    const f = vi.fn(async () => computing(1_500));
    vi.stubGlobal('fetch', f);
    const ac = new AbortController();
    const p = fetchDocCases(11, {}, ac.signal);
    await vi.advanceTimersByTimeAsync(100);
    ac.abort();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f).toHaveBeenCalledTimes(1);
    expect((await p).kind).toBe('unreadable');
  });
});

describe('손볼 문서 행 — 「고칠 점 ›」', () => {
  it('누르면 이름 단추와 같이 그 문서를 연다', () => {
    const data = parseDocsHealth(mergedData())!;
    const onOpenDoc = vi.fn();
    act(() => root.render(<DocsHealthOverview health={{ status: 'ready', data, refreshing: false, refresh: () => {} }} onOpenDoc={onOpenDoc} />));
    const go = container.querySelector('[data-doc="push"] .dh-go') as HTMLElement;
    expect(go.tagName).toBe('BUTTON');
    act(() => go.click());
    expect(onOpenDoc).toHaveBeenCalledWith({ id: 11, kind: 'skill', name: 'push' });
  });
});
