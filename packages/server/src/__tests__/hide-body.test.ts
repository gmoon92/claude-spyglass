/** hide-body.test.ts — 화면으로 나가는 답에서 비밀번호와 키의 값만 가려진다. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { HIDDEN } from '@spyglass/types';
import { jsonResponse } from '../routes/_shared';
import { broadcastUpdate, closeAllConnections, getConnectionCount, sseRouter } from '../sse';

const KEY = 'sk-sample-not-real-0123456789';
const LONG = `${'글 '.repeat(300)}password=hunter-22 ${'뒤 '.repeat(300)}`;

describe('jsonResponse', () => {
  it('글자 값만 가리고 칸 이름, 수, 모양은 그대로 둔다', async () => {
    const data = { password: 12, [KEY]: null, rows: [{ text: `키는 ${KEY} 이다`, n: 1.5, ok: true }, '그냥 글'], at: new Date(0) };
    expect(await jsonResponse({ success: true, data }).json()).toEqual({
      success: true, data: { password: 12, [KEY]: null, rows: [{ text: `키는 ${HIDDEN} 이다`, n: 1.5, ok: true }, '그냥 글'], at: '1970-01-01T00:00:00.000Z' },
    });
  });

  it('받은 것을 고치지 않는다 — 들고 있는 값으로 찾기와 묶기를 한다', () => {
    const data = { rows: [{ text: KEY }] };
    jsonResponse({ success: true, data });
    expect(data).toEqual({ rows: [{ text: KEY }] });
  });

  it('글 속의 JSON 은 가린 뒤에도 풀린다', async () => {
    const payload = JSON.stringify({ tool_input: { command: `export API_KEY="${KEY}" && echo 'token: "a1b2c3d4e5"'` } });
    const { data } = await jsonResponse({ success: true, data: { payload } }).json() as { data: { payload: string } };
    expect(data.payload).not.toContain(KEY);
    expect(JSON.parse(data.payload).tool_input.command).toStartWith('export API_KEY=');
  });

  it('긴 글은 다시 나갈 때도 같게 가려진다', async () => {
    const send = async () => (await jsonResponse({ success: true, data: [LONG, `${LONG}.`] }).json() as { data: string[] }).data;
    const first = await send();
    expect(first[0]).toBe(LONG.replace('hunter-22', HIDDEN));
    expect(await send()).toEqual(first);
  });
});

describe('실시간 연결', () => {
  let server: ReturnType<typeof Bun.serve>;
  beforeEach(() => { server = Bun.serve({ port: 0, idleTimeout: 0, fetch: sseRouter }); });
  afterEach(async () => { closeAllConnections(); await server.stop(true); });

  it('새 기록의 글도 가려 보낸다', async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/events`);
    while (getConnectionCount() === 0) await Bun.sleep(5);
    broadcastUpdate({ type: 'new_request', data: { preview: `키는 ${KEY}` } });
    let got = '';
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      got += new TextDecoder().decode(chunk);
      if (got.includes('new_request')) break;
    }
    expect(got).toContain(HIDDEN);
    expect(got).not.toContain(KEY);
  });
});
