/**
 * useSessionsContext — 세션 목록 컨텍스트 % 받기와 실시간 다시 받기(ux-clarity F1).
 *
 * 왜: 진행 중 세션의 컨텍스트는 요청마다 바뀌고, 압축하면 떨어진다. 목록을 처음 그린 값에 멈추면
 *   '압축 임박' 경고가 늦거나 압축 뒤에도 남는다.
 * 검증: 처음 한 번 받기, 목록 세션의 새 proxy 요청·압축 신호에 다시 받기(신호가 이어져도 주기마다 한 번),
 *   목록 밖 세션 신호 무시.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSSEStore, initialSSEState } from '../../../stores/sse-store';
import { useSessionsContext } from '../use-sessions-context';
import { MIN_GAP_MS } from '../../../lib/live-pace';
import type { NewProxyRequestEvent } from '../../../schema/sse-schema';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;
let latest: Record<string, unknown> = {};
let IDS = ['s1', 's2'];

function Probe(): null {
  latest = useSessionsContext(IDS);
  return null;
}

function proxyFor(sessionId: string, id: string): NewProxyRequestEvent {
  return { source: 'proxy', id, session_id: sessionId, timestamp: 1, method: 'POST', path: '/v1/messages' } as unknown as NewProxyRequestEvent;
}

async function flush(): Promise<void> {
  await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
}

beforeEach(async () => {
  vi.useFakeTimers();
  useSSEStore.setState({ ...initialSSEState });
  IDS = ['s1', 's2'];
  let n = 0;
  fetchMock = vi.fn(async () => {
    n += 1;
    return new Response(JSON.stringify({ success: true, data: { s1: { latest_pct: n / 10, stage: null, awaiting_post_compact: false } } }));
  });
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Probe />));
  await flush();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('useSessionsContext', () => {
  it('처음에 목록 id 묶음으로 한 번 받는다', () => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/sessions/context?ids=s1%2Cs2');
    expect((latest.s1 as { latest_pct: number }).latest_pct).toBe(0.1);
  });

  it('목록 세션의 새 proxy 요청에 한 주기 뒤 다시 받는다', async () => {
    act(() => {
      useSSEStore.getState().applyNewProxyRequest(proxyFor('s2', 'p1'));
      useSSEStore.getState().applyNewProxyRequest(proxyFor('s1', 'p2'));
    });
    act(() => { vi.advanceTimersByTime(MIN_GAP_MS); });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((latest.s1 as { latest_pct: number }).latest_pct).toBe(0.2);
  });

  it('신호가 주기보다 촘촘히 이어져도 주기마다 받는다(밀려서 영영 안 받는 일 없음)', async () => {
    for (let i = 0; i < 8; i++) {
      act(() => { useSSEStore.getState().applyNewProxyRequest(proxyFor('s1', `q${i}`)); });
      act(() => { vi.advanceTimersByTime(MIN_GAP_MS / 2); });
      await flush();
    }
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it('목록에 새 세션이 하나 생겨도 이미 받은 세션의 값은 꺼지지 않는다', async () => {
    fetchMock.mockImplementationOnce(() => new Promise<Response>(() => {})); // 새 목록의 답은 아직 오지 않았다
    IDS = ['new', ...IDS];
    act(() => root.render(<Probe />));
    expect(String(fetchMock.mock.calls.at(-1)![0])).toBe('/api/sessions/context?ids=new%2Cs1%2Cs2');
    expect((latest.s1 as { latest_pct: number } | undefined)?.latest_pct).toBe(0.1);
  });

  it('압축 시작 신호에 다시 받는다', async () => {
    act(() => { useSSEStore.getState().applySessionUpdate({ session_id: 's1', action: 'compacting' }); });
    act(() => { vi.advanceTimersByTime(MIN_GAP_MS); });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('목록 밖 세션의 신호는 무시한다', async () => {
    act(() => { useSSEStore.getState().applyNewProxyRequest(proxyFor('other', 'z1')); });
    act(() => { vi.advanceTimersByTime(MIN_GAP_MS); });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe('끊겼다 다시 이으면', () => {
    const later = async (ms: number): Promise<void> => { act(() => { vi.advanceTimersByTime(ms); }); await flush(); };

    it('그동안의 기록은 오지 않으므로 한 번 다시 받는다', async () => {
      act(() => { useSSEStore.getState().markResync(); });
      await later(MIN_GAP_MS);
      await later(60_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect((latest.s1 as { latest_pct: number }).latest_pct).toBe(0.2);
    });

    it('새로 읽은 목록이 달라도, 이어서 기록이 와도 한 번이다', async () => {
      act(() => { useSSEStore.getState().markResync(); });
      await later(100);
      IDS = ['new', ...IDS];
      act(() => root.render(<Probe />));
      await later(60_000);
      expect(fetchMock.mock.calls.map(([u]) => String(u))).toEqual(['/api/sessions/context?ids=s1%2Cs2', '/api/sessions/context?ids=new%2Cs1%2Cs2']);
      act(() => {
        useSSEStore.getState().markResync();
        useSSEStore.getState().applyNewProxyRequest(proxyFor('s1', 'p9'));
      });
      await later(60_000);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
  });
});
