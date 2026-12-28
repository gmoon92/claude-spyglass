/**
 * GET /api/sessions/:id/subagent-usage — 응답 모양·meta·없는 세션 (4.17 F26).
 * 실행 잇기·토큰 정확성은 storage session-subagent-runs.test.ts 가 맡는다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const TEST_DB_PATH = join(tmpdir(), `spyglass-session-subagent-${Date.now()}-${process.pid}.db`);
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  const d = db.instance;
  d.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'demo', 1000), ('empty', 'demo', 1000)");
  d.run(`INSERT INTO requests (id, session_id, timestamp, type, tool_name, tool_detail, tool_use_id, turn_id, event_type)
         VALUES ('ra', 's1', 2000, 'tool_call', 'Agent', 'Explore', 'tuA', 'T1', 'tool')`);
  d.run(`INSERT INTO requests (id, session_id, timestamp, type, agent_id, agent_type, tool_name, parent_tool_use_id, turn_id, api_request_id, event_type)
         VALUES ('r1', 's1', 2100, 'tool_call', 'a1', 'Explore', 'Read', 'tuA', 'T1', 'm1', 'tool'),
                ('r2', 's1', 2200, 'tool_call', 'a2', 'Plan', 'Read', NULL, 'T2', NULL, 'tool')`);
  d.run(`INSERT INTO proxy_requests (id, timestamp, method, path, model, tokens_input, tokens_output,
           cache_creation_tokens, cache_read_tokens, api_request_id, session_id)
         VALUES ('p1', 2100, 'POST', '/v1/messages', 'claude-haiku-5-5', 100, 10, 0, 900, 'm1', 's1')`);
});

afterAll(() => {
  try { db.close(); } catch {}
  for (const ext of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + ext); } catch {} }
});

async function call(id: string): Promise<Response> {
  return apiRouter(new Request(`http://x/api/sessions/${id}/subagent-usage`), db.instance);
}

interface Body {
  success: boolean;
  data: Array<{ agent_id: string; agent_tool_use_id: string | null; tokens_total: number; model: string }>;
  meta: { total: number; linked: number; tokens_total: number };
}

describe('GET /api/sessions/:id/subagent-usage', () => {
  it('실행마다 칩 키(agent_tool_use_id)와 실제 토큰을 주고, meta 에 수와 합을 준다', async () => {
    const res = await call('s1');
    expect(res.status).toBe(200);
    const body = await res.json() as Body;
    expect(body.success).toBe(true);
    expect(body.data.map((r) => [r.agent_id, r.agent_tool_use_id, r.tokens_total])).toEqual([
      ['a1', 'tuA', 1010],
      ['a2', null, 0],
    ]);
    expect(body.meta).toEqual({ total: 2, linked: 1, tokens_total: 1010 });
  });

  it('서브에이전트가 없는 세션은 빈 배열', async () => {
    const body = await (await call('empty')).json() as Body;
    expect(body.data).toEqual([]);
    expect(body.meta).toEqual({ total: 0, linked: 0, tokens_total: 0 });
  });

  it('없는 세션은 404 — "실행 없음" 과 구분한다', async () => {
    const res = await call('missing');
    expect(res.status).toBe(404);
  });

  it('세션 ID 의 URL 인코딩을 푼다', async () => {
    const res = await call(encodeURIComponent('s1'));
    expect(res.status).toBe(200);
  });
});
