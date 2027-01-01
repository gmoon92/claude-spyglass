/** routes.ts — 무작위 값을 훅으로 넣고 서버의 모든 주소와 실시간 알림에 남는지 센다. run.ts 가 조각으로 나눠 부른다. */
import { expect, it } from 'bun:test';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProxyRequest, splitConversation, SpyglassDatabase, storeProxyPayloadChunks } from '../../packages/storage/src/index';
import { clear, probe, seed, walk } from '../../packages/server/src/__tests__/every-route';
import { eventsCollectHandler } from '../../packages/server/src/events';
import { handleHookHttpRequest } from '../../packages/server/src/hook/http-entry';
import { sseRouter } from '../../packages/server/src/sse';
import { COUNT, emptyResult, type Left, leftIn, MINE, note } from './seen';

const PER_TALK = 20;
const TO_HOOK = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit'];
/** n 글자의 채움 글. */
const fill = (n: number): string => '가나 다라 '.repeat(Math.ceil(Math.max(n, 0) / 6)).slice(0, Math.max(n, 0));

probe.keys = Object.fromEntries(MINE.map(({ kind, extra }) => [kind, extra.text]));
probe.most = Infinity;
probe.left = (text) => {
  const left = leftIn(text);
  return left.length > 0 ? JSON.stringify(left) : null;
};

it('서버의 모든 주소', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hide-routes-')));
  const dbPath = join(dir, 'a.db');
  const db = new SpyglassDatabase({ dbPath, autoInit: true });
  const reader = sseRouter(new Request('http://x/events')).body!.getReader();
  let heard = '';
  void (async () => {
    for (let next = await reader.read(); !next.done; next = await reader.read()) heard += new TextDecoder().decode(next.value);
  })();
  await seed(db, dir);

  let clock = Date.now() - 2.5 * 3_600_000;
  const hook = async (session_id: string, hook_event_name: string, over: object): Promise<void> => {
    clock += 15;
    const body = JSON.stringify({ hook_event_name, session_id, cwd: '/work/shop', ...over });
    const req = new Request('http://x/', { method: 'POST', headers: { 'x-spyglass-event-time': String(clock) }, body });
    const res = await (TO_HOOK.includes(hook_event_name) ? handleHookHttpRequest(req, db) : eventsCollectHandler(req, db.instance));
    if (!res.ok) throw new Error(`${hook_event_name}: ${await res.text()}`);
  };

  for (const { at, values } of MINE) for (let from = 0; from < COUNT; from += PER_TALK) {
    const sid = `rand-${at}-${from}`;
    const some = values.slice(from, from + PER_TALK);
    const all = some.map(({ text }) => text).join('\n');
    let n = 0;
    const use = async (tool_name: string, tool_input: object, tool_response: unknown): Promise<void> => {
      const call = { tool_name, tool_input, tool_use_id: `${sid}-${n++}` };
      await hook(sid, 'PreToolUse', call);
      await hook(sid, 'PostToolUse', { ...call, tool_response });
    };
    await hook(sid, 'SessionStart', { source: 'startup' });
    await hook(sid, 'UserPromptSubmit', { prompt: `이 값들을 봐 줘\n${all}\n끝` });
    await use('mcp__db__run', { query: all, note: `앞 ${some[0]!.text} 뒤` }, [{ type: 'text', text: JSON.stringify({ out: all }) }]);
    await use('Write', { file_path: '/work/shop/a.env', content: all }, { type: 'create', filePath: '/work/shop/a.env', content: all, structuredPatch: [] });
    storeCall(db, sid, all, clock);
    for (const [k, { text, secret }] of some.entries()) {
      // 저장할 때는 80(이름표)과 2000(미리 보기)에서, 읽을 때는 200에서도 자른다. 값마다 한 글자씩 옮겨 가운데가 잘리게 한다
      const inside = text.indexOf(secret) + 1 + ((from + k) % secret.length);
      const endsAt = (limit: number): string => `${fill(limit - inside)}${text}`;
      if (k % 4 === 0) await hook(sid, 'UserPromptSubmit', { prompt: endsAt(2_000) });
      const stderr = k % 2 ? JSON.stringify({ cmd: text }).slice(0, 8 + inside) : `${text.slice(0, inside)} 까지 나왔다`;
      await use('Bash', { command: endsAt(k % 2 ? 80 : 200), description: k % 3 ? undefined : endsAt(80) }, { stdout: endsAt(2_000), stderr });
    }
  }

  const walked = await walk(db, dbPath);
  const result = emptyResult();
  result.silent = walked.silent;
  result.where['모든 주소(가린 곳은 가린 글을 준 주소의 수)'] = { asked: walked.asked, hid: walked.hid.size, left: [] };
  for (const line of walked.left) {
    const [route, , ...left] = line.split(' · ');
    (result.where[route!] ??= { asked: 0, hid: 0, left: [] }).left.push(...(JSON.parse(left.join(' · ')) as Left[]));
  }
  for (const line of heard.split('\n')) note(result, '실시간 알림', line);
  writeFileSync(process.env.HIDE_CHECK_OUT!, JSON.stringify(result));
  db.close();
  clear(dir);
  expect(walked.asked).toBeGreaterThan(0);
}, 110_000);

/** Claude 에게 보낸 요청 하나. 값이 지시문, 물음, 도구에 넣은 것, 도구의 답에 모두 든다. */
function storeCall(db: SpyglassDatabase, sid: string, all: string, timestamp: number): void {
  const id = `call-${sid}`;
  const sent = JSON.stringify({
    model: 'model-a', system: [{ type: 'text', text: all }],
    messages: [
      { role: 'user', content: all },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'u', name: 'Bash', input: { command: all } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u', content: all }] },
    ],
  });
  createProxyRequest(db.instance, {
    id, timestamp, method: 'POST', path: '/v1/messages', status_code: 200, model: 'model-a', tokens_input: 50, tokens_output: 10,
    session_id: sid, messages_count: 3, tools_count: 1,
  } as never);
  storeProxyPayloadChunks(db.instance, id, splitConversation(sent)!.chunks, timestamp);
}
