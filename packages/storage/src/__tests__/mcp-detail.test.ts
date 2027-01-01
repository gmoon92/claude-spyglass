import { beforeEach, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createRequest, createSession, ensureMcpDetailSince, getAllRequests, getRequestsBySession, getToolCalls, getTopTokenRequests, getTurnsBySession, runMigrations } from '..';
import { doingOf } from '../queries/now';

/** 비밀 칸에서 고른 예전의 이름표. */
const OLD = 'hunterhunter';
const NOW = Date.now();
let db: Database;

function call(id: string, at: number, input: object | null, tool = 'mcp__db__login'): void {
  createRequest(db, {
    id, session_id: 's', turn_id: 't', timestamp: at, type: 'tool_call', tool_name: tool, tool_detail: OLD, event_type: 'tool', duration_ms: 1, tokens_total: 1,
    ...(input && { payload: JSON.stringify({ tool_input: input }) }),
  });
}
const details = (rows: Array<{ id: string; tool_detail?: string | null }>): Record<string, unknown> => Object.fromEntries(rows.map((r) => [r.id, r.tool_detail ?? null]));

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 's', project_name: 'shop', started_at: NOW - 60_000 });
  createRequest(db, { id: 'p', session_id: 's', turn_id: 't', timestamp: NOW - 50_000, type: 'prompt', event_type: 'user_prompt', preview: '연결해 줘' });
  call('kept', NOW - 40_000, { token: OLD, host: 'main' });
  call('only', NOW - 30_000, { token: OLD });
  call('big', NOW - 20_000, { host: 'main', picture: crypto.getRandomValues(new Uint8Array(60_000)).toHex() + crypto.getRandomValues(new Uint8Array(60_000)).toHex() + crypto.getRandomValues(new Uint8Array(60_000)).toHex() });
  call('bash', NOW - 15_000, { command: 'ls' }, 'Bash');
  call('gone', NOW - 10_000, null);
});

it('예전의 이름표는 원문에서 다시 만들고, 원문이 없거나 아주 크면 비운다. 기록은 그대로다', () => {
  const want = { kept: 'main', only: null, big: null, bash: OLD, gone: null };
  expect(details(getAllRequests(db, 50))).toMatchObject(want);
  expect(details(getRequestsBySession(db, 's', 50))).toMatchObject(want);
  expect(details(getTopTokenRequests(db, 50))).toMatchObject(want);
  expect(details(getTurnsBySession(db, 's')[0]!.tool_calls)).toMatchObject(want);
  const calls = getToolCalls(db, { fromTs: NOW - 60_000, toTs: NOW, limit: 50, failedOnly: false }).rows;
  expect(details(calls.map((c) => ({ id: c.id, tool_detail: c.detail })))).toMatchObject(want);
  expect(doingOf(db, 's', NOW)).toBe('mcp__db__login');
  expect(doingOf(db, 's', NOW - 40_000)).toBe('main');
  expect(db.query("SELECT COUNT(*) AS n FROM requests WHERE tool_detail = ?").get(OLD)).toEqual({ n: 5 });
});

it('새 규칙으로 적기 시작한 뒤의 줄은 원문이 없어도 그대로다. 시작한 시각은 처음 한 번만 적는다', () => {
  ensureMcpDetailSince(db, NOW - 35_000);
  ensureMcpDetailSince(db, NOW);
  expect(details(getAllRequests(db, 50))).toMatchObject({ kept: 'main', only: OLD, big: OLD, gone: OLD });
});

it('한 번 만든 이름표는 원문을 다시 읽지 않고 쓴다. 비운 것도 그렇다', () => {
  getAllRequests(db, 50);
  db.run("UPDATE request_payloads SET payload = 'x', payload_algo = NULL");
  expect(details(getAllRequests(db, 50))).toMatchObject({ kept: 'main', only: null });
  expect(details(getRequestsBySession(db, 's', 50))).toMatchObject({ kept: 'main', only: null });
});

it('원문이 나중에 들어온 줄은 그때 이름표가 생긴다', () => {
  expect(details(getAllRequests(db, 50))).toMatchObject({ gone: null });
  db.run('INSERT INTO request_payloads (request_id, payload, payload_algo) VALUES (?, ?, NULL)', ['gone', JSON.stringify({ tool_input: { host: 'late' } })]);
  expect(details(getAllRequests(db, 50))).toMatchObject({ gone: 'late' });
});
