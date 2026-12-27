/**
 * SSE 느린 구독자 — 읽지 않는 연결에 쌓이는 양에 상한을 두고, 넘으면 끊어 다시 붙게 한다.
 * 실제 서버와 소켓으로 본다: 읽지 않는 화면, 잘 읽는 화면, 끊긴 뒤 다시 붙은 화면.
 * 화면이 끊긴 줄 알아채는 것은 web use-sse.test.ts · tui use-sse.test.tsx 가 본다.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { broadcastUpdate, closeAllConnections, getConnectionCount, MAX_BACKLOG_BYTES, sseRouter } from '../sse';

const EVENT_BYTES = 100_000;
const emit = (n: number) => broadcastUpdate({ type: 'new_request', data: { n, payload: 'x'.repeat(EVENT_BYTES) } });
const tick = () => new Promise((ok) => setTimeout(ok, 0));
const until = async (done: () => boolean) => { for (let i = 0; i < 500 && !done(); i++) await new Promise((ok) => setTimeout(ok, 10)); };

let server: ReturnType<typeof Bun.serve>;
beforeEach(() => {
  server = Bun.serve({ port: 0, idleTimeout: 0, fetch: sseRouter });
});
afterEach(async () => {
  closeAllConnections();
  await server.stop(true);
});

/** 접속만 하고 읽지 않는 소켓. */
const openStalled = async () => {
  const seen = { bytes: 0 };
  const socket = await Bun.connect({
    hostname: '127.0.0.1', port: server.port!,
    socket: {
      open(s) { s.write('GET /events HTTP/1.1\r\nHost: x\r\n\r\n'); s.pause(); },
      data(_s, d) { seen.bytes += d.length; },
    },
  });
  return { socket, seen };
};

/** 잘 읽는 화면 — new_request 의 data 를 차례로 모은다. (eventsource 패키지는 TUI 테스트가 전역으로 바꿔 끼우므로 쓰지 않는다) */
const openReader = () => {
  const got: Array<{ n: number; payload: string }> = [];
  const stop = new AbortController();
  const ended = (async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/events`, { signal: stop.signal });
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += decoder.decode(chunk, { stream: true });
      const frames = buf.split('\n\n');
      buf = frames.pop()!;
      for (const f of frames) if (f.startsWith('event: new_request')) got.push(JSON.parse(f.slice(f.indexOf('data: ') + 6)).data);
    }
  })().catch(() => {});
  return { got, close: async () => { stop.abort(); await ended; } };
};

describe('SSE 쌓이는 양 상한', () => {
  it('읽지 않는 연결은 상한에서 끊고 쌓인 것을 버리며, 잘 읽는 연결은 빠짐없이 받는다', async () => {
    const { socket, seen } = await openStalled();
    const reader = openReader();
    await until(() => getConnectionCount() === 2);

    const total = Math.ceil((MAX_BACKLOG_BYTES * 2) / EVENT_BYTES);
    let droppedAt = 0;
    for (let n = 1; n <= total; n++) {
      emit(n);
      await tick();
      if (!droppedAt && getConnectionCount() === 1) droppedAt = n * EVENT_BYTES;
    }
    expect(droppedAt).toBeGreaterThan(MAX_BACKLOG_BYTES);
    expect(getConnectionCount()).toBe(1);
    await until(() => reader.got.length === total);
    expect(reader.got.map((d) => d.n)).toEqual(Array.from({ length: total }, (_, i) => i + 1));
    await reader.close();

    // 다시 읽기 시작해도 소켓에 이미 나간 것만 온다 — 쌓아 둔 것은 버렸다.
    socket.resume();
    await Bun.sleep(1000);
    expect(seen.bytes).toBeLessThan(MAX_BACKLOG_BYTES);
    socket.end();
  });

  it('끊을 때 로그를 한 줄만 남기고, 끊긴 화면이 다시 붙으면 새 이벤트를 받는다', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const error = spyOn(ReadableStreamDefaultController.prototype, 'error');
    const { socket } = await openStalled();
    await until(() => getConnectionCount() === 1);
    for (let n = 0; getConnectionCount() === 1 && n < 1000; n++) { emit(n); await tick(); }
    expect(getConnectionCount()).toBe(0);
    expect(warn.mock.calls).toEqual([[expect.stringMatching(/^\[SSE\] Dropped .*8MB behind\)$/)]]);
    expect(error.mock.calls).toEqual([[]]); // 까닭을 넘기면 Bun 이 스택까지 찍는다
    warn.mockRestore();
    error.mockRestore();
    socket.end();

    const again = openReader();
    await until(() => getConnectionCount() === 1);
    emit(7);
    await until(() => again.got.length > 0);
    expect(again.got.map((d) => d.n)).toEqual([7]);
    await again.close();
  });

  it('상한보다 큰 이벤트 하나로는 끊지 않는다', async () => {
    const reader = openReader();
    await until(() => getConnectionCount() === 1);
    broadcastUpdate({ type: 'new_request', data: { payload: 'x'.repeat(MAX_BACKLOG_BYTES + 1) } });
    await until(() => reader.got.length > 0);
    expect(reader.got[0]!.payload.length).toBeGreaterThan(MAX_BACKLOG_BYTES);
    expect(getConnectionCount()).toBe(1);
    await reader.close();
  });
});
