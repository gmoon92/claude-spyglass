/**
 * GET /api/sessions/:id/compactions — 세션 압축 이력 HTTP 계약.
 *
 * 검증 범위: 응답 envelope(success·data·meta.total), 압축 1건의 필드, 없는 세션 404,
 *   `/api/sessions/:id` catch-all 보다 먼저 매칭되는지(라우터 순서).
 * 계산 세부(묶기·전후 값)는 storage session-compactions.test.ts 가 맡는다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import {
  SpyglassDatabase, createSession, createProxyRequest, createEvent, invalidateModelLimitsCache,
} from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-compactions-${SUFFIX}.db`);
let db: SpyglassDatabase;

const NOW = Date.now() - 60_000;
const SESSION = crypto.randomUUID();
const SESSION_NONE = crypto.randomUUID();

beforeAll(() => {
  invalidateModelLimitsCache();
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  for (const sid of [SESSION, SESSION_NONE]) {
    createSession(db.instance, { id: sid, project_name: 'compactions-test', started_at: NOW - 30_000 });
  }
  const proxy = (id: string, ts: number, ctx: number) => createProxyRequest(db.instance, {
    id, timestamp: ts, method: 'POST', path: '/v1/messages', model: 'claude-opus-5-5',
    session_id: SESSION, tokens_input: ctx, tools_count: 20, messages_count: 50,
  });
  proxy('c1', NOW, 900_000);
  createEvent(db.instance, {
    event_id: `ev-${SUFFIX}-1`, event_type: 'PreCompact', session_id: SESSION,
    timestamp: NOW + 1_000, payload: JSON.stringify({ trigger: 'manual' }),
  });
  createEvent(db.instance, {
    event_id: `ev-${SUFFIX}-2`, event_type: 'SessionStart', session_id: SESSION,
    timestamp: NOW + 2_000, payload: '{}', source: 'compact',
  });
  proxy('c2', NOW + 3_000, 60_000);
});

afterAll(() => {
  try { db.close(); } catch {}
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch {} }
  invalidateModelLimitsCache();
});

async function get(path: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await apiRouter(new Request(`http://x${path}`), db.instance);
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}

describe('GET /api/sessions/:id/compactions', () => {
  it('압축 1건 — 시각·trigger·전후 토큰·한도', async () => {
    const { status, body } = await get(`/api/sessions/${SESSION}/compactions`);
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.meta).toEqual({ total: 1 });
    expect((body.data as unknown[])[0]).toEqual({
      at: NOW + 1_000,
      completed_at: NOW + 2_000,
      trigger: 'manual',
      pre_tokens: 900_000,
      pre_at: NOW,
      post_tokens: 60_000,
      post_at: NOW + 3_000,
      window_max: 1_000_000,
      window_why: 'unknown',
    });
  });

  it('압축이 없는 세션 — 빈 배열', async () => {
    const { status, body } = await get(`/api/sessions/${SESSION_NONE}/compactions`);
    expect(status).toBe(200);
    expect(body.data).toEqual([]);
  });

  it('없는 세션 — 404 (catch-all 세션 상세로 새지 않는다)', async () => {
    const { status, body } = await get(`/api/sessions/nope-${SUFFIX}/compactions`);
    expect(status).toBe(404);
    expect(body.success).toBe(false);
  });
});
