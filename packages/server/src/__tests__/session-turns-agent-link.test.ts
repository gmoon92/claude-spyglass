/**
 * 5.0.0 막음(S1) 재현 — 세션 흐름의 Agent 칩과 서브에이전트 실행이 이어져야 칩에 숫자가 붙는다(4.17 F26).
 *
 * 운영 사본 모양: 부모 턴의 Agent 호출 행(tool_use_id 있음) + 자식 실행 행(parent_tool_use_id = 그 tool_use_id).
 * 웹 칩(subagent-chip-usage.ts agentChipUsage)은 turns 응답 items[].request 의 tool_use_id·turn_id 로
 * /api/sessions/:id/subagent-usage 의 agent_tool_use_id·turn_id 를 잇는다. turns 응답이 tool_use_id 를 버리면
 * 실행이 있어도 칩이 '—' 로 남는다(고치기 전 원인: storage turn.ts 가 SELECT·tool_calls 에서 tool_use_id 를 빠뜨리고,
 * server domain/request-normalizer.ts toolCallToRequest 도 옮기지 않았다).
 */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const TEST_DB_PATH = join(tmpdir(), `spyglass-turns-agent-${Date.now()}-${process.pid}.db`);
let db: SpyglassDatabase;
const SID = 's-agent';
const TURN = `${SID}-T2`;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  const d = db.instance;
  d.run(`INSERT INTO sessions (id, project_name, started_at) VALUES (?, 'demo', 1000)`, [SID]);
  const req = d.query(`INSERT INTO requests (id, session_id, timestamp, type, tool_name, tool_detail, tool_use_id, parent_tool_use_id,
                         turn_id, agent_id, agent_type, api_request_id, event_type, tokens_input, tokens_output, tokens_total)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0)`);
  req.run('p1', SID, 2000, 'prompt', null, null, null, null, TURN, null, null, null, null);
  req.run('ag', SID, 2100, 'tool_call', 'Agent', 'general-purpose', 'toolu_01L5N4k99', null, TURN, null, null, null, 'tool');
  req.run('c1', SID, 2200, 'tool_call', 'Read', 'a.ts', 'toolu_child1', 'toolu_01L5N4k99', TURN, 'agent-1', 'general-purpose', 'm1', 'tool');
  d.run(`INSERT INTO proxy_requests (id, timestamp, method, path, model, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens, api_request_id, session_id)
         VALUES ('px1', 2200, 'POST', '/v1/messages', 'claude-haiku-5-5', 1000, 75, 0, 7475000, 'm1', ?)`, [SID]);
});
afterAll(() => {
  try { db.close(); } catch {}
  for (const ext of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + ext); } catch {} }
});

async function get(path: string) {
  const res = await apiRouter(new Request(`http://x${path}`), db.instance);
  return (await res.json() as { data: unknown }).data;
}

describe('turns 응답의 Agent 호출이 서브에이전트 실행과 이어진다(5.0.0 S1)', () => {
  it('Agent 호출 항목이 tool_use_id·turn_id 를 싣고, 그 값이 subagent-usage 의 칩 키와 같다', async () => {
    const turns = await get(`/api/sessions/${SID}/turns`) as Array<{ turn_id: string; items: Array<{ kind: string; request: Record<string, unknown> }>; tool_calls?: Array<Record<string, unknown>> }>;
    const turn = turns.find((t) => t.turn_id === TURN)!;
    const agent = turn.items.find((i) => i.kind === 'tool' && i.request.tool_name === 'Agent')!;
    expect(agent.request.tool_use_id).toBe('toolu_01L5N4k99');
    expect(agent.request.turn_id).toBe(TURN);
    // 옛 경로(items 가 없을 때 tool_calls 로 칩을 만드는 화면)도 같은 키를 받는다.
    expect(turn.tool_calls?.find((t) => t.tool_name === 'Agent')?.tool_use_id).toBe('toolu_01L5N4k99');

    const runs = await get(`/api/sessions/${SID}/subagent-usage`) as Array<{ agent_tool_use_id: string | null; turn_id: string | null; tokens_total: number }>;
    const run = runs.find((r) => r.agent_tool_use_id === agent.request.tool_use_id)!;
    expect(run).toBeDefined();
    expect(run.turn_id).toBe(TURN);
    expect(run.tokens_total).toBe(7_476_075);
  });
});
