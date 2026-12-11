/**
 * 프록시가 요청 본문의 중단 결과를 Skill·Agent 호출 행에 잇는지(5.1 K12) — 끝에서 끝까지.
 *
 * 사용자가 에이전트를 멈추면 훅에는 PreToolUse 행(pre_tool)만 남는다. 다음 요청의 마지막 사용자 메시지가
 * [오류 결과, 중단 표식, 새 부탁] 을 싣고 오면, 프록시 저장 트랜잭션이 같은 세션·같은 tool_use_id 행을 중단으로 표시한다.
 * 가짜 upstream(Bun.serve, 127.0.0.1)으로 handleProxy 를 그대로 부른다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-interrupt-persist-${SUFFIX}.db`);
const SESSION = 'sess-interrupt-1';

let upstream: ReturnType<typeof Bun.serve>;
let db: SpyglassDatabase;
let handleProxy: (req: Request, url: URL, db: import('bun:sqlite').Database) => Promise<Response>;
const savedUpstream = process.env.ANTHROPIC_UPSTREAM_URL;

const MESSAGE = {
  id: 'msg_fake', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
  content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn',
  usage: { input_tokens: 3, output_tokens: 1 },
};

beforeAll(async () => {
  upstream = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () => new Response(JSON.stringify(MESSAGE), { headers: { 'content-type': 'application/json', 'request-id': 'req_fake' } }),
  });
  process.env.ANTHROPIC_UPSTREAM_URL = `http://127.0.0.1:${upstream.port}`;
  ({ handleProxy } = await import('../handler'));
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: SESSION, project_name: 'hub', started_at: 1 });
  createRequest(db.instance, {
    id: 'pre-agent', session_id: SESSION, turn_id: `${SESSION}-T1`, timestamp: Date.now() - 5_000,
    type: 'tool_call', tool_name: 'Agent', tool_detail: 'Explore', tool_use_id: 'toolu_agent',
    event_type: 'pre_tool', tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
  } as never);
});

afterAll(() => {
  if (savedUpstream === undefined) delete process.env.ANTHROPIC_UPSTREAM_URL;
  else process.env.ANTHROPIC_UPSTREAM_URL = savedUpstream;
  upstream?.stop(true);
  db?.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

describe('프록시 → requests.tool_interrupted', () => {
  it('마지막 사용자 메시지의 중단 결과가 같은 세션의 대기 중 에이전트 행을 중단으로 표시한다', async () => {
    const url = new URL('http://127.0.0.1:45999/v1/messages?beta=true');
    const body = JSON.stringify({
      model: 'claude-haiku-5-5', max_tokens: 8, stream: false, tools: [{ name: 'Agent' }],
      messages: [
        { role: 'user', content: 'start' },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: {} }] },
        { role: 'user', content: [
          { type: 'tool_result', tool_use_id: 'toolu_agent', is_error: true, content: "The user doesn't want to proceed with this tool use." },
          { type: 'text', text: '[Request interrupted by user for tool use]\n' },
          { type: 'text', text: '다른 걸 해 줘' },
        ] },
      ],
    });
    const res = await handleProxy(new Request(url, {
      method: 'POST', body, headers: { 'content-type': 'application/json', 'x-claude-code-session-id': SESSION },
    }), url, db.instance);
    await res.text();
    let v: number | null = null;
    for (let i = 0; i < 100 && v !== 1; i++) {
      v = (db.instance.query("SELECT tool_interrupted AS v FROM requests WHERE id = 'pre-agent'").get() as { v: number | null }).v;
      if (v !== 1) await Bun.sleep(20);
    }
    expect(v).toBe(1);
  });
});
