/**
 * first_human_prompt (4.17 F31) — 상세(GET /api/sessions/:id)와 목록(GET /api/sessions, /api/projects/:name/sessions)이
 * 같은 글을 싣는다. 고르는 규칙은 domain/__tests__/session-title.test.ts.
 * 여기서는 응답에 실리는지, 자동 입력만 있으면 null 인지, 기존 필드가 그대로인지만 본다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const TEST_DB_PATH = join(tmpdir(), `spyglass-session-title-${Date.now()}-${process.pid}.db`);
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  const d = db.instance;
  d.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('worker', 'demo', 1000), ('auto-only', 'demo', 1000)");
  d.run(`INSERT INTO requests (id, session_id, timestamp, type, preview, prompt_origin) VALUES
           ('w1', 'worker', 2000, 'prompt', 'You have 1 orchestration message. Run orca.', 'auto'),
           ('w2', 'worker', 3000, 'prompt', '결제 모듈 테스트를 정리해 줘', 'human'),
           ('a1', 'auto-only', 2000, 'prompt', '<task-notification>done</task-notification>', 'auto')`);
});

afterAll(() => {
  try { db.close(); } catch {}
  for (const ext of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + ext); } catch {} }
});

async function detail(id: string) {
  const res = await apiRouter(new Request(`http://x/api/sessions/${id}`), db.instance);
  return { status: res.status, body: await res.json() as { data: Record<string, unknown> } };
}

describe('GET /api/sessions/:id — first_human_prompt', () => {
  it('자동 입력 다음의 첫 사람 입력을 제목으로 싣는다', async () => {
    const { status, body } = await detail('worker');
    expect(status).toBe(200);
    expect(body.data.first_human_prompt).toEqual({ request_id: 'w2', timestamp: 3000, text: '결제 모듈 테스트를 정리해 줘' });
    expect(body.data).toHaveProperty('anomalies');
    expect(body.data).toHaveProperty('turn_count');
  });

  it('자동 입력만 있으면 null', async () => {
    const { body } = await detail('auto-only');
    expect(body.data.first_human_prompt).toBeNull();
  });
});

describe('세션 목록 — first_human_prompt (상세 제목과 같은 글)', () => {
  async function list(path: string) {
    const res = await apiRouter(new Request(`http://x${path}`), db.instance);
    return (await res.json() as { data: Array<Record<string, unknown>> }).data;
  }
  const byId = (rows: Array<Record<string, unknown>>, id: string) => rows.find((r) => r.id === id);

  it('GET /api/sessions 의 각 세션에 상세와 같은 제목을 싣고, 기존 first_prompt_payload 는 그대로 둔다', async () => {
    const rows = await list('/api/sessions');
    expect(byId(rows, 'worker')?.first_human_prompt).toEqual({ request_id: 'w2', timestamp: 3000, text: '결제 모듈 테스트를 정리해 줘' });
    expect(byId(rows, 'auto-only')?.first_human_prompt).toBeNull();
    expect(byId(rows, 'worker')).toHaveProperty('first_prompt_payload');
  });

  it('?payload=0 이면 첫 프롬프트 원문만 빠지고 나머지는 같다', async () => {
    for (const path of ['/api/sessions', '/api/projects/demo/sessions']) {
      const full = await list(path);
      expect(full.length).toBeGreaterThan(0);
      expect(await list(`${path}?payload=0`)).toEqual(full.map(({ first_prompt_payload: _raw, ...rest }) => rest));
    }
  });

  it('GET /api/projects/:name/sessions 도 같은 글을 싣는다', async () => {
    const rows = await list('/api/projects/demo/sessions');
    expect((byId(rows, 'worker')?.first_human_prompt as { text: string }).text).toBe('결제 모듈 테스트를 정리해 줘');
  });
});
