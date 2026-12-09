/**
 * GET /api/stats/subagents — 응답 형태 고정(웹 메타 문서 카탈로그의 에이전트 실제 모델 칩이 기댄다, ux-clarity F4).
 *
 * 고정하는 것:
 *  - { success, data: [{ agent_type, model, runs, ... }], meta: { total, max_tier, over_cap_count } }
 *  - from/to·project 필터, 잘못된 from/max_tier 는 400
 */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-subagents-${SUFFIX}.db`);
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  const d = db.instance;
  d.query('INSERT INTO sessions (id, project_name, started_at) VALUES (?, ?, ?)').run('s1', 'hub', 1000);
  const req = d.query(
    `INSERT INTO requests (id, session_id, timestamp, type, model, agent_id, agent_type)
     VALUES (?, 's1', ?, 'tool_call', ?, ?, ?)`,
  );
  req.run('main', 2000, 'claude-opus-5-5', null, null); // 메인 행은 집계 밖
  req.run('a1-1', 2000, 'claude-haiku-5-5', 'a1', 'Explore');
  req.run('a1-2', 2100, 'claude-haiku-5-5', 'a1', 'Explore');
  req.run('a2-1', 3000, 'claude-opus-5-5', 'a2', 'Plan');
});
afterAll(() => {
  db.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

async function get(qs = ''): Promise<{ status: number; body: any }> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45277/api/stats/subagents${qs}`), db.instance);
  return { status: res.status, body: await res.json() };
}

describe('GET /api/stats/subagents', () => {
  it('에이전트 종류 × 실제 모델 행과 meta 를 준다', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.meta).toEqual({ total: 2, max_tier: null, over_cap_count: 0 });
    const explore = body.data.find((r: any) => r.agent_type === 'Explore');
    expect(explore).toMatchObject({ model: 'claude-haiku-5-5', model_source: 'requests', runs: 1, sessions: 1, over_cap: null });
    for (const k of ['api_requests', 'tokens_input', 'tokens_output', 'tokens_total', 'first_at', 'last_at']) {
      expect(typeof explore[k], k).toBe('number');
    }
  });

  it('기간·프로젝트로 거르고, max_tier 초과를 센다', async () => {
    expect((await get('?from=2500')).body.data.map((r: any) => r.agent_type)).toEqual(['Plan']);
    expect((await get('?project=other')).body.data).toEqual([]);
    expect((await get('?max_tier=sonnet')).body.meta.over_cap_count).toBe(1);
  });

  it('from 이 숫자가 아니거나 max_tier 가 모르는 값이면 400', async () => {
    expect((await get('?from=abc')).status).toBe(400);
    expect((await get('?max_tier=gpt')).status).toBe(400);
  });
});
