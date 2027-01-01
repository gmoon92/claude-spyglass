/**
 * 목록 API 의 ?limit= 공통 상한 — 라우트 계약 테스트.
 *
 * 재현한 문제:
 *  - GET /api/events/by-type?limit=200000 하나가 서버를 17~19초 멈췄다(상한 없음).
 *  - limit=-1 은 SQLite 에서 무제한이라 전체를 읽었고, limit=abc 는 datatype mismatch 예외로 500 이 났다.
 *
 * 검증 범위:
 *  - limit 을 받는 목록 라우트 전부: 양의 정수가 아니면 400, 상한을 넘으면 낮추고 meta 로 알린다.
 *  - 뒤에 행이 더 있으면 요청한 limit 과 상관없이 truncated 를 싣고, 다 줬으면 싣지 않는다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createEvent, createProxyRequest, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { EVENTS_MAX_LIMIT, LIST_MAX_LIMIT } from '../routes/_shared';

const TEST_DB_PATH = join(tmpdir(), `spyglass-list-limit-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`);
const BASE = 1_000_000_000_000;
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'p', started_at: BASE });
  db.instance.transaction(() => {
    for (let i = 0; i <= EVENTS_MAX_LIMIT; i++) {
      createEvent(db.instance, {
        event_id: `e${i}`, event_type: 'PostToolBatch', session_id: 's1', timestamp: BASE + i, payload: '{}',
      });
    }
  })();
  createSession(db.instance, { id: 's2', project_name: 'p', started_at: BASE + 1 });
  createRequest(db.instance, { id: 'old', session_id: 's2', timestamp: BASE - 1, type: 'prompt' }); // 요청이 없는 세션은 목록에 나오지 않는다
  for (let i = 0; i < 3; i++) {
    createRequest(db.instance, { id: `r${i}`, session_id: 's1', timestamp: BASE + i, type: 'prompt' });
    createProxyRequest(db.instance, { id: `x${i}`, session_id: 's1', timestamp: BASE + i, method: 'POST', path: '/v1/messages' } as never);
  }
});

afterAll(() => {
  try { db.close(); } catch {}
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch {} }
});

interface ListResponse {
  data: Array<Record<string, unknown>>;
  meta: { total?: number; returned?: number; limit: number; requested_limit?: number; truncated?: boolean };
  error?: string;
}

async function get(path: string, status = 200): Promise<ListResponse> {
  const res = await apiRouter(new Request(`http://x${path}`), db.instance);
  expect(res.status).toBe(status);
  return await res.json() as ListResponse;
}

const LISTS: Array<[path: string, max: number]> = [
  ['/api/events', 500],
  ['/api/events/by-type/PostToolBatch', 500],
  ['/api/sessions', LIST_MAX_LIMIT],
  ['/api/sessions/s1/events', 500],
  ['/api/sessions/s1/requests', LIST_MAX_LIMIT],
  ['/api/projects/p/sessions', LIST_MAX_LIMIT],
  ['/api/requests', LIST_MAX_LIMIT],
  ['/api/requests/by-type/prompt', LIST_MAX_LIMIT],
  ['/api/proxy-requests', LIST_MAX_LIMIT],
  ['/api/system-prompts', 500],
  ['/api/stats/tools', LIST_MAX_LIMIT],
  ['/api/stats/projects', LIST_MAX_LIMIT],
];

describe('목록 API limit 상한', () => {
  it.each(LISTS)('%s — 상한으로 낮추고 요청한 값을 meta 에 남긴다', async (path, max) => {
    expect((await get(`${path}?limit=200000`)).meta).toMatchObject({ limit: max, requested_limit: 200000 });
    expect((await get(`${path}?limit=${max}`)).meta).not.toHaveProperty('requested_limit');
  });

  it.each(LISTS)('%s — 양의 정수가 아니면 400', async (path) => {
    for (const bad of ['-1', '0', 'abc', '10abc', '1.5']) {
      expect((await get(`${path}?limit=${bad}`, 400)).error).toBe('limit must be a positive integer');
    }
  });

  /** 행 수가 상한보다 많거나 정해져 있는 목록 — [경로, 전체 행 수]. */
  const COUNTED: Array<[path: string, total: number]> = [
    ['/api/events', EVENTS_MAX_LIMIT + 1],
    ['/api/events/by-type/PostToolBatch', EVENTS_MAX_LIMIT + 1],
    ['/api/sessions/s1/events', EVENTS_MAX_LIMIT + 1],
    ['/api/sessions/s1/requests', 3],
    ['/api/requests', 4],
    ['/api/requests/by-type/prompt', 4],
    ['/api/projects/p/sessions', 2],
    ['/api/sessions', 2],
    ['/api/proxy-requests', 3],
    ['/api/proxy-requests?session_id=s1', 3],
  ];
  const withLimit = (path: string, limit: number) => `${path}${path.includes('?') ? '&' : '?'}limit=${limit}`;

  it.each(COUNTED)('%s — 상한보다 작은 limit 이어도 뒤에 행이 더 있으면 truncated', async (path, total) => {
    const limit = Math.min(total - 1, EVENTS_MAX_LIMIT);
    const cut = await get(withLimit(path, limit));
    expect(cut.data).toHaveLength(limit);
    expect(cut.meta).toMatchObject({ limit, truncated: true });
    expect(cut.meta).not.toHaveProperty('requested_limit');
  });

  it.each(COUNTED.filter(([, total]) => total <= EVENTS_MAX_LIMIT))('%s — 딱 맞게 다 줬으면 truncated 가 없다', async (path, total) => {
    const all = await get(withLimit(path, total));
    expect(all.data).toHaveLength(total);
    expect(all.meta).not.toHaveProperty('truncated');
  });

  it.each(['/api/sessions', '/api/projects/p/sessions'])('%s — 잘려도 total 은 기간 안 모든 세션 수, returned 는 준 줄 수', async (path) => {
    const before = (await get(path)).data.length;
    expect((await get(`${path}?limit=1`)).meta).toMatchObject({ total: before, returned: 1, truncated: true });
    expect((await get(`${path}?limit=${before}`)).meta).toMatchObject({ total: before, returned: before });
    for (const project_name of ['p', 'q']) {
      const id = `older-${project_name}-${path.length}`;
      createSession(db.instance, { id, project_name, started_at: BASE - 10_000 });
      createRequest(db.instance, { id, session_id: id, timestamp: BASE - 10_000, type: 'prompt' });
    }
    expect((await get(`${path}?limit=1&from=${BASE - 1}`)).meta.total).toBe(2);
    expect((await get(`${path}?limit=1`)).meta.total).toBe((await get(path)).data.length);
  });

  it('자를 때 오래된 쪽이 빠진다 — 세션 프록시 목록은 오래된 순이어도 최신 행이 남는다', async () => {
    const ids = async (path: string) => (await get(path)).data.map((r) => r.id);
    expect(await ids('/api/proxy-requests?session_id=s1&limit=2')).toEqual(['x1', 'x2']);
    expect(await ids('/api/requests?limit=2')).toEqual(['r2', 'r1']);
  });
});
