/**
 * steady-frame.test.tsx — 세션 상세의 틀은 그대로 두고 값만 바뀌는지
 *
 * 왜: 세션이나 탭을 열 때마다 줄이 생기고 목록이 늘어나며 아래 표가 밀렸고, 한 번 본 원본 탭도 비었다가 다시 찼다.
 * 여기서는 (1) 받는 중과 받은 뒤의 바깥 구조가 같은지 (2) 다시 열었을 때 답이 오기 전에도 지난 값이 보이는지
 * (3) 행에 붙는 표시가 행보다 늦게 와서 아래 행을 밀지 않는지를 본다. 실제 이동량은 브라우저에서 따로 잰다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';
import { LLMInput } from '../../llm-input/LLMInput';
import { ContextSummary } from '../ContextSummary';
import { FlowPane, MARKS_WAIT_MS } from '../FlowPane';
import { SessionDetailContainer } from '../SessionDetailContainer';
import { fetchProxyMessages, fetchSessionProxyList, fetchSystemPromptLibrary } from '../detail-aux-fetcher';
import { fetchTurnPayloads } from '../turns-fetcher';
import { fetchSessionSubagentRuns } from '../use-subagent-runs';
import { SessionLog } from '../SessionLog';
import { useAppStore } from '../../../stores/app-store';
import { FIRST_ROWS, MORE_GAP_MS, MORE_ROWS, SessionRequests } from '../SessionRequests';
import { useLlmInput, useSystemPromptLibrary } from '../use-detail-aux';
import { turnsView, useSessionDetail } from '../use-session-detail';
import { putView } from '../../../stores/view-store';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 에는 요소 scrollTo 가 없다.
HTMLElement.prototype.scrollTo ??= () => undefined;

const realFetch = globalThis.fetch;
let container: HTMLElement;
let root: Root;

/** 주소 조각마다 답을 손으로 풀어 준다 — 풀기 전까지 응답이 오지 않은 상태다. */
let answers: Map<string, (body: unknown, status?: number) => void>;
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
};
async function answer(part: string, body: unknown, status?: number): Promise<void> {
  const key = [...answers.keys()].reverse().find((k) => k.includes(part));
  if (!key) throw new Error(`요청이 없다: ${part}`);
  answers.get(key)!(body, status);
  answers.delete(key);
  await flush();
}

const render = async (el: ReactElement): Promise<void> => {
  await act(async () => { root.render(el); });
  await flush();
};
const reopen = async (el: ReactElement): Promise<void> => {
  act(() => root.unmount());
  root = createRoot(container);
  await render(el);
};

beforeEach(() => {
  useSSEStore.setState({ ...initialSSEState, feed: [], proxyFeed: [], sessions: [] });
  answers = new Map();
  let n = 0;
  globalThis.fetch = vi.fn((url: unknown) => new Promise<Response>((resolve) => {
    n += 1;
    answers.set(`${n} ${String(url)}`, (body, status) => resolve(json(body, status)));
  })) as unknown as typeof fetch;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  // 떠나도 끝까지 받는 읽기가 다음 시험으로 이어지지 않게 남은 요청을 실패로 끝낸다.
  for (const done of answers.values()) done({}, 500);
  await flush();
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

const chipRefs = { logBodyRef: { current: null }, detailRootRef: { current: null } };
const turns = [
  { turn_id: 't1', turn_index: 1, prompt: { preview: 'one' }, items: [] },
  { turn_id: 't2', turn_index: 2, prompt: { preview: 'two' }, items: [] },
];
const prologue = [{ id: 'p1', type: 'tool_call', tool_name: 'Read' }];
const flow = (loading: boolean, sessionId = 's1'): ReactElement => (
  <FlowPane
    sessionId={sessionId} turns={loading ? [] : turns} loading={loading} activeTurnId={loading ? null : 't2'}
    sessionTotalTokens={0} prologue={loading ? null : prologue} chipRefs={chipRefs}
  />
);
/** 바깥 틀 — flow-pane 바로 아래 줄들. */
const frame = (): string[] => [...container.querySelector('.flow-pane')!.children].map((c) => `${c.tagName}.${c.classList[0]}`);
const rows = (): number => container.querySelectorAll('li[data-turn]').length;

describe('흐름 탭', () => {
  it('받는 중과 받은 뒤의 줄 구성이 같다 — 첫 입력 전 도구가 있어도 줄이 늘지 않는다', async () => {
    await render(flow(true));
    const before = frame();
    expect(container.querySelectorAll('.turn--skeleton').length).toBeGreaterThan(0);
    await render(flow(false));
    expect(frame()).toEqual(before);
    expect(container.querySelector('.flow-tools .prologue-line')).not.toBeNull();
  });

  it('행에 붙는 표시가 오기 전에는 스켈레톤을 두고, 오면 행과 함께 한 번에 그린다', async () => {
    await render(flow(true));
    await render(flow(false));
    expect(rows()).toBe(0);
    await answer('/api/friction', { success: true, data: { repeated_failures: [] } });
    await answer('/misses', {}, 404);
    expect(rows()).toBe(2);
    expect(container.querySelector('.turn--skeleton')).toBeNull();
  });

  it('표시가 늦으면 정한 시간까지만 기다린다', async () => {
    vi.useFakeTimers();
    await render(flow(true));
    await render(flow(false));
    act(() => { vi.advanceTimersByTime(MARKS_WAIT_MS - 1); });
    expect(rows()).toBe(0);
    act(() => { vi.advanceTimersByTime(1); });
    expect(rows()).toBe(2);
  });

  it('지난 턴이 있는 세션은 표시를 기다리지 않고 바로 그린다', async () => {
    await render(flow(true, 'a'));
    await render(flow(false, 'b'));
    expect(rows()).toBe(2);
  });

  it('요청 표는 받는 중에도 머리와 열이 같고 본문만 스켈레톤이다', async () => {
    await render(<SessionLog loading />);
    const cols = container.querySelectorAll('col').length;
    expect(container.querySelectorAll('thead th').length).toBe(cols);
    expect(container.querySelector('.request-row-skeleton')!.children.length).toBe(cols);
    await render(<SessionLog activeTurn={turns[0]} />);
    expect(container.querySelector('.request-row-skeleton')).toBeNull();
    expect(container.querySelectorAll('col').length).toBe(cols);
  });
});

describe('요청 탭·컨텍스트 머리', () => {
  it('탭을 누른 그 그리기에 새 상자와 표가 함께 있다', async () => {
    act(() => useAppStore.setState({ detailTab: 'log' }));
    await render(<SessionDetailContainer sessionId="s1" />);
    const flowBox = container.querySelector('#detailTurnView')!;
    act(() => useAppStore.getState().setDetailTab('requests'));
    const box = container.querySelector('#detailRequestsView')!;
    expect(box).not.toBe(flowBox); // 같은 상자를 돌려 쓰면 앞 탭의 자리에서 옮겨 온 것으로 잡힌다
    expect(flowBox.isConnected).toBe(false);
    expect(box.querySelectorAll('.session-requests-table tbody tr').length).toBeGreaterThan(0);
    act(() => useAppStore.setState({ detailTab: 'log' }));
  });

  it('받는 중에는 스켈레톤 행, 정말 없을 때만 빈 문구', async () => {
    await render(<SessionRequests turns={[]} prologue={[]} loading />);
    expect(container.querySelector('.request-row-skeleton')).not.toBeNull();
    expect(container.querySelector('.table-empty')).toBeNull();
    await render(<SessionRequests turns={[]} prologue={[]} loading={false} />);
    expect(container.querySelector('.request-row-skeleton')).toBeNull();
    expect(container.querySelector('.table-empty')).not.toBeNull();
  });

  it('긴 세션은 처음 몫부터 끝까지 나눠 그리고, 그동안 나머지 높이를 채워 둔다', async () => {
    vi.useFakeTimers();
    const total = 1000;
    const many = Array.from({ length: total }, (_, i) => ({ id: `r${i}`, type: 'tool_call', tool_name: 'Read', timestamp: i + 1 }));
    const drawnRows = (): number => container.querySelectorAll('tbody tr:not(.session-requests-rest)').length;
    const restPx = (): number => parseInt(container.querySelector<HTMLElement>('.session-requests-rest td')?.style.height ?? '0', 10);
    await render(<SessionRequests turns={[]} prologue={many} loading={false} />);
    expect(drawnRows()).toBe(FIRST_ROWS);
    expect(restPx()).toBe((total - FIRST_ROWS) * 38);

    act(() => { vi.advanceTimersByTime(MORE_GAP_MS); });
    expect(drawnRows()).toBe(FIRST_ROWS + MORE_ROWS);
    expect(restPx()).toBe((total - drawnRows()) * 38);
    for (let i = 0; i < total / MORE_ROWS; i++) act(() => { vi.advanceTimersByTime(MORE_GAP_MS); });
    expect(drawnRows()).toBe(total); // 끝까지 그려야 브라우저 찾기가 모든 행을 찾는다
    expect(container.querySelector('.session-requests-rest')).toBeNull();

    // 종류를 바꾸면 처음 몫부터. 먼저 내려가면 기다리지 않고 거기까지 그린다.
    act(() => useAppStore.getState().setDetailFilter('tool_call'));
    expect(drawnRows()).toBe(FIRST_ROWS);
    const box = container.querySelector('.session-requests-body')!;
    const scrollTo = (top: number): void => {
      Object.defineProperty(box, 'scrollTop', { value: top, configurable: true });
      act(() => { box.dispatchEvent(new Event('scroll', { bubbles: true })); });
    };
    scrollTo(500 * 38);
    expect(drawnRows()).toBeGreaterThan(500);
    expect(drawnRows()).toBeLessThan(total);
    expect(restPx()).toBe((total - drawnRows()) * 38);
    act(() => useAppStore.getState().setDetailFilter('all'));
  });

  it('끝까지 그린 세션에서 다른 세션으로 바꿔도 처음 몫부터 그린다', async () => {
    vi.useFakeTimers();
    const total = FIRST_ROWS + MORE_ROWS;
    for (const id of ['long-a', 'long-b']) {
      const many = Array.from({ length: total }, (_, i) => ({ id: `${id}-${i}`, type: 'tool_call', tool_name: 'Read', timestamp: i + 1 }));
      putView(turnsView(id), { turns: [], prologue: many });
    }
    act(() => useAppStore.setState({ detailTab: 'requests' }));
    const drawnRows = (): number => container.querySelectorAll('.session-requests-table tbody tr:not(.session-requests-rest)').length;
    await render(<SessionDetailContainer sessionId="long-a" />);
    act(() => { vi.advanceTimersByTime(MORE_GAP_MS); });
    expect(drawnRows()).toBe(total);
    await render(<SessionDetailContainer sessionId="long-b" />);
    expect(drawnRows()).toBe(FIRST_ROWS);
    act(() => useAppStore.setState({ detailTab: 'log' }));
  });

  it('탭을 다녀와도 읽던 자리이고, 세션을 바꾸면 맨 위다', async () => {
    const total = 1000;
    for (const id of ['read-a', 'read-b']) {
      const many = Array.from({ length: total }, (_, i) => ({ id: `${id}-${i}`, type: 'tool_call', tool_name: 'Read', timestamp: i + 1 }));
      putView(turnsView(id), { turns, prologue: many });
    }
    const el = (sel: string): HTMLElement => container.querySelector<HTMLElement>(sel)!;
    const scroll = (sel: string, top: number): void => {
      el(sel).scrollTop = top;
      act(() => { el(sel).dispatchEvent(new Event('scroll')); }); // 브라우저처럼 위로 번지지 않는다
    };
    const tab = (name: string): void => act(() => useAppStore.getState().setDetailTab(name));
    act(() => useAppStore.setState({ detailTab: 'log' }));
    await render(<SessionDetailContainer sessionId="read-a" />);
    scroll('.turn-list', 70);
    scroll('.log-table-wrap', 120);
    tab('requests');
    expect(el('.session-requests-body').scrollTop).toBe(0); // 다른 탭의 자리가 옮겨 오지 않는다
    scroll('.session-requests-body', 300 * 38);
    tab('log');
    expect(el('.turn-list').scrollTop).toBe(70);
    expect(el('.log-table-wrap').scrollTop).toBe(120);
    tab('requests');
    expect(el('.session-requests-body').scrollTop).toBe(300 * 38);
    const drawnRows = container.querySelectorAll('.session-requests-table tbody tr:not(.session-requests-rest)').length;
    expect(drawnRows).toBeGreaterThan(300); // 그 자리의 행이 첫 그리기에 있다
    expect(drawnRows).toBeLessThan(total);

    await render(<SessionDetailContainer sessionId="read-b" />);
    expect(el('.session-requests-body').scrollTop).toBe(0);
    tab('log');
    expect(el('.log-table-wrap').scrollTop).toBe(0);
  });

  it('턴을 처음부터 읽지 못하면 요청 탭도 「요청 없음」 이 아니라 실패를 보인다', async () => {
    act(() => useAppStore.setState({ detailTab: 'requests' }));
    await render(<SessionDetailContainer sessionId="broken" />);
    await answer('/broken/turns', {}, 500);
    expect(container.querySelector('#detailRequestsView .load-failed')).not.toBeNull();
    expect(container.querySelector('.table-empty')).toBeNull();
    act(() => useAppStore.setState({ detailTab: 'log' }));
  });

  it('컨텍스트 값이 없어도 자리는 남는다', async () => {
    await render(<ContextSummary saturation={null} live />);
    expect(container.querySelector('.context-summary')).not.toBeNull();
    expect(container.textContent).toBe('');
  });
});

describe('세션을 다시 열기', () => {
  let detail: ReturnType<typeof useSessionDetail>;
  const Detail = ({ sid }: { sid: string }): null => { detail = useSessionDetail(sid); return null; };
  const answerOf = (id: string) => ({ data: [{ turn_id: `${id}-t1`, turn_index: 1 }], prologue: [] });

  it('답이 오기 전에 화면을 떠나도 끝까지 받아 두어, 다시 열면 처음부터 보인다', async () => {
    await render(<Detail sid="away" />);
    expect(detail.loading).toBe(true);
    await render(<p />);
    await answer('/away/turns', answerOf('away'));
    await render(<Detail sid="away" />);
    expect(detail.loading).toBe(false);
    expect(detail.turns).toHaveLength(1);
  });

  it('받는 중에 돌아오면 같은 요청을 이어 쓰고, 다른 세션을 열면 앞의 것을 끊는다', async () => {
    const turnReads = (): number => vi.mocked(globalThis.fetch).mock.calls.filter(([url]) => String(url).includes('/turns?')).length;
    await render(<Detail sid="again" />);
    const signal = vi.mocked(globalThis.fetch).mock.calls.find(([url]) => String(url).includes('/again/turns'))![1]!.signal!;
    await render(<p />);
    await render(<Detail sid="again" />);
    expect(turnReads()).toBe(1);
    expect(signal.aborted).toBe(false);
    await render(<Detail sid="other" />);
    expect(signal.aborted).toBe(true);
    await answer('/other/turns', answerOf('other'));
    expect(detail.loading).toBe(false);
    expect(detail.loadFailed).toBe(false);
    expect(detail.turns[0]!.turn_id).toBe('other-t1');
  });
});

describe('처음 여는 긴 세션 — 최근 턴부터 보이고 나머지를 뒤에서 채운다', () => {
  const TOTAL = 120;
  const AUTO = 30;
  const row = (n: number, tokens = 1) => ({
    turn_id: `t${n}`, turn_index: n, origin: n <= AUTO ? 'auto' : 'human', prompt: { id: `p${n}`, type: 'prompt', preview: `in ${n}`, timestamp: n },
    summary: { total_tokens: n === 3 ? 900 : tokens }, items: [], tool_calls: [], responses: [],
  });
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => row(to - i));
  const recent = { data: range(TOTAL - 49, TOTAL), prologue: [], meta: { total: TOTAL, auto_count: AUTO, truncated: true } };
  const whole = { data: range(1, TOTAL), prologue: [], meta: { total: TOTAL, auto_count: AUTO, version: 'k.1', partial: false, removed: [] } };

  type Shown = { turns: unknown[]; loading: boolean; turnCount: number | null; failed: boolean };
  let shown: Shown[] = [];
  const onDetailData = (d: unknown): void => { shown.push(d as Shown); };
  const calls = (part: string): URL[] => vi.mocked(globalThis.fetch).mock.calls.map(([u]) => new URL(String(u), 'http://x')).filter((u) => (u.pathname + u.search).includes(part));
  const turnReads = (): Array<[string | null, string | null]> => calls('/turns?').map((u) => [u.searchParams.get('limit'), u.searchParams.get('since_version')]);
  const meta = (): string => container.querySelector('.flow-tools-meta')!.textContent!;
  const selected = (): string | undefined => container.querySelector<HTMLElement>('li.is-selected')?.dataset.turn;
  /** 행에 붙는 표시까지 온 것으로 해 행을 바로 그리게 한다. */
  const marks = async (): Promise<void> => {
    await answer('/api/friction', { success: true, data: { repeated_failures: [] } });
    await answer('/misses', {}, 404);
    await answer('/subagent-usage', { success: true, data: [] });
  };
  const open = async (id: string): Promise<void> => {
    await render(<SessionDetailContainer sessionId={id} onDetailData={onDetailData} />);
    await marks();
  };
  const last = (): Shown => shown.at(-1)!;

  beforeEach(() => {
    shown = [];
    useAppStore.setState({ detailTab: 'log', turnFocus: null });
    (globalThis as unknown as { __setTestT: (fn: (k: string, v?: unknown) => string) => void }).__setTestT((k, v) => (v ? `${k}${JSON.stringify(v)}` : k));
  });
  afterEach(() => useAppStore.setState({ detailTab: 'log', turnFocus: null }));

  it('최근 50턴을 먼저 그리고, 합계는 처음부터 전체 수이며, 차트에는 일부만 센 값을 넘기지 않는다', async () => {
    await open('long-1');
    expect(turnReads()).toEqual([['50', null]]);
    await answer('/long-1/turns?', recent);
    expect(rows()).toBe(50);
    expect(meta()).toContain(`"count":${TOTAL}`);
    expect(meta()).toContain(`"count":${AUTO}`);
    expect(container.querySelector('.turn--skeleton')).toBeNull(); // 이 줄이 있으면 목록이 스크롤되지 않는다(turn-view.css)
    expect(container.querySelector('#turnList')!.getAttribute('aria-busy')).toBe('true');
    expect(last()).toMatchObject({ turns: [], loading: true, turnCount: TOTAL });
    expect(turnReads()).toEqual([['50', null], [null, '']]);

    const first = container.querySelector('li[data-turn="t120"]');
    await answer('/long-1/turns?', whole);
    expect(rows()).toBe(TOTAL);
    expect(container.querySelector('li[data-turn="t120"]')).toBe(first);
    expect(container.querySelector('#turnList')!.getAttribute('aria-busy')).toBeNull();
    expect(last()).toMatchObject({ loading: false, turnCount: TOTAL });
    expect(last().turns).toHaveLength(TOTAL);
    expect(shown.filter((d) => d.turns.length !== 0 && d.turns.length !== TOTAL)).toEqual([]);
    // 나머지가 온 것을 새 기록으로 세어 세션 단건과 서브에이전트 사용량을 또 묻지 않는다.
    expect(calls('/api/sessions/long-1').filter((u) => u.pathname === '/api/sessions/long-1')).toHaveLength(1);
    expect(calls('/long-1/subagent-usage')).toHaveLength(1);
  });

  it('50턴이 전부인 세션은 한 번만 묻는다', async () => {
    await open('short-1');
    await answer('/short-1/turns?', { data: range(1, 7), prologue: [], meta: { total: 7, auto_count: 7 } });
    expect(turnReads()).toEqual([['50', null]]);
    expect(rows()).toBe(7);
    expect(last()).toMatchObject({ loading: false, turnCount: 7 });
  });

  it('고른 턴과 읽어 둔 본문은 나머지가 와도 그대로다', async () => {
    await open('long-2');
    await answer('/long-2/turns?', recent);
    act(() => container.querySelector<HTMLElement>('li[data-turn="t100"] .turn-no')!.click());
    await flush();
    await answer('/turns/t100/payloads', { data: [{ id: 'p100', payload: 'body' }] });
    await answer('/long-2/turns?', whole);
    expect(selected()).toBe('t100');
    expect(calls('/turns/t100/payloads')).toHaveLength(1);
  });

  it('채우는 중에 온 새 기록은 채운 뒤에 바뀐 턴만 받아 더하고, 고른 턴은 그대로다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await open('long-3');
    await answer('/long-3/turns?', recent);
    act(() => container.querySelector<HTMLElement>('li[data-turn="t100"] .turn-no')!.click());
    await act(async () => { useSSEStore.setState({ feed: [{ id: 'new', session_id: 'long-3' }] as never }); });
    await act(async () => { vi.advanceTimersByTime(5_000); });
    await flush();
    expect(turnReads()).toEqual([['50', null], [null, '']]);
    await answer('/long-3/turns?', whole);
    for (let i = 0; i < 70; i += 1) await act(async () => { vi.advanceTimersByTime(500); });
    await flush();
    expect(turnReads().at(-1)).toEqual([null, 'k.1']);
    await answer('/long-3/turns?', { data: [row(121)], prologue: [], meta: { total: 121, auto_count: AUTO, version: 'k.2', partial: true, removed: [] } });
    expect(rows()).toBe(121);
    expect(selected()).toBe('t100');
  });

  it('나머지를 받지 못하면 실패를 목록 끝에 알리고 합계는 전체 수로 둔다. 다시 시도하면 채운다', async () => {
    await open('long-4');
    await answer('/long-4/turns?', recent);
    await answer('/long-4/turns?', {}, 500);
    expect(rows()).toBe(50);
    expect(container.querySelector('#turnList > li:last-child .load-failed')).not.toBeNull();
    expect(meta()).toContain(`"count":${TOTAL}`);
    expect(last()).toMatchObject({ turns: [], loading: false, failed: true, turnCount: TOTAL });

    act(() => container.querySelector<HTMLElement>('#turnList .load-failed-retry')!.click());
    await flush();
    await answer('/long-4/turns?', recent);
    expect(container.querySelector('#turnList .load-failed')).not.toBeNull(); // 채워질 때까지는 아직 실패다
    await answer('/long-4/turns?', whole);
    expect(rows()).toBe(TOTAL);
    expect(container.querySelector('#turnList .load-failed')).toBeNull();
    expect(last()).toMatchObject({ loading: false, failed: false });
  });

  it('첫 조회가 실패한 뒤 다시 읽어 최근 턴이 오면, 나머지를 받는 동안은 실패가 아니라 받는 중이다', async () => {
    await open('long-10');
    await answer('/long-10/turns?', {}, 500);
    expect(last()).toMatchObject({ loading: false, failed: true, turnCount: null }); // 0턴이 아니다
    act(() => container.querySelector<HTMLElement>('.load-failed-retry')!.click());
    await flush();
    await answer('/long-10/turns?', recent);
    expect(rows()).toBe(50);
    expect(container.querySelector('.load-failed')).toBeNull();
    expect(container.querySelector('#turnList')!.getAttribute('aria-busy')).toBe('true');
    await answer('/long-10/turns?', {}, 500);
    expect(container.querySelector('#turnList .load-failed')).not.toBeNull();
  });

  it('최근 턴이 늦게 와도 나머지를 받을 시간은 줄지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await open('long-11');
    await act(async () => { vi.advanceTimersByTime(12_000); });
    await answer('/long-11/turns?', recent);
    await act(async () => { vi.advanceTimersByTime(19_000); });
    await flush();
    expect(container.querySelector('#turnList .load-failed')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(1_500); });
    await flush();
    expect(container.querySelector('#turnList .load-failed')).not.toBeNull(); // 답하지 않는 서버에는 끝까지 묶이지 않는다
  });

  it('채우는 중에 화면을 떠나도 이어서 받고, 다른 세션에 다녀오면 다시 채운다', async () => {
    await open('long-5');
    await answer('/long-5/turns?', recent);
    await render(<p />);
    await answer('/long-5/turns?', whole);
    await open('long-5');
    expect(rows()).toBe(TOTAL);

    await open('long-6');
    await answer('/long-6/turns?', recent);
    await open('long-7'); // 앞 세션의 받기를 끊는다
    await open('long-6');
    expect(rows()).toBe(50);
    expect(container.querySelector('#turnList .load-failed')).toBeNull();
    await answer('/long-6/turns?', recent);
    await answer('/long-6/turns?', whole);
    expect(rows()).toBe(TOTAL);
  });

  it('50턴만 받은 채 떠났다 돌아와 연결을 다시 이어도 받던 것을 이어 쓰고, 그사이 바뀐 턴만 더 묻는다', async () => {
    await open('long-9');
    await answer('/long-9/turns?', recent);
    await act(async () => { useSSEStore.getState().markResync(); });
    await flush();
    expect(turnReads()).toEqual([['50', null], [null, '']]);
    await answer('/long-9/turns?', whole);
    expect(rows()).toBe(TOTAL);
    expect(turnReads()).toEqual([['50', null], [null, ''], [null, 'k.1']]);
    await answer('/long-9/turns?', { data: [row(121)], prologue: [], meta: { total: 121, auto_count: AUTO, version: 'k.2', partial: true, removed: [] } });
    expect(rows()).toBe(121);
  });

  it.each([
    ['가장 큰 턴', 'focus-largest', { largest: true as const }],
    ['50턴 앞의 특정 턴', 'focus-far', { turnId: 't3' }],
  ])('%s: 그 턴이 올 때까지 기다렸다가 고른다', async (_name, id, which) => {
    const turnFocus = { sessionId: id, ...which };
    useAppStore.setState({ turnFocus });
    await open(id);
    await answer(`/${id}/turns?`, recent);
    expect(useAppStore.getState().turnFocus).toEqual(turnFocus);
    expect(rows()).toBe(0); // 다른 턴을 보였다가 건너뛰지 않는다
    expect(container.querySelector('.turn--skeleton')).not.toBeNull();
    await answer(`/${id}/turns?`, whole);
    expect(selected()).toBe('t3');
    expect(useAppStore.getState().turnFocus).toBeNull();
  });

  it('50턴 안의 특정 턴은 나머지를 기다리지 않고 고른다', async () => {
    useAppStore.setState({ turnFocus: { sessionId: 'focus-near', turnId: 't90' } });
    await open('focus-near');
    await answer('/focus-near/turns?', recent);
    expect(selected()).toBe('t90');
    expect(useAppStore.getState().turnFocus).toBeNull();
  });

  it('찾던 턴을 못 받은 채 다른 턴을 고르면, 나중에 채워져도 고른 턴에 머문다', async () => {
    useAppStore.setState({ turnFocus: { sessionId: 'focus-failed', turnId: 't3' } });
    await open('focus-failed');
    await answer('/focus-failed/turns?', recent);
    await answer('/focus-failed/turns?', {}, 500);
    expect(rows()).toBe(50);
    act(() => container.querySelector<HTMLElement>('li[data-turn="t100"] .turn-no')!.click());
    act(() => container.querySelector<HTMLElement>('#turnList .load-failed-retry')!.click());
    await flush();
    await answer('/focus-failed/turns?', recent);
    await answer('/focus-failed/turns?', whole);
    expect(selected()).toBe('t100');
  });

  it.each([['받지 못한', true], ['받는 중인', false]])('고를 턴을 %s 세션을 떠나 다른 세션을 열면, 그 세션은 최신 턴으로 열린다', async (_name, failed) => {
    const [next, left] = [`seen-${failed}`, `left-${failed}`];
    await open(next);
    await answer(`/${next}/turns?`, recent);
    await answer(`/${next}/turns?`, whole);
    useAppStore.setState({ turnFocus: { sessionId: left, largest: true } });
    await open(left);
    await answer(`/${left}/turns?`, recent);
    if (failed) await answer(`/${left}/turns?`, {}, 500);
    await open(next);
    await answer(`/${next}/turns?`, { ...whole, data: [], meta: { ...whole.meta, partial: true } });
    expect(rows()).toBe(TOTAL);
    expect(selected()).toBe('t120');
    expect(useAppStore.getState().turnFocus).toBeNull();
  });

  it('이미 본 세션도 가장 큰 턴으로 열린다 — 새로 온 턴이 더 크면 그 턴이다', async () => {
    await open('seen-largest');
    await answer('/seen-largest/turns?', recent);
    await answer('/seen-largest/turns?', whole);
    await render(<p />);
    useAppStore.setState({ turnFocus: { sessionId: 'seen-largest', largest: true } });
    await open('seen-largest');
    expect(selected()).toBe('t3'); // 가진 턴으로 바로 고른다
    await answer('/seen-largest/turns?', { data: [row(121, 5_000)], prologue: [], meta: { total: 121, auto_count: AUTO, version: 'k.2', partial: true, removed: [] } });
    expect(selected()).toBe('t121');
    expect(useAppStore.getState().turnFocus).toBeNull();
  });

  it('첫 조회가 실패해도 다시 읽어 오면 고를 턴을 고른다', async () => {
    useAppStore.setState({ turnFocus: { sessionId: 'focus-retry', largest: true } });
    await open('focus-retry');
    await answer('/focus-retry/turns?', {}, 500);
    act(() => container.querySelector<HTMLElement>('.load-failed-retry')!.click());
    await flush();
    await answer('/focus-retry/turns?', recent);
    await answer('/focus-retry/turns?', whole);
    // 실패를 보이던 자리에 목록이 이제 붙어 행 표시를 처음 묻는다
    await answer('/api/friction', { success: true, data: { repeated_failures: [] } });
    await answer('/misses', {}, 404);
    expect(selected()).toBe('t3');
  });

  it('요청 탭은 건수를 전체가 온 뒤에 보이고, 걸러서 0건이어도 아직 「요청 없음」이라 하지 않는다', async () => {
    useAppStore.setState({ detailTab: 'requests' });
    await render(<SessionDetailContainer sessionId="long-8" />);
    await answer('/long-8/turns?', recent);
    const count = (): string => container.querySelector('.session-requests-count')!.textContent!;
    expect(container.querySelectorAll('#detailRequestsView tbody tr:not(.request-row-skeleton)').length).toBe(50);
    expect(count()).toBe('');
    act(() => useAppStore.getState().setDetailFilter('tool_call'));
    expect(container.querySelector('#detailRequestsView .table-empty')).toBeNull();
    act(() => useAppStore.getState().setDetailFilter('all'));
    await answer('/long-8/turns?', whole);
    expect(count()).toContain(`"count":${TOTAL}`);
    expect(container.querySelector('.request-row-skeleton')).toBeNull();
  });

  it('요청 표를 읽다 다른 탭에 다녀온 사이 아래로 많은 행이 채워져도 읽던 데까지만 그린다', async () => {
    const reqs = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => ({ id: `r${from + i}`, type: 'tool_call', tool_name: 'Read', timestamp: from + i }));
    const place = { requestsTo: null, requests: { since: null } };
    const table = (from: number): ReactElement => <SessionRequests turns={[]} prologue={reqs(from, 20_000)} loading={false} place={place} />;
    await render(table(19_500));
    const box = container.querySelector('.session-requests-body')!;
    Object.defineProperty(box, 'scrollTop', { value: 200 * 38, configurable: true });
    act(() => { box.dispatchEvent(new Event('scroll', { bubbles: true })); });
    await reopen(table(0));
    const drawn = container.querySelectorAll('tbody tr:not(.session-requests-rest)').length;
    expect(drawn).toBeGreaterThan(200);
    expect(drawn).toBeLessThan(500);
  });
});

describe('원본 탭', () => {
  let api: ReturnType<typeof useLlmInput>;
  function Llm({ sid }: { sid: string }): ReactElement {
    api = useLlmInput(sid, true);
    return (
      <LLMInput
        sessionId={sid} requestId={api.requestId} messages={api.messages as never} loading={api.loading}
        proxyList={api.proxyList as never} systemHash={api.systemHash} systemContent={api.systemContent}
        failed={api.failed} onRetry={api.retry}
      />
    );
  }
  const list = (...ids: string[]) => ({ data: ids.map((id, i) => ({ id, timestamp: i + 1 })), meta: { session_total: ids.length } });
  const body = (text: string) => ({ data: { system_hash: null, messages: [{ role: 'user', content: text }] } });
  const openFirst = async (): Promise<void> => {
    await render(<Llm sid="s1" />);
    await answer('session_id=s1', list('a', 'b'));
    await answer('/b/messages', body('hello-b'));
  };

  it('처음에는 빈 대화 문구가 아니라 말풍선 자리를 보이고, 목록과 원문이 다 와야 걷는다', async () => {
    await render(<Llm sid="s1" />);
    expect(container.querySelector('.chat-timeline .chat-skeleton')).not.toBeNull();
    expect(container.querySelector('.chat-pin-sub')).toBeNull();
    await answer('session_id=s1', list('a', 'b'));
    expect(container.querySelector('.chat-timeline .chat-skeleton')).not.toBeNull();
    await answer('/b/messages', body('hello-b'));
    expect(container.querySelector('.chat-skeleton')).toBeNull();
    expect(container.querySelector('.chat-timeline')!.textContent).toContain('hello-b');
  });

  it('다시 열면 답이 오기 전에 지난 대화가 보이고, 나타나는 움직임이 없다', async () => {
    await openFirst();
    await reopen(<Llm sid="s1" />);
    expect(api.loading).toBe(false);
    expect(container.querySelector('.chat-timeline')!.textContent).toContain('hello-b');
    expect(container.querySelector('.chat-reveal')).toBeNull();
  });

  it('답이 오기 전에 떠나도 끝까지 받아 두어, 다시 열면 처음부터 보인다', async () => {
    const Tab = ({ on }: { on: boolean }): ReactElement | null => { api = useLlmInput('left', on); return null; };
    await render(<Tab on />);
    await render(<Tab on={false} />); // 목록이 오기 전에 다른 탭으로
    await answer('session_id=left', list('m', 'n'));
    await answer('/n/messages', body('hello-n'));
    await reopen(<Llm sid="left" />);
    expect(api.loading).toBe(false);
    expect(api.requestId).toBe('n');
    expect(container.querySelector('.chat-timeline')!.textContent).toContain('hello-n');
  });

  it('직접 고른 요청은 글이 올 때까지 앞 글을 새 번호로 보이지 않는다', async () => {
    await openFirst();
    act(() => api.selectProxy('a'));
    await flush();
    expect(api.requestId).toBe('a');
    expect(api.loading).toBe(true);
    expect(container.textContent).not.toContain('hello-b');
    await answer('/a/messages', body('hello-a'));
    expect(api.loading).toBe(false);
    expect(container.querySelector('.chat-timeline')!.textContent).toContain('hello-a');
  });

  it('새 요청을 따라갈 때는 새 글이 올 때까지 번호와 글을 함께 앞 요청으로 둔다', async () => {
    await openFirst();
    act(() => useSSEStore.setState({ proxyFeed: [{ id: 'c', session_id: 's1', timestamp: 9 } as never] }));
    await flush();
    expect(api.requestId).toBe('b');
    expect(api.loading).toBe(false);
    expect(container.querySelector('.chat-timeline')!.textContent).toContain('hello-b');
    await answer('/c/messages', body('hello-c'));
    expect(api.requestId).toBe('c');
    expect(container.querySelector('.chat-timeline')!.textContent).toContain('hello-c');
  });

  it('취소 신호가 있어도 시간 제한이 함께 걸린다', async () => {
    const limits: AbortController[] = [];
    const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => { const c = new AbortController(); limits.push(c); return c.signal; });
    const caller = new AbortController();
    void fetchSessionProxyList('s', caller.signal);
    void fetchProxyMessages('r', caller.signal);
    void fetchSystemPromptLibrary(caller.signal);
    void fetchTurnPayloads('s', 't', caller.signal);
    void fetchSessionSubagentRuns('s', caller.signal);
    const signals = vi.mocked(globalThis.fetch).mock.calls.map(([, init]) => init!.signal!);
    expect(signals).toHaveLength(5);
    limits.forEach((c) => c.abort());
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(caller.signal.aborted).toBe(false);
    spy.mockRestore();
  });

  it('열지 않은 원본 탭의 목록과 원문은 받지 않는다', async () => {
    const Tab = (): null => { api = useLlmInput('s1', false); return null; };
    await render(<Tab />);
    expect(answers.size).toBe(0);
  });

  it('다시 읽기가 실패해도 보던 목록과 원문이 남는다', async () => {
    await openFirst();
    await reopen(<Llm sid="s1" />);
    await answer('/b/messages', {}, 500);
    await answer('session_id=s1', {}, 500);
    expect(api.proxyList).toHaveLength(2);
    expect(container.querySelector('.chat-timeline')!.textContent).toContain('hello-b');
    // 지난 값임을 알리고, 다시 시도해 성공하면 표시를 걷는다.
    const again = container.querySelector<HTMLButtonElement>('.llm-input-abar .load-failed-retry')!;
    act(() => again.click());
    await flush();
    await answer('/b/messages', body('hello-b2'));
    await answer('session_id=s1', list('a', 'b'));
    expect(container.querySelector('.load-failed')).toBeNull();
    expect(container.querySelector('.chat-timeline')!.textContent).toContain('hello-b2');
  });

  it('원문을 처음부터 읽지 못하면 빈 대화가 아니라 실패를 보이고, 고른 요청을 그대로 다시 읽는다', async () => {
    await render(<Llm sid="bad" />);
    await answer('session_id=bad', list('x', 'y'));
    act(() => api.selectProxy('x'));
    await flush();
    await answer('/x/messages', {}, 500);
    expect(api.loading).toBe(false);
    expect(container.querySelector('.chat-timeline')).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('.load-failed-retry')!.click());
    await flush();
    await answer('session_id=bad', list('x', 'y'));
    await answer('/x/messages', body('hello-x'));
    expect(api.requestId).toBe('x');
    expect(container.querySelector('.chat-timeline')!.textContent).toContain('hello-x');
  });

  it('요청이 정말 없는 세션은 실패로 알리지 않는다', async () => {
    await render(<Llm sid="none" />);
    await answer('session_id=none', list());
    expect(api.loading).toBe(false);
    expect(api.failed).toBe(false);
  });

  it('지난 대화에서 고른 말풍선은 같은 답이 와도 풀리지 않고, 없어지면 마지막 것으로 간다', async () => {
    const talk = (...texts: string[]) => ({ data: { system_hash: null, messages: texts.map((content, i) => ({ role: i % 2 ? 'assistant' : 'user', content })) } });
    await render(<Llm sid="pick" />);
    await answer('session_id=pick', list('p'));
    await answer('/p/messages', talk('first', 'second', 'third'));
    await reopen(<Llm sid="pick" />);
    const picked = (): string => container.querySelector('.chat-inspector-body')!.textContent!;
    expect(picked()).toBe('third');
    act(() => container.querySelector<HTMLElement>('.chat-timeline .chat-item button, .chat-timeline .chat-item [role="button"]')!.click());
    expect(picked()).toBe('first');
    await answer('/p/messages', talk('first', 'second', 'third', 'fourth'));
    expect(picked()).toBe('first');
    expect(container.querySelector('.chat-selected')).not.toBeNull();
    act(() => api.retry());
    await flush();
    await answer('/p/messages', talk('other'));
    expect(picked()).toBe('other');
  });

  it('처음 보는 다른 세션으로 옮기면 앞 세션의 대화와 선택이 남지 않는다', async () => {
    await openFirst();
    await render(<Llm sid="s2" />);
    expect(api.loading).toBe(true);
    expect(api.requestId).toBe('');
    expect(container.textContent).not.toContain('hello-b');
  });

  it('시스템 프롬프트 라이브러리도 다시 열면 지난 표가 바로 있다', async () => {
    let lib: ReturnType<typeof useSystemPromptLibrary>;
    function Lib(): null { lib = useSystemPromptLibrary(true); return null; }
    await render(<Lib />);
    expect(lib!.rows).toBeNull();
    await answer('/api/system-prompts', { data: [{ hash: 'h1' }] });
    await reopen(<Lib />);
    expect(lib!.rows).toHaveLength(1);
  });
});
