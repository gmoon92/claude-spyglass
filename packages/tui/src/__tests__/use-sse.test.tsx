/**
 * use-sse.test.tsx — 특성화 테스트 (소스 변경 없음, 현재 동작 고정).
 *
 * useSSE 는 node `eventsource` 패키지의 EventSource 를 직접 생성하고,
 * 수신 이벤트를 feedStore 로 push 하며 connection 상태를 노출한다.
 * EventSource 를 FakeEventSource 로 교체하고, renderHook 으로 훅을 마운트해
 * 상태 전이를 발사(emit)로 구동한다.
 *
 * 커버:
 *   - 초기 status='connecting', 버킷 배열 길이 180
 *   - 'open' emit → status='open', flashOk=true
 *   - 'ping' emit → markOpen (status='open')
 *   - 'error' emit → status='reconnecting', es.close() 호출
 *   - 'new_request' emit → feedStore push + lastEventAt 설정 + 버킷 누적
 *   - 깨진 JSON 'new_request' → throw 없이 무시 (push 안 됨)
 *
 * eventsPerSec 같은 1초 interval 기반 값은 실시간 타이머 의존이라
 * 결정적 검증에서 제외 (실제 sleep 금지 원칙). 상태/이벤트 표면만 고정한다.
 */

import { describe, it, expect, afterEach, mock, setSystemTime } from 'bun:test';
import { FakeEventSource, esInstances, resetEsInstances } from './helpers/eventsource-mock';
import { FetchMock, flushAsync } from './helpers/fetch-mock';

// eventsource 패키지를 Fake 로 교체 (파일 전역 1회).
mock.module('eventsource', () => ({ EventSource: FakeEventSource }));

const { useSSE } = await import('../hooks/useSSE');
const { renderHook } = await import('./helpers/render-hook');
const { feedStore } = await import('../stores/feed-store');

afterEach(() => {
  resetEsInstances();
  feedStore.reset([]);
});

const API = 'http://test';

describe('useSSE — 초기 상태', () => {
  it("초기 status='connecting' 이고 버킷 배열 길이는 180", async () => {
    const h = renderHook(() => useSSE(API));
    await flushAsync();
    expect(h.current.status).toBe('connecting');
    expect(h.current.pulseBuckets.length).toBe(180);
    expect(h.current.requestBuckets.length).toBe(180);
    expect(h.current.lastEventAt).toBeNull();
    h.unmount();
  });

  it('EventSource 가 /events URL 로 1개 생성된다', async () => {
    const h = renderHook(() => useSSE(API));
    await flushAsync();
    expect(esInstances.length).toBe(1);
    expect(esInstances[0]!.url).toBe(`${API}/events`);
    h.unmount();
  });
});

describe('useSSE — 상태 전이', () => {
  it("'open' emit → status='open', flashOk=true", async () => {
    const h = renderHook(() => useSSE(API));
    await flushAsync();
    esInstances[0]!.emit('open');
    await flushAsync();
    expect(h.current.status).toBe('open');
    expect(h.current.flashOk).toBe(true);
    h.unmount();
  });

  it("'ping' emit → markOpen (status='open')", async () => {
    const h = renderHook(() => useSSE(API));
    await flushAsync();
    esInstances[0]!.emit('ping');
    await flushAsync();
    expect(h.current.status).toBe('open');
    h.unmount();
  });

  it("'error' emit → status='reconnecting' 이고 es.close() 호출됨", async () => {
    const h = renderHook(() => useSSE(API));
    await flushAsync();
    const es = esInstances[0]!;
    es.emit('error');
    await flushAsync();
    expect(h.current.status).toBe('reconnecting');
    expect(es.closed).toBe(true);
    h.unmount();
  });
});

describe('useSSE — 이벤트 수신', () => {
  it("'new_request' 수신 시 feedStore 에 push 되고 lastEventAt 이 설정된다", async () => {
    feedStore.reset([]);
    const h = renderHook(() => useSSE(API));
    await flushAsync();
    esInstances[0]!.emitData('new_request', {
      id: 'sse-1',
      session_id: 's1',
      tool_name: 'Read',
      tool_detail: 'x.ts',
      event_type: 'tool',
      tokens_total: 42,
      timestamp: Date.now(),
    });
    await flushAsync();
    const snap = feedStore.getSnapshot();
    expect(snap.length).toBe(1);
    expect(snap[0]!.id).toBe('sse-1');
    expect(snap[0]!.tool_name).toBe('Read');
    expect(h.current.lastEventAt).not.toBeNull();
    // 수신 후 status 는 open (markOpen 호출됨).
    expect(h.current.status).toBe('open');
    h.unmount();
  });

  it("data.data 래퍼(중첩) 형태도 언랩해서 push 한다", async () => {
    feedStore.reset([]);
    const h = renderHook(() => useSSE(API));
    await flushAsync();
    esInstances[0]!.emitData('new_request', {
      data: { id: 'sse-wrapped', session_id: 's1', tool_name: 'Edit', event_type: 'tool' },
    });
    await flushAsync();
    const snap = feedStore.getSnapshot();
    expect(snap.length).toBe(1);
    expect(snap[0]!.id).toBe('sse-wrapped');
    expect(snap[0]!.tool_name).toBe('Edit');
    h.unmount();
  });

  it('깨진 JSON 은 throw 없이 무시되어 push 되지 않는다', async () => {
    feedStore.reset([]);
    const h = renderHook(() => useSSE(API));
    await flushAsync();
    expect(() => esInstances[0]!.emit('new_request', { data: '{not valid json' })).not.toThrow();
    await flushAsync();
    expect(feedStore.getSnapshot().length).toBe(0);
    h.unmount();
  });
});

describe('useSSE — 다시 붙은 뒤 빠진 행 채우기', () => {
  it('첫 연결에는 읽지 않고, 끊겼다 다시 붙으면 빠진 행만 시각 순으로 끼운다', async () => {
    const now = Date.now();
    const fm = new FetchMock();
    fm.route('/api/requests?', { json: { success: true, data: [
      { id: 'c', session_id: 's1', timestamp: now + 3 },
      { id: 'b', session_id: 's1', timestamp: now + 2 },
      { id: 'a', session_id: 's1', timestamp: now + 1 },
    ] } });
    const h = renderHook(() => useSSE(API));
    try {
      await flushAsync();
      esInstances[0]!.emit('open');
      // 멈춰 있던 TUI — 서버가 한 시간 전에 보낸 것을 지금 받았다.
      esInstances[0]!.emitData('new_request', { timestamp: now - 3_600_000, data: { id: 'a', session_id: 's1', timestamp: now + 1, payload: '본문' } });
      await flushAsync();
      expect(fm.callCount('/api/requests')).toBe(0);

      esInstances[0]!.emit('error');
      await flushAsync(1100); // 첫 재시도 간격 1초
      esInstances[1]!.emit('open');
      esInstances[1]!.emitData('new_request', { id: 'd', session_id: 's1', timestamp: now + 4 });
      await flushAsync();
      expect(fm.callCount('/api/requests')).toBe(1);
      const from = Number(new URL(fm.calls[0]!).searchParams.get('from'));
      expect(from).toBeLessThan(now - 3_600_000);
      const rows = feedStore.getSnapshot();
      expect(rows.map((r) => r.id)).toEqual(['d', 'c', 'b', 'a']);
      expect(rows[3]!.payload).toBe('본문');
    } finally {
      h.unmount();
      fm.restore();
    }
  });

  // 규칙의 나머지(답이 없을 때, 답한 뒤 핑이 올 때)는 web use-sse.test.ts 가 같은 함수로 본다.
  it('25초 넘게 조용하면 /health 를 묻고, 답이 없으면 두고 답하는데도 조용하면 버리고 다시 붙는다', async () => {
    const fm = new FetchMock();
    fm.route('/health', { reject: new TypeError('refused') });
    const h = renderHook(() => useSSE(API));
    try {
      await flushAsync();
      esInstances[0]!.emit('open');
      setSystemTime(new Date(Date.now() + 24_000));
      esInstances[0]!.emit('ping');
      await flushAsync(1100); // 1초마다 살핀다
      expect(fm.calls).toEqual([]);
      setSystemTime(new Date(Date.now() + 26_000));
      await flushAsync(1100);
      expect(fm.calls[0]).toBe(`${API}/health`);
      expect(esInstances[0]!.closed).toBe(false);

      fm.restore();
      const answering = new FetchMock();
      answering.route('/health', { json: { status: 'ok' } });
      try {
        await flushAsync(12_500); // 살피기 1초 + 핑 기다리기 9초 + 1초 + 재시도 1초
        expect(answering.callCount('/health')).toBe(2);
        expect(esInstances[0]!.closed).toBe(true);
        expect(esInstances).toHaveLength(2);
      } finally {
        answering.restore();
      }
    } finally {
      setSystemTime();
      h.unmount();
      fm.restore();
    }
  }, 20_000);

  it('얼려 둔 피드에는 넣지 않고 빠진 수로 센다', () => {
    feedStore.setFreeze(true);
    feedStore.fill([{ id: 'x', session_id: 's1', timestamp: 1 } as never]);
    expect(feedStore.getSnapshot()).toHaveLength(0);
    expect(feedStore.setFreeze(false)).toBe(1);
  });
});
