/** 서브에이전트에게 맡긴 일 — 대화 전체와 같은 셈인가, 맡긴 요청을 틀리게 잇지 않는가. 값은 지어냈다. */
import { Database } from 'bun:sqlite';
import { beforeAll, beforeEach, expect, it } from 'bun:test';
import { createRequest, getDocRuns, getTalkShape, getTalkSubagents, hasSubagents, runMigrations } from '../index';

let db: Database;
let seq = 0;
const row = (at: number, p: Partial<Parameters<typeof createRequest>[1]>): void => {
  createRequest(db, { id: `r${seq++}`, session_id: 's', turn_id: `t${Math.floor(at / 100) + 1}`, timestamp: at, type: 'tool_call', event_type: 'tool', tool_name: 'Read', ...p });
};
/** 맡긴 호출. run 이 있으면 그 답에 실행 번호가 적혀 있다. */
const hand = (at: number, id: string, run: string | null, by?: string, description = `${id} 일`): void => row(at, {
  tool_name: 'Agent', tool_detail: 'finder', tool_use_id: id, agent_id: by,
  payload: JSON.stringify({ tool_input: { description }, ...(run && { tool_response: { agentId: run } }) }),
});
const work = (at: number, run: string, p: Partial<Parameters<typeof createRequest>[1]> = {}): void => row(at, { agent_id: run, agent_type: 'finder', ...p });
const mark = (at: number, run: string, type: 'Start' | 'Stop'): void => {
  db.query("INSERT INTO claude_events (event_id, event_type, session_id, agent_id, timestamp, payload) VALUES (?, ?, 's', ?, ?, '{}')").run(`e${seq++}`, `Subagent${type}`, run, at);
};
/** 모델을 부른 것. real 은 프록시 기록이 있는 것이다. */
const call = (at: number, run: string, tokens: number, model = 'claude-haiku-5-5', real = true, talk = 's'): void => {
  db.query(`INSERT INTO api_calls (session_id, call_key, ts, model, agent_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens, estimated, is_error, is_stream)
    VALUES (?, ?, ?, ?, ?, ?, 10, 30, 500, ?, 0, 1)`).run(talk, `${real ? 'p|' : ''}c${seq++}`, at, model, run, tokens, real ? 0 : 1);
};
const byId = (): Map<string, ReturnType<typeof getTalkSubagents>['runs'][number]> => new Map(getTalkSubagents(db, 's').runs.map((r) => [r.id, r]));

// 빈 저장소를 세우는 데 가장 오래 걸려 한 번만 세운다.
beforeAll(() => {
  db = new Database(':memory:');
  runMigrations(db);
}, 30_000);
beforeEach(() => {
  for (const table of ['requests', 'request_payloads', 'claude_events', 'api_calls', 'recount_queue', 'sessions']) db.run(`DELETE FROM ${table}`);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s', 'shop', 0)");
  for (const n of [1, 2, 3]) row((n - 1) * 100, { type: 'prompt', event_type: undefined, tool_name: undefined, prompt_origin: 'human', turn_id: `t${n}` });
});

it('맡긴 일을 더하면 대화에서 서브에이전트가 쓴 양이고, 대화 전체는 그림의 칸을 더한 것과 같다', () => {
  hand(10, 'a', 'g1');
  work(20, 'g1');
  call(5, '', 1_000);
  call(21, 'g1', 200);
  call(22, 'g1', 300);
  call(110, 'g2', 50); // 도구 기록이 없는 실행
  const { used, of, runs } = getTalkSubagents(db, 's');
  expect(runs.map((r) => [r.id, r.turnId])).toEqual([['g1', 't1'], ['g2', null]]);
  expect(runs.reduce((n, r) => n + r.weight, 0)).toBeCloseTo(used, 1);
  expect(of).toBeCloseTo(getTalkShape(db, 's', 1_000)!.cells.reduce((n, c) => n + c.weight, 0), 1);
  expect(used).toBeLessThan(of);
});

it('맡긴 요청은 답에 적힌 실행 번호로 잇는다. 뒤의 요청까지 일했어도 맡긴 요청이다', () => {
  hand(10, 'a', 'g1');
  hand(110, 'b', 'g2');
  work(120, 'g1', { parent_tool_use_id: 'b' }); // 수집이 그때의 요청에서 짐작해 틀리게 적었다
  work(121, 'g2');
  const runs = byId();
  expect(runs.get('g1')).toMatchObject({ name: 'a 일', turnId: 't1', type: 'finder' });
  expect(runs.get('g2')).toMatchObject({ name: 'b 일', turnId: 't2' });
});

it('답이 아직 없으면 수집이 적은 부모로 잇고, 그 호출이 다른 실행의 것이면 모르는 것으로 둔다', () => {
  hand(10, 'a', null);
  work(20, 'g1', { parent_tool_use_id: 'a' });
  hand(110, 'b', 'g2');
  work(120, 'g3', { parent_tool_use_id: 'b' });
  const runs = byId();
  expect(runs.get('g1')).toMatchObject({ name: 'a 일', turnId: 't1' });
  expect(runs.get('g3')).toMatchObject({ name: null, turnId: null, type: 'finder' });
});

it('답을 모르는 호출 하나를 두 실행이 부모로 가리키면 어느 것도 잇지 않는다', () => {
  hand(10, 'a', null);
  hand(110, 'b', null);
  for (const run of ['g1', 'g2']) work(120, run, { parent_tool_use_id: 'b' });
  work(20, 'g3', { parent_tool_use_id: 'a' });
  expect([...byId()].map(([id, r]) => [id, r.name, r.turnId]).sort()).toEqual([['g1', null, null], ['g2', null, null], ['g3', 'a 일', 't1']]);
});

it('서브에이전트가 또 맡긴 일은 처음 맡긴 요청으로 거슬러 오른다. 처음을 모르면 이것도 모른다', () => {
  hand(10, 'a', 'g1');
  hand(210, 'b', 'g2', 'g1'); // g1 이 셋째 요청 때 맡겼다
  hand(211, 'c', 'g4', 'g3');
  for (const run of ['g1', 'g2', 'g3', 'g4']) work(220, run);
  expect([...byId()].map(([id, r]) => [id, r.turnId]).sort()).toEqual([['g1', 't1'], ['g2', 't1'], ['g3', null], ['g4', null]]);
});

it('걸린 시간은 시작부터 끝까지이고, 이어서 시킨 사이의 쉰 동안은 뺀다', () => {
  work(20, 'g1');
  work(90, 'g1');
  for (const [at, type] of [[10, 'Start'], [50, 'Stop'], [80, 'Start'], [95, 'Stop']] as const) mark(at, 'g1', type);
  work(20, 'g2');
  work(65, 'g2'); // 시작과 끝이 기록에 없다
  mark(100, 'g3', 'Start');
  work(130, 'g3'); // 아직 돈다
  expect([...byId()].map(([id, r]) => [id, r.ms]).sort()).toEqual([['g1', 55], ['g2', 45], ['g3', 30]]);
});

it('실제 호출 기록에서 모델을 보지 못했으면 추정이다', () => {
  work(20, 'g1', { model: 'claude-opus-5-6' });
  call(21, 'g1', 10, 'claude-haiku-5-5');
  work(20, 'g2', { model: 'claude-sonnet-5-6' });
  call(21, 'g2', 10, 'claude-sonnet-5-6', false);
  work(20, 'g3');
  expect([...byId()].map(([id, r]) => [id, r.model, r.guessed]).sort()).toEqual([['g1', 'claude-haiku-5-5', false], ['g2', 'claude-sonnet-5-6', true], ['g3', null, true]]);
});

it('맡긴 일이 없는 대화와 모르는 대화는 비어 있다', () => {
  call(5, '', 1_000);
  expect(getTalkSubagents(db, 's')).toMatchObject({ used: 0, runs: [] });
  expect([hasSubagents(db, 's'), hasSubagents(db, '없는 대화')]).toEqual([false, false]);
  work(20, 'g1');
  expect(hasSubagents(db, 's')).toBe(true);
});

it('에이전트 문서의 실행 횟수와 쓴 양은 모델마다의 합과 같다. 다른 에이전트와 기간 밖의 것은 들지 않는다', () => {
  for (const [run, at, model, real] of [['g1', 120, 'claude-haiku-5-5', true], ['g2', 130, 'claude-haiku-5-5', false], ['g3', 140, 'claude-sonnet-5-6', true], ['g4', 20, 'claude-sonnet-5-6', true]] as const) {
    work(at, run, { model });
    call(at, run, 100, model, real);
  }
  work(150, 'g5', { agent_type: 'writer' });
  const value = getDocRuns(db, 'finder', { from: 100, to: 1_000 });
  expect(value).toMatchObject({ runs: 3, guessed: 1, models: [{ model: 'claude-haiku-5-5', runs: 2 }, { model: 'claude-sonnet-5-6', runs: 1 }] });
  expect(value.models.reduce((n, m) => n + m.weight, 0)).toBeCloseTo(value.weight, 1);
  expect(getDocRuns(db, 'nobody', { from: 0 })).toEqual({ runs: 0, guessed: 0, weight: 0, models: [] });
});
