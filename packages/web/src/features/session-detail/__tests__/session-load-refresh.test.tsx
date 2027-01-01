/**
 * session-load-refresh.test.tsx — useSessionLoad 가 선택 세션의 새 요청·압축 신호에 anomaly 를 다시 받는지.
 *
 * 왜: 세션 상세 헤더의 컨텍스트 배지는 세션을 고를 때 한 번만 받아 와서, 압축 뒤에도 화면을 다시 고르기 전까지
 * 압축 전 사용률이 남았다. 이 세션의 new_proxy_request(현재 값이 바뀜)와 session_update 'compacting'(압축 시작)
 * 신호가 오면 잠시 모았다가 한 번 다시 받아야 한다.
 *
 * 전략: jsdom + createRoot/act 로 훅을 마운트하고 fetch 를 가짜로 바꿔 호출 횟수를 센다. 디바운스는 가짜 타이머로 넘긴다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSSEStore, initialSSEState } from '../../../stores/sse-store';
import type { NewProxyRequestEvent } from '../../../schema/sse-schema';
import { buildContextDonut, isAwaitingPostCompact } from '../../dashboard/detail-chart-data';
import { useSessionLoad, type SessionAnomalies } from '../detail-view';
import { MIN_GAP_MS } from '../../../lib/live-pace';
import { ensureDom } from '../../../test-support/ensure-dom';

let container: HTMLElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;
const received: SessionAnomalies[] = [];

// 호출부(SessionDetailContainer)처럼 안정된 콜백을 넘긴다 — 매 렌더 새 함수면 초기 로드가 다시 돈다.
const onAnomalies = (a: SessionAnomalies): void => { received.push(a); };

function Probe({ sessionId, refreshKey }: { sessionId: string; refreshKey?: number }) {
  useSessionLoad(sessionId, { onAnomalies, refreshKey });
  return null;
}

function proxyFor(sessionId: string, id: string): NewProxyRequestEvent {
  return { source: 'proxy', id, session_id: sessionId, timestamp: 1, method: 'POST', path: '/v1/messages' } as unknown as NewProxyRequestEvent;
}

/** fetch 가 돌려준 Promise 들이 끝나도록 마이크로태스크를 비운다. */
async function flush(): Promise<void> {
  await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
}

beforeEach(async () => {
  ensureDom();
  vi.useFakeTimers();
  useSSEStore.setState({ ...initialSSEState });
  received.length = 0;
  let n = 0;
  fetchMock = vi.fn(async () => {
    n += 1;
    return new Response(JSON.stringify({ data: { anomalies: { context_saturation: { stage: null, latest_pct: n / 100 } } } }));
  });
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Probe sessionId="s1" />));
  await flush();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('useSessionLoad — 실시간 다시 받기', () => {
  it('처음 마운트 시 한 번 받는다', () => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(received).toHaveLength(1);
  });

  it('이 세션의 새 proxy 요청이 연달아 와도 디바운스 뒤 한 번만 다시 받는다', async () => {
    act(() => {
      useSSEStore.getState().applyNewProxyRequest(proxyFor('s1', 'p1'));
      useSSEStore.getState().applyNewProxyRequest(proxyFor('s1', 'p2'));
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(MIN_GAP_MS); });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((received.at(-1)?.contextSaturation as { latest_pct: number }).latest_pct).toBe(0.02);
  });

  it('다른 세션의 proxy 요청에는 반응하지 않는다', async () => {
    act(() => { useSSEStore.getState().applyNewProxyRequest(proxyFor('other', 'p9')); });
    act(() => { vi.advanceTimersByTime(MIN_GAP_MS); });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("이 세션의 압축 시작(session_update 'compacting')에 다시 받는다", async () => {
    act(() => {
      useSSEStore.getState().applySessionUpdate({ session_id: 's1', action: 'compacting' });
    });
    act(() => { vi.advanceTimersByTime(MIN_GAP_MS); });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  const pass = async (): Promise<void> => {
    await flush();
    for (let i = 0; i < 4; i += 1) {
      act(() => { vi.advanceTimersByTime(MIN_GAP_MS / 2); });
      await flush();
    }
  };

  it('실시간 연결을 다시 이으면 새 기록이 없어도 다시 받는다 — 끊긴 동안의 신호는 다시 오지 않는다', async () => {
    act(() => { useSSEStore.getState().markResync(); });
    await pass();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((received.at(-1)?.contextSaturation as { latest_pct: number }).latest_pct).toBe(0.02);
  });

  it('다시 이으며 턴이 늘고 새 요청까지 이어 와도 한 번만 받는다', async () => {
    act(() => { useSSEStore.getState().markResync(); });
    act(() => root.render(<Probe sessionId="s1" refreshKey={1} />));
    act(() => { useSSEStore.getState().applyNewProxyRequest(proxyFor('s1', 'p1')); });
    await pass();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('도넛 흐름 — 압축 시작에 측정 대기로, 다음 proxy 요청에 압축 후 값으로 바뀐다', async () => {
    const L = { used: 'u', free: 'f' };
    const sat = (c: Record<string, unknown>) =>
      new Response(JSON.stringify({ data: { anomalies: { context_saturation: c } } }));
    fetchMock.mockImplementationOnce(async () =>
      sat({ latest_context_tokens: 965_923, latest_pct: 0.966, awaiting_post_compact: true }));
    act(() => { useSSEStore.getState().applySessionUpdate({ session_id: 's1', action: 'compacting' }); });
    act(() => { vi.advanceTimersByTime(MIN_GAP_MS); });
    await flush();
    const waiting = received.at(-1)!.contextSaturation;
    expect(isAwaitingPostCompact(waiting)).toBe(true);
    expect(buildContextDonut(waiting, L)).toEqual([]);

    fetchMock.mockImplementationOnce(async () =>
      sat({ latest_context_tokens: 67_217, latest_pct: 0.067217, awaiting_post_compact: false }));
    act(() => { useSSEStore.getState().applyNewProxyRequest(proxyFor('s1', 'after-compact')); });
    act(() => { vi.advanceTimersByTime(MIN_GAP_MS); });
    await flush();
    const after = received.at(-1)!.contextSaturation;
    expect(isAwaitingPostCompact(after)).toBe(false);
    expect(buildContextDonut(after, L)[0]).toMatchObject({ id: 'context-used', tokens: 67_217 });
  });
});
