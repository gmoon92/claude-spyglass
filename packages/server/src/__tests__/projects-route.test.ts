/**
 * GET /api/projects — 세션 화면 프로젝트 목록(5.2 홈·세션 분리).
 * 세션 화면이 홈 숫자 묶음(/api/dashboard)을 부르지 않고도 같은 프로젝트 행을 받는지 본다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { SpyglassDatabase, assignSessionAliasNumbers, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { invalidateDashboardCacheNow } from '../routes/dashboard';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = `/tmp/spyglass-projects-${SUFFIX}.db`;
const NOW = Date.now() - 60_000;
let db: SpyglassDatabase;

type ProjectRow = { project_name: string; project_alias_no: number | null; session_count?: number; total_tokens?: number };

async function get(path: string): Promise<{ status: number; body: { success: boolean; data: unknown } }> {
  const res = await apiRouter(new Request(`http://x${path}`), db.instance);
  return { status: res.status, body: (await res.json()) as { success: boolean; data: unknown } };
}

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'alpha', started_at: NOW - 10_000 });
  createSession(db.instance, { id: 's2', project_name: 'beta', started_at: NOW - 5_000 });
  createSession(db.instance, { id: 's3', project_name: 'beta', started_at: NOW - 4_000 });
  assignSessionAliasNumbers(db.instance, 's1', 'alpha', NOW - 10_000);
  assignSessionAliasNumbers(db.instance, 's2', 'beta', NOW - 5_000);
  for (const [id, sid] of [['r1', 's1'], ['r2', 's2'], ['r3', 's3']]) {
    createRequest(db.instance, { id, session_id: sid, timestamp: NOW, type: 'prompt', tokens_input: 10, tokens_output: 5, tokens_total: 15 });
  }
  invalidateDashboardCacheNow();
});

afterAll(() => {
  db.close();
  for (const ext of ['', '-wal', '-shm']) {
    try { require('fs').unlinkSync(TEST_DB_PATH + ext); } catch {}
  }
});

describe('GET /api/projects', () => {
  it('대시보드 projects 와 같은 행(이름·세션 수·토큰·별칭 번호)을 준다', async () => {
    const range = `from=${NOW - 3_600_000}&to=${NOW + 3_600_000}`;
    const projects = await get(`/api/projects?${range}`);
    const dashboard = await get(`/api/dashboard?${range}`);
    expect(projects.status).toBe(200);
    expect(projects.body.success).toBe(true);
    const rows = projects.body.data as ProjectRow[];
    expect(rows.map((r) => r.project_name).sort()).toEqual(['alpha', 'beta']);
    expect(rows.every((r) => typeof r.project_alias_no === 'number')).toBe(true);
    expect(rows).toEqual((dashboard.body.data as { projects: ProjectRow[] }).projects);
  });

  it('기간 밖이면 빈 배열', async () => {
    const { body } = await get(`/api/projects?from=${NOW + 3_600_000}&to=${NOW + 7_200_000}`);
    expect(body.data).toEqual([]);
  });

  it('GET 이 아니면 이 라우트가 받지 않는다', async () => {
    const res = await apiRouter(new Request('http://x/api/projects', { method: 'POST' }), db.instance);
    expect(res.status).not.toBe(200);
  });
});
