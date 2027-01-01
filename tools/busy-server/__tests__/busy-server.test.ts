import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { parseSSEMessage } from '../../../packages/web/src/schema/sse-schema';
import { serve } from '../busy-server';

/** 다음 new_request 를 서버가 보낸 그대로. */
async function nextRequest(url: string, move: () => void): Promise<string> {
  const stop = new AbortController();
  const res = await fetch(`${url}/events`, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(3_000)]) });
  let text = '';
  let moved = false;
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error('새 기록을 알리기 전에 끊겼다');
    text += value;
    if (!moved) { moved = true; move(); }
    const found = /event: new_request\ndata: (.+)\n\n/.exec(text);
    if (found) { stop.abort(); return found[1]; }
  }
}

describe('지어낸 기록의 서버', () => {
  let server: ReturnType<typeof serve>;
  beforeAll(() => { server = serve(0, 'normal'); });
  afterAll(() => server.stop());

  test('새 기록의 알림이 창의 검사를 지난다', async () => {
    const seen = parseSSEMessage('new_request', await nextRequest(server.url, () => server.days.step()));
    expect(seen).toMatchObject({ ok: true, data: { session_id: 's0', tokens_total: 20_000 } });
  });

  test('방금 끝난 대화는 파일을 고친 것으로 하루 그림에 남는다', async () => {
    server.days.done(4);
    const { data } = await (await fetch(`${server.url}/api/picture/day?range=day`)).json() as { data: { alive: { done: { talkId: string; files: number }[] } } };
    expect(data.alive.done.at(-1)).toMatchObject({ talkId: 's4', files: 1 });
  });
});
