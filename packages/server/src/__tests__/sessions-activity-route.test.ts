/**
 * GET /api/sessions/activity?ids=a,b,c — 세션 한 일 요약 라우트 계약(F08, ADR-007).
 *
 * 응답: { success, data: { [session_id]: { files_edited, commands, web, duration_ms } } }
 *   - 최대 100개, ids 없으면 400, 넘으면 400(sessions/context 와 같은 규칙).
 *   - `/api/sessions/:id` catch-all 보다 먼저 잡혀야 한다(activity 를 세션 id 로 읽으면 404).
 *   - 파일 경로 원문은 싣지 않는다(CON-024). 집계 규칙 자체는 storage session-activity.test.ts.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-activity-route-${SUFFIX}.db`);
let db: SpyglassDatabase;
const NOW = Date.now();

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 'sa', project_name: 'p', started_at: NOW - 60_000 });
  createRequest(db.instance, { id: 'e1', session_id: 'sa', timestamp: NOW - 50_000, type: 'tool_call', event_type: 'tool', tool_name: 'Edit', tool_detail: '/Users/secret/a.ts' });
  createRequest(db.instance, { id: 'b1', session_id: 'sa', timestamp: NOW - 10_000, type: 'tool_call', event_type: 'tool', tool_name: 'Bash', tool_detail: 'ls' });
});
afterAll(() => {
  db.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) { try { unlinkSync(f); } catch { /* 없으면 무시 */ } }
});

const call = (qs: string, method = 'GET') =>
  apiRouter(new Request(`http://127.0.0.1:45277/api/sessions/activity${qs}`, { method }), db.instance);

describe('GET /api/sessions/activity', () => {
  it('세션별 요약을 주고 경로 원문은 싣지 않는다', async () => {
    const res = await call('?ids=sa,nope');
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('secret');
    expect(JSON.parse(text)).toEqual({ success: true, data: { sa: { files_edited: 1, commands: 1, web: 0, duration_ms: 40_000 } } });
  });

  it('ids 가 없거나 100개를 넘으면 400', async () => {
    expect((await call('')).status).toBe(400);
    const many = Array.from({ length: 101 }, (_, i) => `s${i}`).join(',');
    expect((await call(`?ids=${many}`)).status).toBe(400);
  });

  it('GET 이외는 처리하지 않는다', async () => {
    expect((await call('?ids=sa', 'POST')).status).toBe(404);
  });
});
