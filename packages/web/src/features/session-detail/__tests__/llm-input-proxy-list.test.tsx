/**
 * useLlmInput — 세션 [대화] 탭 proxy 목록 (버그 H1)
 *
 * - 서버는 상한(500)을 넘는 세션에서 가장 최근 500건을 오름차순으로 주고 meta.session_total 을 싣는다.
 *   훅은 그 전체 건수를 proxyTotal 로 넘겨 칩 번호가 세션 기준("643건 중 643번째")이 되게 한다.
 * - 실시간(SSE)으로 온 새 요청은 오름차순 목록의 **끝**에 붙는다. 앞에 붙이면 새 요청이 "1번째"가 되고
 *   기존 번호가 하나씩 밀렸다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { useLlmInput } from '../use-detail-aux';
import { useSSEStore, initialSSEState } from '../../../stores/sse-store';
import type { NewProxyRequestEvent } from '../../../schema/sse-schema';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;

function listResponse(rows: { id: string; timestamp: number }[], sessionTotal?: number): Response {
  const meta: Record<string, number> = { total: rows.length, limit: 500 };
  if (sessionTotal !== undefined) meta.session_total = sessionTotal;
  return new Response(JSON.stringify({ success: true, data: rows, meta }), { status: 200 });
}

describe('useLlmInput — 상한을 넘는 세션의 proxy 목록', () => {
  let container: HTMLElement;
  let root: Root;
  let api: ReturnType<typeof useLlmInput>;
  let listBody: () => Response;

  function Harness({ sid }: { sid: string }) {
    api = useLlmInput(sid, true);
    return null;
  }
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
  };

  beforeEach(() => {
    useSSEStore.setState({ ...initialSSEState, feed: [], proxyFeed: [], sessions: [] });
    // 운영 조건: 643건 세션, 서버가 최근 500건(144~643번째)을 준다.
    const rows = Array.from({ length: 500 }, (_, i) => ({ id: `p${i + 144}`, timestamp: 1000 + i + 144 }));
    listBody = () => listResponse(rows, 643);
    globalThis.fetch = vi.fn(async (url: unknown) => {
      if (String(url).startsWith('/api/proxy-requests?')) return listBody();
      return new Response(JSON.stringify({ data: null }), { status: 200 });
    }) as unknown as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    globalThis.fetch = realFetch;
  });

  it('가장 최근 요청을 고르고 세션 전체 건수를 넘긴다', async () => {
    await act(async () => { root.render(createElement(Harness, { sid: 's1' })); });
    await flush();
    expect(api.proxyList).toHaveLength(500);
    expect(api.requestId).toBe('p643');
    expect(api.proxyTotal).toBe(643);
  });

  it('session_total 이 없는 응답은 받은 건수를 전체로 본다', async () => {
    listBody = () => listResponse([{ id: 'a', timestamp: 1 }, { id: 'b', timestamp: 2 }]);
    await act(async () => { root.render(createElement(Harness, { sid: 's1' })); });
    await flush();
    expect(api.proxyTotal).toBe(2);
    expect(api.requestId).toBe('b');
  });

  it('실시간으로 온 새 요청은 목록 끝에 붙고 전체 건수가 는다', async () => {
    await act(async () => { root.render(createElement(Harness, { sid: 's1' })); });
    await flush();
    await act(async () => {
      useSSEStore.getState().applyNewProxyRequest({ id: 'p644', session_id: 's1', timestamp: 9_999 } as unknown as NewProxyRequestEvent);
    });
    await flush();
    expect(api.proxyList[api.proxyList.length - 1].id).toBe('p644');
    expect(api.proxyList[0].id).toBe('p144');
    expect(api.proxyTotal).toBe(644);
    expect(api.requestId).toBe('p644');
  });

  it('SSE 가 다시 붙으면 끊긴 동안 온 요청을 목록에 채우고 최신으로 옮긴다', async () => {
    listBody = () => listResponse([{ id: 'a', timestamp: 1 }]);
    await act(async () => { root.render(createElement(Harness, { sid: 's1' })); });
    await flush();
    listBody = () => listResponse([{ id: 'a', timestamp: 1 }, { id: 'b', timestamp: 2 }, { id: 'c', timestamp: 3 }]);
    await act(async () => { useSSEStore.getState().markResync(); });
    await flush();
    expect(api.proxyList.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(api.proxyTotal).toBe(3);
    expect(api.requestId).toBe('c');
  });

  it('지난 요청을 골라 보는 중이면 다시 붙어도 선택은 두고 새 요청 수만 올린다. 조회가 실패하면 목록을 비우지 않는다', async () => {
    listBody = () => listResponse([{ id: 'a', timestamp: 1 }, { id: 'b', timestamp: 2 }]);
    await act(async () => { root.render(createElement(Harness, { sid: 's1' })); });
    await flush();
    await act(async () => { api.selectProxy('a'); });
    listBody = () => new Response('', { status: 500 });
    await act(async () => { useSSEStore.getState().markResync(); });
    await flush();
    expect(api.proxyList.map((r) => r.id)).toEqual(['a', 'b']);
    listBody = () => listResponse([{ id: 'a', timestamp: 1 }, { id: 'b', timestamp: 2 }, { id: 'c', timestamp: 3 }]);
    await act(async () => { useSSEStore.getState().markResync(); });
    await flush();
    expect(api.requestId).toBe('a');
    expect(api.pendingNewCount).toBe(1);
  });

  // 5.0.0 S4(디자이너 4 대조): 마지막 요청 원본이 보관 파일에 없어 첫 화면이 빨간 '요청 원본을 읽지 못했습니다' 였다.
  it('처음에는 원본을 읽을 수 있는 가장 최근 요청을 고른다(payload_readable=false 는 건너뛴다)', async () => {
    listBody = () => new Response(JSON.stringify({ success: true, data: [
      { id: 'old', timestamp: 1, payload_readable: true },
      { id: 'mid', timestamp: 2, payload_readable: true },
      { id: 'gone', timestamp: 3, payload_readable: false },
    ], meta: { total: 3, limit: 500 } }), { status: 200 });
    await act(async () => { root.render(createElement(Harness, { sid: 's2' })); });
    await flush();
    expect(api.requestId).toBe('mid');
  });

  it('읽을 수 있는 요청이 하나도 없으면 가장 최근 요청(그 자리에서 읽지 못함을 알린다)', async () => {
    listBody = () => new Response(JSON.stringify({ success: true, data: [
      { id: 'a', timestamp: 1, payload_readable: false },
      { id: 'b', timestamp: 2, payload_readable: false },
    ], meta: { total: 2, limit: 500 } }), { status: 200 });
    await act(async () => { root.render(createElement(Harness, { sid: 's3' })); });
    await flush();
    expect(api.requestId).toBe('b');
  });
});
