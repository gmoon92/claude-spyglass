/**
 * getSessionSubagentRuns — 세션 상세의 서브에이전트 칩에 붙일 "그 실행이 실제로 쓴 양" (4.17 F26).
 *
 * 고정하는 것:
 *  - 칩(부모의 Agent 호출 tool_use_id)과 실행(agent_id)을 parent_tool_use_id 로 잇는다.
 *    서브에이전트 안의 Skill/Task 를 거친 행도 Agent 까지 거슬러 올라간다. 중첩 서브에이전트는 가장 가까운 Agent 다.
 *  - 토큰은 실행의 api_request_id 를 중복 없이 proxy 실측과 이어 더한다 — /api/stats/subagents 와 같은 값.
 *  - 부모를 모르는 실행(훅 경로)도 빠뜨리지 않고 agent_tool_use_id=null 로 준다.
 *  - 다른 세션의 실행은 섞이지 않는다.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getSessionSubagentRuns, getSubagentUsage } from '../queries/stats/subagent-usage';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'demo', 1000), ('s2', 'demo', 1000)");
});
afterEach(() => db.close());

interface Row {
  session?: string;
  agent?: string | null;
  type?: string | null;
  tool?: string | null;
  detail?: string | null;
  toolUse?: string | null;
  parent?: string | null;
  turn?: string | null;
  api?: string | null;
  model?: string | null;
  ts?: number;
}
let seq = 0;
function req(o: Row) {
  seq += 1;
  db.run(
    `INSERT INTO requests (id, session_id, timestamp, type, model, agent_id, agent_type, tool_name, tool_detail,
       tool_use_id, parent_tool_use_id, turn_id, api_request_id, event_type)
     VALUES (?, ?, ?, 'tool_call', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'tool')`,
    [`r${seq}`, o.session ?? 's1', o.ts ?? 2000 + seq, o.model ?? null, o.agent ?? null, o.type ?? null,
      o.tool ?? null, o.detail ?? null, o.toolUse ?? null, o.parent ?? null, o.turn ?? 'T1', o.api ?? null],
  );
}
function proxy(api: string, input: number, output = 10, cacheRead = 0, model = 'claude-haiku-5-5', session = 's1') {
  db.run(
    `INSERT INTO proxy_requests (id, timestamp, method, path, model, tokens_input, tokens_output,
       cache_creation_tokens, cache_read_tokens, api_request_id, session_id)
     VALUES (?, 2000, 'POST', '/v1/messages', ?, ?, ?, 0, ?, ?, ?)`,
    [`p-${api}`, model, input, output, cacheRead, api, session],
  );
}

describe('getSessionSubagentRuns', () => {
  test('Agent 호출과 그 실행을 잇고, 같은 응답의 도구 행이 여럿이어도 토큰은 한 번만 더한다', () => {
    req({ tool: 'Agent', detail: 'Explore', toolUse: 'tuA', turn: 'T1' });
    req({ agent: 'a1', type: 'Explore', tool: 'Read', parent: 'tuA', api: 'm1' });
    req({ agent: 'a1', type: 'Explore', tool: 'Grep', parent: 'tuA', api: 'm1' });
    req({ agent: 'a1', type: 'Explore', tool: 'Bash', parent: 'tuA', api: 'm2' });
    proxy('m1', 100, 10, 1000);
    proxy('m2', 200, 20, 2000);

    const runs = getSessionSubagentRuns(db, 's1');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      agent_id: 'a1', agent_type: 'Explore', agent_tool_use_id: 'tuA', turn_id: 'T1',
      model: 'claude-haiku-5-5', model_source: 'proxy', api_requests: 2,
      tokens_input: 300, tokens_output: 30, cache_read_tokens: 3000, tokens_total: 3330,
    });
  });

  test('서브에이전트 안의 Skill 을 거친 행도 Agent 호출까지 거슬러 잇는다', () => {
    req({ tool: 'Agent', detail: 'reviewer', toolUse: 'tuB' });
    req({ agent: 'a2', type: 'reviewer', tool: 'Skill', toolUse: 'tuS', parent: 'tuB' });
    req({ agent: 'a2', type: 'reviewer', tool: 'Bash', parent: 'tuS', api: 'm3' });
    proxy('m3', 50);

    const [run] = getSessionSubagentRuns(db, 's1');
    expect(run).toMatchObject({ agent_id: 'a2', agent_tool_use_id: 'tuB', tokens_input: 50 });
  });

  test('중첩 서브에이전트는 자기를 부른 가장 가까운 Agent 호출에 붙는다', () => {
    req({ tool: 'Agent', detail: 'planner', toolUse: 'tuOuter' });
    req({ agent: 'outer', type: 'planner', tool: 'Agent', detail: 'Explore', toolUse: 'tuInner', parent: 'tuOuter' });
    req({ agent: 'inner', type: 'Explore', tool: 'Read', parent: 'tuInner', api: 'm4' });
    proxy('m4', 70);

    const runs = getSessionSubagentRuns(db, 's1');
    expect(runs.find((r) => r.agent_id === 'outer')?.agent_tool_use_id).toBe('tuOuter');
    expect(runs.find((r) => r.agent_id === 'inner')?.agent_tool_use_id).toBe('tuInner');
  });

  test('부모를 모르는 실행도 빠뜨리지 않고 agent_tool_use_id=null 로 준다', () => {
    req({ agent: 'a5', type: 'Explore', tool: 'Read', parent: null, model: 'claude-haiku-5-5' });

    const [run] = getSessionSubagentRuns(db, 's1');
    expect(run).toMatchObject({
      agent_id: 'a5', agent_tool_use_id: null, turn_id: 'T1', model_source: 'requests', api_requests: 0, tokens_total: 0,
    });
  });

  test('다른 세션의 실행은 섞이지 않고, 메인 세션 행은 실행이 아니다', () => {
    req({ tool: 'Agent', detail: 'Explore', toolUse: 'tuA' });
    req({ agent: 'a1', type: 'Explore', tool: 'Read', parent: 'tuA', api: 'm1' });
    req({ session: 's2', agent: 'b1', type: 'Explore', tool: 'Read', api: 'm9' });
    proxy('m1', 100);
    proxy('m9', 999, 10, 0, 'claude-haiku-5-5', 's2');

    expect(getSessionSubagentRuns(db, 's1').map((r) => r.agent_id)).toEqual(['a1']);
    expect(getSessionSubagentRuns(db, 'missing')).toEqual([]);
  });

  test('세션 실행 토큰의 합은 /api/stats/subagents 의 같은 agent_type 값과 같다', () => {
    req({ tool: 'Agent', detail: 'Explore', toolUse: 'tuA' });
    req({ agent: 'a1', type: 'Explore', tool: 'Read', parent: 'tuA', api: 'm1' });
    req({ tool: 'Agent', detail: 'Explore', toolUse: 'tuC' });
    req({ agent: 'a3', type: 'Explore', tool: 'Read', parent: 'tuC', api: 'm2' });
    req({ agent: 'a3', type: 'Explore', tool: 'Read', parent: 'tuC', api: 'm2' });
    proxy('m1', 100, 10, 500);
    proxy('m2', 300, 30, 700);

    const runs = getSessionSubagentRuns(db, 's1');
    const [stat] = getSubagentUsage(db);
    expect(runs.reduce((a, r) => a + r.tokens_total, 0)).toBe(stat.tokens_total);
    expect(runs.reduce((a, r) => a + r.api_requests, 0)).toBe(stat.api_requests);
  });

  test('실행은 시작 시각 순서다', () => {
    req({ agent: 'late', type: 'Explore', tool: 'Read', ts: 9000 });
    req({ agent: 'early', type: 'Explore', tool: 'Read', ts: 3000 });
    expect(getSessionSubagentRuns(db, 's1').map((r) => r.agent_id)).toEqual(['early', 'late']);
  });
});
