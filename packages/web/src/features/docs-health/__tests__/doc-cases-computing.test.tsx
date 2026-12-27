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
import { useDocCases, type DocCasesState } from '../judge/use-doc-cases';
import { ProjectCompare, useDocProjects } from '../ProjectCompare';
import type { DocsHealthQuery } from '../../../lib/docs-health-api';
import { useViewStore } from '../../../stores/view-store';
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

/** 화면과 같이 조회 훅과 표를 잇는다(DocsHealthDetail 이 하는 일). */
function Compare({ docId, query, revision, ...rest }: { docId: number; query: DocsHealthQuery; revision?: number; docName: string; aliasNos?: Record<string, number> }): ReactElement | null {
  return <ProjectCompare read={useDocProjects(docId, query, { revision })} {...rest} />;
}

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  useViewStore.setState({ views: new Map() });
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
    act(() => root.render(<Compare docId={11} docName="push" query={{ from: 1, to: 2, project: null }} />));
    await wait(60);
    expect([...container.querySelectorAll('tbody tr')].map((tr) => tr.children[0]!.textContent)).toEqual(['hub', 'toy']);
  });
});

describe('규칙을 다 읽지 못한 동안 연 카드', () => {
  const stale = (over: Record<string, unknown>) => new Response(JSON.stringify({ success: true, status: 'stale', data: { ...CASES, ...over }, retry_after_ms: 1_000 }), { status: 200 });
  const turn = (id: string) => ({ ...CASES.pending[0], turn_id: id });
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  let s: DocCasesState;
  function Probe(): null { s = useDocCases(11, {}); return null; }
  const shown = () => s.data?.pending.map((p) => p.turn_id);
  beforeEach(() => { vi.useFakeTimers(); });

  it('보던 값을 둔 채 스스로 다시 읽어 다 읽은 값으로 바꾸고 멈춘다', async () => {
    const f = vi.fn().mockResolvedValueOnce(stale({ rules_unread: true })).mockResolvedValueOnce(stale({ rules_unread: true }))
      .mockResolvedValue(ok({ ...CASES, pending: [turn('t1'), turn('t2')] }));
    vi.stubGlobal('fetch', f);
    act(() => root.render(<Probe />));
    await advance(0);
    expect({ status: s.status, shown: shown() }).toEqual({ status: 'ready', shown: ['t1'] });
    await advance(2_000);
    expect(shown()).toEqual(['t1', 't2']);
    await advance(60_000);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('규칙을 다 읽은 지난 값이면 다시 읽지 않는다 — 판정하던 목록이 바뀌지 않는다', async () => {
    const f = vi.fn(async () => stale({ rules_unread: false }));
    vi.stubGlobal('fetch', f);
    act(() => root.render(<Probe />));
    await advance(60_000);
    expect(shown()).toEqual(['t1']);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('판정을 저장하는 동안 온 값은 버리고 저장 뒤 다시 읽는다 — 방금 판정한 사례가 다시 뜨지 않는다', async () => {
    for (const saved of [true, false]) {
      let release: () => void = () => {};
      let done = false;
      vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          await new Promise<void>((r) => { release = r; });
          done = true;
          return saved ? ok({}) : new Response('', { status: 500 });
        }
        if (!done) return stale({ rules_unread: true, pending: [turn('t1'), turn('t2')] });
        return ok({ ...CASES, pending: saved ? [turn('t2'), turn('t3')] : [turn('t1'), turn('t2'), turn('t3')] });
      }));
      act(() => root.render(<Probe key={String(saved)} />));
      await advance(0);
      act(() => s.judge('t1', 'yes'));
      await advance(3_000);
      expect(shown()).toEqual(['t2']);
      release();
      await advance(0);
      await advance(0);
      expect({ saved, failed: s.failed, shown: shown() }).toEqual({ saved, failed: !saved, shown: saved ? ['t2', 't3'] : ['t1', 't2', 't3'] });
    }
  });
});

describe('판정을 저장하는 동안 다른 문서로 옮기면', () => {
  it('저장이 끝나기를 기다리지 않고 새 문서를 보인다', async () => {
    let s: DocCasesState | undefined;
    const Probe = ({ id }: { id: number }): null => { s = useDocCases(id, {}); return null; };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (
      init?.method === 'POST' ? new Promise<Response>(() => {}) : ok({ ...CASES, doc_id: Number(/docs\/(\d+)/.exec(url)![1]) }))));
    act(() => root.render(<Probe id={11} />));
    await wait(10);
    act(() => s!.judge('t1', 'yes'));
    act(() => root.render(<Probe id={12} />));
    await wait(10);
    expect({ status: s!.status, doc: s!.data?.doc_id }).toEqual({ status: 'ready', doc: 12 });
  });
});

describe('저장이 끝나기 전에 다른 문서로 옮기면', () => {
  it.each([['저장됨', true], ['저장 실패', false]])('%s — 결과를 옮긴 문서에 띄우지 않는다', async (_name, saved) => {
    let s: DocCasesState | undefined;
    let release: (r: Response) => void = () => {};
    const Probe = ({ id }: { id: number }): null => { s = useDocCases(id, {}); return null; };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (
      init?.method === 'POST' ? new Promise<Response>((r) => { release = r; }) : ok({ ...CASES, doc_id: Number(/docs\/(\d+)/.exec(url)![1]) }))));
    act(() => root.render(<Probe id={11} />));
    await wait(10);
    act(() => s!.judge('t1', 'yes'));
    act(() => root.render(<Probe id={12} />));
    await act(async () => { release(saved ? ok({}) : new Response('', { status: 500 })); });
    await wait(10);
    expect({ done: s!.done, failed: s!.failed, busy: s!.busy }).toEqual({ done: null, failed: false, busy: false });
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
