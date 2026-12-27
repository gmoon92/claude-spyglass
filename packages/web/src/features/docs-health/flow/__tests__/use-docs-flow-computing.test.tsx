/**
 * 연계 흐름 읽기 — 서버가 계산 중(202)일 때 서버의 계산 제한(180초)까지 기다리고, 넘으면 읽지 못함으로 끝낸다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useDocsFlow, type DocsFlowState } from '../use-docs-flow';
import { ensureDom } from '../../../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let latest: DocsFlowState | undefined;
function Probe(): null { latest = useDocsFlow({}); return null; }

describe('useDocsFlow — 계산 중', () => {
  let container: HTMLDivElement;
  let root: Root;
  const fetchMock = vi.fn(async () =>
    new Response(JSON.stringify({ success: true, status: 'computing', retry_after_ms: 5000 }), { status: 202 }));
  const advance = async (ms: number): Promise<void> => {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  };
  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockClear();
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

  it('170초에는 아직 기다리고, 180초를 넘으면 읽지 못함이 되어 더 읽지 않는다', async () => {
    await act(async () => { root.render(<Probe />); });
    await advance(170_000);
    expect(latest?.status).toBe('loading');
    await advance(20_000);
    expect(latest?.status).toBe('unreadable');
    const calls = fetchMock.mock.calls.length;
    await advance(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it('지난 값만 계속 오면 180초까지만 다시 읽고 보던 값을 둔다', async () => {
    const flow = { range: { from: 1, to: 2 }, nodes: [], edges: [], dropped: [], unknown_turns: 0 };
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true, status: 'stale', data: flow, retry_after_ms: 5000 }), { status: 200 }));
    await act(async () => { root.render(<Probe />); });
    await advance(170_000);
    expect(latest?.status).toBe('ready');
    const waiting = fetchMock.mock.calls.length;
    expect(waiting).toBeGreaterThan(30);
    await advance(20_000);
    const calls = fetchMock.mock.calls.length;
    expect(calls).toBeGreaterThan(waiting);
    await advance(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
    expect(latest?.status).toBe('ready');
  });
});
