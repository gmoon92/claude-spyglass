/** 대화가 쓴 도구 — 차례의 단계와 같은 것을 세는가. 값은 지어냈다. */
import { Database } from 'bun:sqlite';
import { beforeAll, beforeEach, expect, it } from 'bun:test';
import { createRequest, getTalkTools, getTalkToolTurns, getTalkTurn, runMigrations } from '../index';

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
    { key: 'run', kind: 'run', name: null, calls: 2, failed: 1, ms: 1000, turns: [2] },
    { key: 'edit', kind: 'edit', name: null, calls: 2, failed: 0, ms: 50, turns: [1] },
    { key: 'use shop find_item', kind: 'use', name: 'shop find_item', calls: 1, failed: 0, ms: 5, turns: [1], linked: true },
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

it('가장 오래 걸린 명령과 차례에 적는 이름에 비밀 값이 남지 않는다. 성공한 것도 막힌 것도 같다', () => {
  const secret = `sk-ant-api03-${'Ab1'.repeat(20)}`; // 지어낸 값
  const say = (command: string): { tool_input: object } => ({ tool_input: { command } });
  tool(101, 'Bash', 900, { tool_detail: `deploy --key ${secret}`, payload: JSON.stringify(say(`deploy --key ${secret}`)) });
  tool(102, 'Bash', 1, { tool_detail: `${'여백 '.repeat(90)}${secret}`.slice(0, 300) }); // 저장할 때 키의 가운데가 잘렸다
  fail(103, 'Bash', say(`export API_KEY=${secret}`));
  const [{ slowest }, { rows }] = [getTalkTools(db, 's'), getTalkToolTurns(db, 's', ['run'], 1, 9)];
  expect(slowest!.name).toStartWith('deploy --key ');
  expect(rows[0]!.did).toHaveLength(3);
  expect(JSON.stringify([slowest, rows])).not.toMatch(/Ab1|sk-ant/);
});

it('모르는 대화면 비어 있다', () => {
  expect(getTalkTools(db, '없는 대화')).toEqual({ tools: [], slowest: null, of: 0 });
});

it('도구마다 적은 차례는 그 차례를 열어 단계를 본 것과 같다. 늦게 끝난 일은 끝난 때의 차례에 든다', () => {
  const at = (turn: number): number => turn * 100;
  for (let n = 3; n <= 30; n++) createRequest(db, { id: `p-t${n}`, session_id: 's', turn_id: `t${n}`, timestamp: at(n - 1), type: 'prompt', prompt_origin: 'human' });
  const names = ['Read', 'Edit', 'MultiEdit', 'Bash', 'Grep', 'TodoWrite', 'mcp__shop__find_item'];
  for (let n = 1; n <= 30; n++) for (let k = 0; k < n % 4; k++) tool(at(n - 1) + 5 + k, names[(n * 3 + k) % names.length]!, 1, { turn_id: `t${n}` });
  tool(0, 'Read', 1, { turn_id: 't1' }); // 첫 차례보다 앞선 것
  tool(at(5) + 50, 'Write', 1, { turn_id: 't5' }); // 여섯째 차례에서 끝났다
  tool(at(8) + 50, 'Write', 1, { agent_id: 'sub' });
  fail(at(9) + 50, 'Write');
  fail(at(10) + 50, 'Write', { is_interrupt: true });

  const opened = Array.from({ length: 30 }, (_, i) => new Set(getTalkTurn(db, 's', `t${i + 1}`, () => null)!.steps.map((s) => (s.kind === 'use' ? `use ${s.name}` : s.kind))));
  const { tools, of } = getTalkTools(db, 's');
  expect(of).toBe(30);
  for (const t of tools) expect([t.key, t.turns]).toEqual([t.key, opened.flatMap((keys, i) => (keys.has(t.key) ? [i + 1] : []))]);
  expect(tools.find((t) => t.kind === 'write')!.turns).toEqual([6, 10]);
  expect(tools.map((t) => t.key).sort()).toEqual([...new Set(opened.flatMap((keys) => [...keys]))].sort());

  // 차례를 나눠 물어도 더하면 같다
  const keys = ['read', 'write'];
  const both = [...new Set(tools.filter((t) => keys.includes(t.kind)).flatMap((t) => t.turns))].sort((a, b) => a - b);
  expect([[1, 7], [8, 30]].flatMap(([from, to]) => getTalkToolTurns(db, 's', keys, from!, to!).rows.map((r) => r.place))).toEqual(both);
});

it('쓴 차례마다 한 일의 이름을 셋까지 적고, 같은 이름은 한 번이다', () => {
  for (const [i, file] of ['가.md', '가.md', '나.md', '다.md', '라.md'].entries()) tool(101 + i, 'Edit', 1, { tool_detail: `/p/${file}` });
  tool(110, 'Bash', 1, { tool_detail: 'bun test', payload: JSON.stringify({ tool_input: { command: 'bun test', description: '시험 돌리기' } }) });
  const edits = { place: 2, turnId: 't2', at: 100, did: ['가.md', '나.md', '다.md'].map((name) => ({ kind: 'edit' as const, name })) };
  expect(getTalkToolTurns(db, 's', ['edit'], 1, 2)).toEqual({ rows: [edits] });
  expect(getTalkToolTurns(db, 's', ['run'], 2, 9).rows[0]!.did).toEqual([{ kind: 'run', name: '시험 돌리기' }]);
  expect([getTalkToolTurns(db, 's', ['edit'], 1, 1), getTalkToolTurns(db, 's', ['edit'], 3, 9), getTalkToolTurns(db, '없는 대화', ['edit'], 1, 9)]).toEqual(Array(3).fill({ rows: [] }));
});
