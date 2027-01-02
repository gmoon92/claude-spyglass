/** 대화가 쓴 도구 — 차례의 단계와 같은 것을 세는가. 값은 지어냈다. */
import { Database } from 'bun:sqlite';
import { beforeAll, beforeEach, expect, it } from 'bun:test';
import { createRequest, getTalkTools, getTalkTurn, runMigrations } from '../index';

let db: Database;
let seq = 0;
const tool = (at: number, tool_name: string, duration_ms: number, p: Partial<Parameters<typeof createRequest>[1]> = {}): void => {
  createRequest(db, { id: `r${seq++}`, session_id: 's', turn_id: at < 100 ? 't1' : 't2', timestamp: at, type: 'tool_call', event_type: 'tool', tool_name, duration_ms, ...p });
};
const fail = (at: number, tool_name: string, p: object = {}): void => {
  db.query("INSERT INTO claude_events (event_id, event_type, session_id, timestamp, payload) VALUES (?, 'PostToolUseFailure', 's', ?, ?)").run(`e${seq++}`, at, JSON.stringify({ tool_name, ...p }));
};

// 빈 저장소를 세우는 데 가장 오래 걸려 한 번만 세운다.
beforeAll(() => {
  db = new Database(':memory:');
  runMigrations(db);
}, 30_000);
beforeEach(() => {
  for (const table of ['requests', 'request_payloads', 'claude_events', 'sessions']) db.run(`DELETE FROM ${table}`);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s', 'shop', 0)");
  for (const [id, at] of [['t1', 1], ['t2', 100]] as const) createRequest(db, { id: `p-${id}`, session_id: 's', turn_id: id, timestamp: at, type: 'prompt', prompt_origin: 'human' });
});

it('종류로 모으고 오래 걸린 것부터 준다. 차례들의 단계를 더한 수와 같다', () => {
  tool(2, 'Edit', 30, { tool_detail: '/p/a.ts' });
  tool(3, 'MultiEdit', 20, { tool_detail: '/p/b.ts' });
  tool(4, 'mcp__shop__find_item', 5);
  tool(101, 'Bash', 900, { tool_detail: 'bun test', payload: JSON.stringify({ tool_input: { command: 'bun test', description: '시험 돌리기' } }) });
  fail(102, 'Bash', { duration_ms: 100 });
  fail(103, 'Bash', { is_interrupt: true });
  tool(104, 'Read', 7, { agent_id: 'sub' });
  tool(105, 'Bash', 0, { event_type: 'pre_tool' });
  const { tools, slowest } = getTalkTools(db, 's');
  expect(tools).toEqual([
    { kind: 'run', name: null, calls: 2, failed: 1, ms: 1000 },
    { kind: 'edit', name: null, calls: 2, failed: 0, ms: 50 },
    { kind: 'use', name: 'shop find_item', calls: 1, failed: 0, ms: 5 },
  ]);
  expect(slowest).toEqual({ turnId: 't2', kind: 'run', name: '시험 돌리기', ms: 900 });
  expect(tools.reduce((n, t) => n + t.calls, 0)).toBe(['t1', 't2'].reduce((n, t) => n + getTalkTurn(db, 's', t, () => null)!.steps.length, 0));
});

it('스킬, 맡긴 일, 물음은 걸린 시간을 모른다', () => {
  tool(2, 'Agent', 5);
  tool(3, 'Skill', 5);
  tool(4, 'AskUserQuestion', 90_000);
  const { tools, slowest } = getTalkTools(db, 's');
  expect(tools.map((t) => [t.kind, t.ms]).sort()).toEqual([['agent', null], ['question', null], ['skill', null]]);
  expect(slowest).toBeNull();
});

it('모르는 대화면 비어 있다', () => {
  expect(getTalkTools(db, '없는 대화')).toEqual({ tools: [], slowest: null });
});
