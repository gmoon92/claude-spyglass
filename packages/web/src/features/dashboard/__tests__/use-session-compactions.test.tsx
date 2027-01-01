/**
 * use-session-compactions.test.tsx — 컨텍스트 차트용 압축 이력 훅.
 *
 * 검증 핵심:
 *  - 세션이 정해지면 /api/sessions/:id/compactions 를 한 번 받는다(세션 없으면 받지 않고 빈 배열).
 *  - 이 세션의 압축 시작 신호(session_update 'compacting')가 오면 디바운스 뒤 다시 받는다.
 *  - 마지막 압축이 측정 대기(post_tokens null)일 때만 이 세션의 새 proxy 요청에 다시 받는다 — 압축 후 값을 채우려고.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSSEStore, initialSSEState } from '../../../stores/sse-store';
import type { NewProxyRequestEvent } from '../../../schema/sse-schema';
import { useSessionCompactions, COMPACTIONS_REFRESH_MS } from '../use-session-compactions';
import type { ContextCompaction } from '../context-chart-data';
import { ensureDom } from '../../../test-support/ensure-dom';

let container: HTMLElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;
let serverData: ContextCompaction[] = [];
let latest: ContextCompaction[] = [];

function Probe({ sessionId }: { sessionId: string | null }) {
  latest = useSessionCompactions(sessionId);
  return null;
}

const PENDING: ContextCompaction = { at: 1, completed_at: 2, trigger: 'auto', pre_tokens: 900_000, post_tokens: null, window_max: 1_000_000 };
const DONE: ContextCompaction = { ...PENDING, post_tokens: 60_000 };

function proxyFor(sessionId: string, id: string): NewProxyRequestEvent {
  return { source: 'proxy', id, session_id: sessionId, timestamp: 1, method: 'POST', path: '/v1/messages' } as unknown as NewProxyRequestEvent;
}

async function flush(): Promise<void> {
  await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
}

async function mount(sessionId: string | null): Promise<void> {
  act(() => root.render(<Probe sessionId={sessionId} />));
  await flush();
}

async function tick(): Promise<void> {
  act(() => { vi.advanceTimersByTime(COMPACTIONS_REFRESH_MS); });
  await flush();
}

beforeEach(() => {
  ensureDom();
  vi.useFakeTimers();
  useSSEStore.setState({ ...initialSSEState });
  serverData = [];
  latest = [];
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: serverData })));
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('useSessionCompactions', () => {
  it('세션이 없으면 받지 않고 빈 배열', async () => {
    await mount(null);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(latest).toEqual([]);
  });

  it('세션이 정해지면 한 번 받는다', async () => {
    serverData = [DONE];
    await mount('s1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/sessions/s1/compactions');
    expect(latest).toEqual([DONE]);
  });

  it('압축 시작 신호에 다시 받는다', async () => {
    await mount('s1');
    serverData = [PENDING];
    act(() => { useSSEStore.getState().applySessionUpdate({ session_id: 's1', action: 'compacting' }); });
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(latest).toEqual([PENDING]);
  });

  it('측정 대기 압축이 있으면 새 proxy 요청에 다시 받아 압축 후 값을 채운다', async () => {
    serverData = [PENDING];
    await mount('s1');
    serverData = [DONE];
    act(() => { useSSEStore.getState().applyNewProxyRequest(proxyFor('s1', 'p1')); });
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(latest).toEqual([DONE]);
  });

  it('측정 대기 압축이 없으면 proxy 요청에는 다시 받지 않는다', async () => {
    serverData = [DONE];
    await mount('s1');
    act(() => { useSSEStore.getState().applyNewProxyRequest(proxyFor('s1', 'p1')); });
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('앞의 압축만 비어 있으면 proxy 요청에 다시 받지 않는다 — 끝내 채워지지 않는다', async () => {
    serverData = [PENDING, { ...DONE, at: 3, completed_at: 4 }];
    await mount('s1');
    act(() => { useSSEStore.getState().applyNewProxyRequest(proxyFor('s1', 'p1')); });
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('끊겼다 다시 이으면 한 번 다시 받는다 — 그동안의 압축 신호는 오지 않는다', async () => {
    await mount('s1');
    serverData = [DONE];
    act(() => { useSSEStore.getState().markResync(); });
    await tick();
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(latest).toEqual([DONE]);
  });
});
