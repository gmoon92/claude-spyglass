/**
 * /api/dashboard projects 의 가리기 별칭 번호(5.0.1 E5 빈틈) — 왼쪽 프로젝트 목록이 '프로젝트 n' 으로 가리려면
 * 프로젝트 행마다 project_alias_no 가 있어야 한다. 번호가 없는 이름은 null.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { SpyglassDatabase, assignSessionAliasNumbers, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { invalidateDashboardCacheNow } from '../routes/dashboard';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = `/tmp/spyglass-dash-alias-${SUFFIX}.db`;
const NOW = Date.now() - 60_000;
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'alpha', started_at: NOW - 10_000 });
  createSession(db.instance, { id: 's2', project_name: 'beta', started_at: NOW - 5_000 });
  assignSessionAliasNumbers(db.instance, 's1', 'alpha', NOW - 10_000);
  assignSessionAliasNumbers(db.instance, 's2', 'beta', NOW - 5_000);
  for (const [id, sid] of [['r1', 's1'], ['r2', 's2']]) {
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

describe('GET /api/dashboard — projects 별칭 번호', () => {
  it('프로젝트 행마다 project_alias_no(서버 고정 번호)', async () => {
    const path = `/api/dashboard?fromTs=${NOW - 3_600_000}&toTs=${NOW + 3_600_000}`;
    const body = (await (await apiRouter(new Request(`http://x${path}`), db.instance)).json()) as {
      data: { projects: Array<{ project_name: string; project_alias_no: number | null }> };
    };
    const byName = Object.fromEntries(body.data.projects.map((p) => [p.project_name, p.project_alias_no]));
    const nums = Object.values(byName);
    expect(Object.keys(byName).sort()).toEqual(['alpha', 'beta']);
    expect(nums.every((n) => typeof n === 'number')).toBe(true);
    expect(new Set(nums).size).toBe(2);
  });
});
