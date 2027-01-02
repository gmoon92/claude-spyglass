/** GET /api/usage/tool-calls — 도구 호출과 그 끝 · GET /api/usage/long-talks — 길어진 대화 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LongTalksResponse, ToolCallsResponse } from '@spyglass/types';
import { createEvent, createRequest, createSession, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const NOW = Date.now();
const MIN = 60_000;
const FROM = NOW - 60 * MIN;
const dir = mkdtempSync(join(tmpdir(), 'usage-calls-'));
let db: SpyglassDatabase;

const talk = (id: string): void => { createSession(db.instance, { id, project_name: 'shop', started_at: FROM }); };
function call(id: string, session: string, at: number, open = false): void {
  createRequest(db.instance, {
    id, session_id: session, timestamp: at, type: 'tool_call', event_type: open ? 'pre_tool' : 'tool', tool_name: 'Read', tool_detail: `/shop/${id}.ts`, tool_use_id: `use-${id}`,
    turn_id: `${session}-turn`, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 1,
  } as Parameters<typeof createRequest>[1]);
}
function event(id: string, type: string, session: string, at: number, payload: object = {}): void {
  createEvent(db.instance, { event_id: id, event_type: type, session_id: session, timestamp: at, payload: JSON.stringify(payload) });
}
function prompt(session: string, at: number, preview: string, origin: 'human' | 'auto' = 'human'): void {
  createRequest(db.instance, {
    id: `p-${session}`, session_id: session, timestamp: at, type: 'prompt', event_type: 'prompt', turn_id: `${session}-turn`, preview, prompt_origin: origin,
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
  } as Parameters<typeof createRequest>[1]);
}
/** 모델에 보낸 마지막 요청 — 담긴 길이를 말한다. */
function sent(session: string, at: number, tokens: number): void {
  db.instance.run(
    "INSERT INTO proxy_requests (id, timestamp, method, path, status_code, session_id, model, tokens_input, cache_read_tokens) VALUES (?, ?, 'POST', '/v1/messages', 200, ?, 'claude-opus-4-1', 0, ?)",
    [`x-${session}`, at, session, tokens],
  );
}
const route = async (path: string): Promise<Response> => (await apiRouter(new Request(`http://x/api/usage${path}`), db.instance))!;
const get = async <T>(path: string): Promise<T> => ((await (await route(path)).json()) as { data: T }).data;

beforeAll(() => { db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true }); });
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('GET /api/usage/tool-calls', () => {
  beforeAll(() => {
    for (const id of ['run', 'ask', 'quiet']) talk(id);
    call('before', 'run', FROM - 1);
    call('done', 'run', NOW - 9 * MIN);
    call('failed', 'run', NOW - 8 * MIN, true);
    event('f1', 'PostToolUseFailure', 'run', NOW - 8 * MIN + 10, { tool_name: 'Read', tool_use_id: 'use-failed' });
    call('stopped', 'quiet', NOW - 7 * MIN, true); // 내가 끊었다
    event('f2', 'PostToolUseFailure', 'quiet', NOW - 7 * MIN + 10, { tool_name: 'Read', tool_use_id: 'use-stopped', is_interrupt: true });
    event('q', 'Stop', 'quiet', NOW - 7 * MIN + 20);
    call('asking', 'ask', NOW - 6 * MIN, true);
    event('a', 'PermissionRequest', 'ask', NOW - 6 * MIN + 10, { tool_name: 'Read' });
    call('running', 'run', NOW - 5 * MIN, true);
  });

  it('새것부터 상태와 함께 준다. 어떻게 끝났는지 모르는 것은 목록에서만 빠진다', async () => {
    const r = await get<ToolCallsResponse>(`/tool-calls?from=${FROM}`);
    expect(r.rows.map((x) => [x.id, x.state])).toEqual([['running', 'running'], ['asking', 'asking'], ['failed', 'failed'], ['done', 'done']]);
    expect(r.rows[3]).toEqual({ id: 'done', sessionId: 'run', turnId: 'run-turn', at: NOW - 9 * MIN, tool: 'Read', detail: '/shop/done.ts', state: 'done' });
    expect([r.total, r.failed, r.lastFailed?.id]).toEqual([5, 1, 'failed']);
  });
  it('마지막 실패는 목록에서 밀려나도 준다. failed=1 이면 실패만 준다', async () => {
    const short = await get<ToolCallsResponse>(`/tool-calls?from=${FROM}&limit=1`);
    expect([short.rows.map((x) => x.id), short.lastFailed?.id]).toEqual([['running'], 'failed']);
    expect((await get<ToolCallsResponse>(`/tool-calls?from=${FROM}&failed=1`)).rows.map((x) => x.id)).toEqual(['failed']);
  });
  it('tool 을 주면 그 도구의 실패만이다. 내가 끊은 것은 세지 않는다', async () => {
    createRequest(db.instance, {
      id: 'run-sh', session_id: 'run', timestamp: NOW - 4 * MIN, type: 'tool_call', event_type: 'pre_tool', tool_name: 'Bash', tool_detail: 'make', tool_use_id: 'use-sh',
      tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 1,
    } as Parameters<typeof createRequest>[1]);
    event('f3', 'PostToolUseFailure', 'run', NOW - 4 * MIN + 10, { tool_name: 'Bash', tool_use_id: 'use-sh' });
    const of = (tool: string, more = '') => get<ToolCallsResponse>(`/tool-calls?from=${FROM}&failed=1&tool=${tool}${more}`);
    const read = await of('Read');
    expect([read.failed, read.rows.map((x) => [x.id, x.state]), read.lastFailed?.id]).toEqual([1, [['failed', 'failed']], 'failed']);
    expect((await of('Bash')).rows.map((x) => x.id)).toEqual(['run-sh']);
    expect(await of('Edit')).toEqual({ total: 0, failed: 0, lastFailed: null, rows: [] });
  });
  it('from 이 없거나 tool 을 failed 없이 주면 400', async () => {
    expect([(await route('/tool-calls')).status, (await route(`/tool-calls?from=${FROM}&tool=Read`)).status]).toEqual([400, 400]);
  });
});

describe('GET /api/usage/long-talks', () => {
  it('긴 것부터. 닫은 대화, 워커, 내가 말을 건 적 없는 대화, 하루 넘게 쓰지 않은 대화는 없다', async () => {
    const add = (id: string, tokens: number, at = NOW - 2 * MIN, origin: 'human' | 'auto' = 'human'): void => { talk(id); prompt(id, at, `${id} 만들기`, origin); sent(id, at, tokens); };
    add('long', 150_000);
    add('short', 20_000);
    add('closed', 190_000);
    db.instance.run('UPDATE sessions SET ended_at = ? WHERE id = ?', [NOW - MIN, 'closed']);
    add('worker', 190_000);
    db.instance.run("UPDATE sessions SET hub_role = 'worker' WHERE id = 'worker'");
    add('auto', 190_000, NOW - 2 * MIN, 'auto');
    add('old', 190_000, NOW - 25 * 60 * MIN);
    const { rows } = await get<LongTalksResponse>('/long-talks');
    expect(rows).toEqual([
      { sessionId: 'long', name: 'long 만들기', share: 0.75, basis: { max: 200_000, why: 'unknown' }, stage: 'warn' },
      { sessionId: 'short', name: 'short 만들기', share: 0.1, basis: { max: 200_000, why: 'unknown' }, stage: null },
    ]);
  });
});
