/**
 * session-detail-refetch.test.tsx — 세션 상세 재조회 실패·멈춤 회귀 테스트 (ops #16, #14)
 *
 * 재현한 문제:
 *  - 세션 상세를 보는 중 턴 재조회(라이브 갱신)가 실패하면 빈 결과로 바뀌어 상세 화면이 통째로 비었다.
 *  - 턴 조회는 호출자 signal 이 있으면 타임아웃을 걸지 않아, 서버가 응답 없이 멈추면 로딩이 끝나지 않았다.
 *  - SSE 가 끊겼다 다시 연결돼도 세션 상세는 다시 읽지 않아 끊긴 동안의 턴이 빠졌다.
 *
 * 검증 핵심:
 *  - fetchSessionTurns: 실패(HTTP·형식·예외·타임아웃)는 failed=true 로 실제 0건과 구분한다.
 *    호출자 signal 이 있어도 타임아웃이 함께 걸린다.
 *  - useSessionDetail: 라이브 재조회가 실패하면 직전 턴을 그대로 둔다. 재연결 신호(resyncs)에 다시 읽는다.
 *    첫 조회가 실패하면 loading 을 풀고 loadFailed 를 올린다.
 *  - 다른 세션을 누르면 새 응답이 올 때까지 앞 세션의 턴이 남지 않는다(5.3.2). 예전엔 서버가 늦으면 새 제목 아래
 *    앞 세션 내용이 보였고, 새 세션 주소로 앞 세션 턴의 본문을 물었다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { fetchSessionTurns } from '../turns-fetcher';
import { useSessionDetail } from '../use-session-detail';
import { useSSEStore, initialSSEState } from '../../../stores/sse-store';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

const ok = (turns: unknown[]) => new Response(JSON.stringify({ success: true, data: turns, prologue: [] }), { status: 200 });

describe('fetchSessionTurns — 실패와 0건 구분', () => {
  it('정상 0건은 failed 없음', async () => {
    globalThis.fetch = vi.fn(async () => ok([])) as unknown as typeof fetch;
    const out = await fetchSessionTurns('s1');
    expect(out.turns).toEqual([]);
    expect(out.failed).toBeFalsy();
  });

  it('HTTP 오류·형식 오류·예외는 failed=true', async () => {
    globalThis.fetch = vi.fn(async () => new Response('x', { status: 500 })) as unknown as typeof fetch;
    expect((await fetchSessionTurns('s1')).failed).toBe(true);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ data: [{ nope: 1 }] }), { status: 200 })) as unknown as typeof fetch;
    expect((await fetchSessionTurns('s1')).failed).toBe(true);
    globalThis.fetch = vi.fn(async () => { throw new TypeError('network'); }) as unknown as typeof fetch;
    expect((await fetchSessionTurns('s1')).failed).toBe(true);
  });

  it('호출자 signal 이 있어도 타임아웃이 걸려 멈춘 서버에서 끝난다', async () => {
    globalThis.fetch = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_res, rej) => {
      init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
    })) as unknown as typeof fetch;
    const caller = new AbortController();
    const out = await fetchSessionTurns('s1', caller.signal, { includePayload: false, timeoutMs: 20 });
    expect(out.failed).toBe(true);
    expect(caller.signal.aborted).toBe(false);
  });
});

describe('useSessionDetail — 재조회 실패에도 화면 유지', () => {
  let container: HTMLElement;
  let root: Root;
  let api: ReturnType<typeof useSessionDetail>;
  let mode: 'ok' | 'fail' = 'ok';
  let calls = 0;

  function Harness({ sid }: { sid: string }) {
    api = useSessionDetail(sid);
    return null;
  }
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
  };

  beforeEach(() => {
    useSSEStore.setState({ ...initialSSEState, feed: [], proxyFeed: [], sessions: [] });
    mode = 'ok';
    calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return mode === 'ok'
        ? ok([{ turn_id: 'T1', turn_index: 1 }, { turn_id: 'T2', turn_index: 2 }])
        : new Response('down', { status: 503 });
    }) as unknown as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('재연결 신호에 다시 읽고, 실패하면 직전 턴을 그대로 둔다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => { root.render(createElement(Harness, { sid: 's1' })); });
    await flush();
    expect(api.turns.map((t) => t.turn_id)).toEqual(['T1', 'T2']);
    const before = calls;

    mode = 'fail';
    await act(async () => { useSSEStore.getState().markResync(); });
    await act(async () => { vi.advanceTimersByTime(500); });
    await flush();
    expect(calls).toBe(before + 1); // 재연결 뒤 다시 읽었다
    expect(api.turns.map((t) => t.turn_id)).toEqual(['T1', 'T2']); // 실패해도 비우지 않는다
  });

  it('다시 읽어도 내용이 그대로인 턴은 같은 객체고, 바뀐 턴과 새 턴만 새 객체다', async () => {
    const answers = [
      [{ turn_id: 'T1', turn_index: 1, items: [{ id: 'a' }] }, { turn_id: 'T2', turn_index: 2, items: [{ id: 'b' }] }],
      [{ turn_id: 'T1', turn_index: 1, items: [{ id: 'a' }] }, { turn_id: 'T2', turn_index: 2, items: [{ id: 'b' }, { id: 'c' }] }, { turn_id: 'T3', turn_index: 3 }],
    ];
    globalThis.fetch = vi.fn(async (url: string) => ok(String(url).includes('/payloads') ? [] : answers.shift() ?? [])) as unknown as typeof fetch;
    await act(async () => { root.render(createElement(Harness, { sid: 's3' })); });
    await flush();
    const [t1, t2] = api.turns;
    await act(async () => { useSSEStore.getState().markResync(); });
    await flush();
    expect(api.turns.map((t) => t.turn_id)).toEqual(['T1', 'T2', 'T3']);
    expect([api.turns[0] === t1, api.turns[1] === t2]).toEqual([true, false]);
    expect(api.turns[1]!.items).toEqual([{ id: 'b' }, { id: 'c' }]);
  });

  it('지난 판 번호를 보내 바뀐 턴만 받고, 나머지 턴과 읽어 둔 본문은 그대로 둔다', async () => {
    const part = (data: unknown[], version: string, removed: string[] = []) =>
      new Response(JSON.stringify({ success: true, data, prologue: [], meta: { version, partial: true, removed } }), { status: 200 });
    const row = (id: string, more = {}) => ({ id, preview: id, ...more });
    const first = [
      { turn_id: 'T3', turn_index: 3, tool_calls: [row('c')] },
      { turn_id: 'T2', turn_index: 2, tool_calls: [row('b')] },
      { turn_id: 'T1', turn_index: 1, tool_calls: [row('a')] },
    ];
    const answers = [
      new Response(JSON.stringify({ success: true, data: first, prologue: [], meta: { version: 'k.1', partial: false, removed: [] } }), { status: 200 }),
      part([], 'k.1'),
      part([{ turn_id: 'T4', turn_index: 4 }, { turn_id: 'T3', turn_index: 3, tool_calls: [row('c'), row('d')] }], 'k.2', ['T1']),
      new Response('down', { status: 503 }),
      part([], 'k.2'),
    ];
    const asked: string[] = [];
    globalThis.fetch = vi.fn(async (u: string) => {
      const url = new URL(String(u), 'http://x');
      if (url.pathname.endsWith('/payloads')) return new Response(JSON.stringify({ data: url.pathname.includes('/T3/') ? [{ id: 'c', payload: '본문' }] : [] }), { status: 200 });
      asked.push(url.searchParams.get('since_version') ?? 'recent');
      return answers.shift()!;
    }) as unknown as typeof fetch;
    const again = async (): Promise<void> => {
      await act(async () => { useSSEStore.getState().markResync(); });
      await flush();
    };
    await act(async () => { root.render(createElement(Harness, { sid: 's4' })); });
    await flush();
    const held = api.turns;
    expect((held[0]!.tool_calls as Array<{ payload?: string }>)[0]!.payload).toBe('본문');

    await again();
    expect(api.turns).toBe(held); // 바뀐 것이 없으면 배열도 그대로 — 이 값을 보는 계산이 돌지 않는다
    await again();
    expect(api.turns.map((t) => [t.turn_id, t.turn_index])).toEqual([['T4', 4], ['T3', 3], ['T2', 2]]);
    expect(api.turns[2]).toBe(held[1]);
    expect(api.turns[1]!.tool_calls).toEqual([row('c', { payload: '본문' }), row('d')]);
    const merged = api.turns;
    await again(); // 실패
    await again();
    expect(api.turns).toBe(merged);
    expect(asked).toEqual(['recent', 'k.1', 'k.1', 'k.2', 'k.2']);
  });

  it('첫 조회가 실패하면 로딩을 풀고 loadFailed 를 올린다', async () => {
    mode = 'fail';
    await act(async () => { root.render(createElement(Harness, { sid: 's2' })); });
    await flush();
    expect(api.loading).toBe(false);
    expect(api.loadFailed).toBe(true);
    expect(api.turns).toEqual([]);
  });
});

describe('useSessionDetail — 다른 세션으로 바꿀 때', () => {
  let container: HTMLElement;
  let root: Root;
  let api: ReturnType<typeof useSessionDetail>;
  /** 렌더마다 그 세션으로 그려진 턴 — 한 번이라도 섞이면 잡는다. */
  let seen: { sid: string; turns: string[] }[] = [];
  let urls: string[] = [];
  let answer: Record<string, (r: Response) => void> = {};

  function Harness({ sid }: { sid: string }) {
    api = useSessionDetail(sid);
    seen.push({ sid, turns: api.turns.map((t) => t.turn_id) });
    return null;
  }
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
  };
  const show = async (sid: string): Promise<void> => {
    await act(async () => { root.render(createElement(Harness, { sid })); });
    await flush();
  };
  const reply = async (sid: string, r: Response): Promise<void> => {
    await act(async () => { answer[sid]!(r); });
    await flush();
  };

  beforeEach(() => {
    useSSEStore.setState({ ...initialSSEState, feed: [], proxyFeed: [], sessions: [] });
    seen = [];
    urls = [];
    answer = {};
    globalThis.fetch = vi.fn((u: unknown) => {
      const url = String(u);
      urls.push(url);
      const sid = /sessions\/([^/]+)\/turns\?/.exec(url)?.[1];
      if (!sid) return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
      return new Promise<Response>((res) => { answer[sid] = res; });
    }) as unknown as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('새 응답이 올 때까지 앞 세션의 턴을 보이지 않고 불러오는 중으로 둔다', async () => {
    await show('s1');
    await reply('s1', ok([{ turn_id: 'A1', turn_index: 1 }]));
    expect(api.turns.map((t) => t.turn_id)).toEqual(['A1']);

    await show('s2'); // 서버가 아직 답하지 않았다
    expect(seen.filter((r) => r.sid === 's2' && r.turns.includes('A1'))).toEqual([]);
    expect(api.activeTurn).toBeNull();
    expect(api.prologue).toEqual([]);
    expect(api.loading).toBe(true);
    // 새 세션 주소로 앞 세션 턴의 본문을 묻지 않는다.
    expect(urls.filter((u) => u.includes('/sessions/s2/turns/A1'))).toEqual([]);

    await reply('s2', ok([{ turn_id: 'B1', turn_index: 1 }]));
    expect(api.turns.map((t) => t.turn_id)).toEqual(['B1']);
    expect(api.loading).toBe(false);
  });

  it('앞 세션에서 난 실패를 새 세션에 붙이지 않는다', async () => {
    await show('s1');
    await reply('s1', new Response('down', { status: 503 }));
    expect(api.loadFailed).toBe(true);
    await show('s2');
    expect(api.loadFailed).toBe(false);
    expect(api.loading).toBe(true);
  });
});
