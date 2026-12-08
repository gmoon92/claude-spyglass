/**
 * PreCompact 이벤트(/events) — 압축 시작을 SSE session_update(action 'compacting')로 알린다.
 *
 * 왜: 웹의 세션 상세 배지는 압축이 시작되면 '압축 후 측정 대기' 로 바뀌어야 한다. PreCompact 는 requests 행을
 * 만들지 않아 new_request 가 나가지 않으므로, 이 알림이 없으면 웹이 압축을 알 길이 없다.
 *
 * 격리: 고유 임시 DB + 실제 sseRouter 스트림을 열어 받은 프레임을 읽는다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { unlinkSync } from 'fs';
import { SpyglassDatabase } from '@spyglass/storage';
import { eventsCollectHandler } from '../events';
import { closeAllConnections, sseRouter } from '../sse';

const TEST_DB_PATH = `/tmp/spyglass-events-compact-${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`;

/** 스트림에서 조건에 맞는 session_update 프레임이 올 때까지 읽는다(최대 timeoutMs). */
async function readSessionUpdates(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number,
): Promise<Array<Record<string, unknown>>> {
  const decoder = new TextDecoder();
  const found: Array<Record<string, unknown>> = [];
  let buf = '';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<null>((r) => setTimeout(() => r(null), Math.max(1, deadline - Date.now()))),
    ]);
    if (!chunk || chunk.done) break;
    buf += decoder.decode(chunk.value, { stream: true });
    const frames = buf.split('\n\n');
    buf = frames.pop() ?? '';
    for (const f of frames) {
      if (!f.includes('event: session_update')) continue;
      const line = f.split('\n').find((l) => l.startsWith('data: '));
      if (!line) continue;
      const parsed = JSON.parse(line.slice(6)) as { data?: Record<string, unknown> } & Record<string, unknown>;
      found.push(parsed.data ?? parsed);
    }
    if (found.length > 0) break;
  }
  return found;
}

describe('eventsCollectHandler — PreCompact 브로드캐스트', () => {
  let db: SpyglassDatabase;

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  });

  afterEach(() => {
    closeAllConnections();
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try { unlinkSync(TEST_DB_PATH + suffix); } catch { /* noop */ }
    }
  });

  it('PreCompact 를 받으면 session_update(action compacting) 를 보낸다', async () => {
    const sessionId = `compact-${crypto.randomUUID()}`;
    const res = sseRouter(new Request('http://localhost/events/stream'));
    const reader = res.body!.getReader();

    const post = await eventsCollectHandler(new Request('http://localhost/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hook_event_name: 'PreCompact',
        session_id: sessionId,
        cwd: '/Users/someone/projects/my-app',
        trigger: 'auto',
      }),
    }), db.instance);
    expect(post.status).toBe(200);

    const updates = await readSessionUpdates(reader, 1_000);
    await reader.cancel();
    const compacting = updates.find((u) => u.session_id === sessionId);
    expect(compacting?.action).toBe('compacting');
  });
});
