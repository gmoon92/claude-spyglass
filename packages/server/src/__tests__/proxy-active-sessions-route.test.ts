/**
 * GET /api/proxy/active-sessions — 라우트 계약 테스트.
 *
 * 쓰임: 데스크톱 앱·종료 명령이 spyglass 를 끄기 전에 "프록시를 쓰는 활성 세션 N개가 끊깁니다" 를 경고한다.
 * 응답 모양: { success, data: { count, window_seconds, sessions: [{ session_id, project, last_request_at }] } }
 *
 * 활성 판정 규칙 자체는 storage proxy-active-sessions.test.ts 가 고정한다. 여기서는 HTTP 경계만 본다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-proxy-active-${SUFFIX}.db`);
let db: SpyglassDatabase;
const NOW = Date.now();

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  const d = db.instance;
  d.query('INSERT INTO sessions (id, project_name, started_at, ended_at) VALUES (?, ?, ?, ?)').run('live', 'hub', NOW - 3_600_000, null);
  d.query('INSERT INTO sessions (id, project_name, started_at, ended_at) VALUES (?, ?, ?, ?)').run('done', 'hub', NOW - 3_600_000, NOW - 1_000);
  d.query('INSERT INTO proxy_requests (id, timestamp, method, path, session_id) VALUES (?, ?, ?, ?, ?)').run('p1', NOW - 5_000, 'POST', '/v1/messages', 'live');
  d.query('INSERT INTO proxy_requests (id, timestamp, method, path, session_id) VALUES (?, ?, ?, ?, ?)').run('p2', NOW - 5_000, 'POST', '/v1/messages', 'done');
});
afterAll(() => {
  db.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

function call(method = 'GET'): Promise<Response> {
  return apiRouter(new Request('http://127.0.0.1:45277/api/proxy/active-sessions', { method }), db.instance);
}

describe('GET /api/proxy/active-sessions', () => {
  it('활성 세션 수·창(초)·세션 목록을 준다', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.count).toBe(1);
    expect(body.data.window_seconds).toBe(1800);
    expect(body.data.sessions).toHaveLength(1);
    expect(body.data.sessions[0].session_id).toBe('live');
    expect(body.data.sessions[0].project).toBe('hub');
    expect(typeof body.data.sessions[0].last_request_at).toBe('number');
  });

  it('GET 이외 메서드는 처리하지 않는다(404)', async () => {
    const res = await call('POST');
    expect(res.status).toBe(404);
  });
});
