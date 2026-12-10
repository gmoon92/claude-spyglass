/**
 * P3(5.0.1) — 세션 상세는 첫 조회와 라이브 재조회(새 요청·재연결마다 turns 전체를 다시 받음) 모두
 * ?payload=0&reminders=new 로 받는다. 서버가 리마인더를 그 턴에 처음 나온 블록만 실어 큰 세션 응답이 26MB → 3MB.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { useSessionDetail } from '../use-session-detail';
import { useSSEStore, initialSSEState } from '../../../stores/sse-store';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
let urls: string[] = [];
function Harness({ sid }: { sid: string }): null { useSessionDetail(sid); return null; }

describe('세션 turns 요청 쿼리', () => {
  let container: HTMLElement;
  let root: Root;
  beforeEach(() => {
    urls = [];
    useSSEStore.setState({ ...initialSSEState, feed: [], proxyFeed: [], sessions: [] });
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = typeof input === 'string' ? input : input.toString();
      urls.push(u);
      return new Response(JSON.stringify({ success: true, data: [{ turn_id: 'T1', turn_index: 1 }], prologue: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    globalThis.fetch = realFetch;
    vi.useRealTimers();
  });

  it('첫 조회와 재연결 뒤 재조회 모두 payload=0&reminders=new', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => { root.render(createElement(Harness, { sid: 's1' })); });
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
    await act(async () => { useSSEStore.getState().markResync(); });
    await act(async () => { vi.advanceTimersByTime(500); });
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
    const turnUrls = urls.filter((u) => /\/turns(\?|$)/.test(u));
    expect(turnUrls.length).toBeGreaterThanOrEqual(2);
    for (const u of turnUrls) {
      const q = new URL(u, 'http://x').searchParams;
      expect(q.get('payload')).toBe('0');
      expect(q.get('reminders')).toBe('new');
    }
  });
});
