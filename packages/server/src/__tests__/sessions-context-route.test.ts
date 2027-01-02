/**
 * GET /api/sessions/context?ids= — 세션 목록용 현재 컨텍스트 % 일괄 조회 HTTP 계약(ux-clarity F1).
 *
 * 검증 범위: 응답 envelope(success·data 맵), 세션별 필드(latest_pct·stage·awaiting_post_compact),
 *   본체 요청이 없는 세션은 빠진다, ids 누락·과다 400, `/api/sessions/:id` catch-all 보다 먼저 매칭.
 * 단계 판정 세부(임계·압축 대기)는 metrics context-saturation.test.ts 가 맡는다.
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
const TEST_DB_PATH = join(tmpdir(), `spyglass-sessions-context-${SUFFIX}.db`);
let db: SpyglassDatabase;

const NOW = Date.now() - 60_000;
const HOT = crypto.randomUUID();      // 90% — 압축 임박
const COMPACTED = crypto.randomUUID(); // 압축 시작 뒤 아직 요청 없음
const EMPTY = crypto.randomUUID();     // 본체 요청 없음

beforeAll(() => {
  invalidateModelLimitsCache();
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  for (const sid of [HOT, COMPACTED, EMPTY]) {
    createSession(db.instance, { id: sid, project_name: 'sessions-context-test', started_at: NOW - 30_000 });
  }
  const proxy = (id: string, session: string, ts: number, ctx: number) => createProxyRequest(db.instance, {
    id, timestamp: ts, method: 'POST', path: '/v1/messages', model: 'claude-opus-5-5',
    session_id: session, tokens_input: ctx, tools_count: 20, messages_count: 50,
  });
  proxy(`h1-${SUFFIX}`, HOT, NOW, 900_000);
  proxy(`c1-${SUFFIX}`, COMPACTED, NOW, 950_000);
  createEvent(db.instance, {
    event_id: `ev-${SUFFIX}-1`, event_type: 'PreCompact', session_id: COMPACTED,
    timestamp: NOW + 1_000, payload: JSON.stringify({ trigger: 'auto' }),
  });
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

describe('GET /api/sessions/context', () => {
  it('세션별 현재 컨텍스트 % 와 단계를 id 맵으로 돌려준다', async () => {
    const { status, body } = await get(`/api/sessions/context?ids=${HOT},${COMPACTED},${EMPTY}`);
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    const data = body.data as Record<string, Record<string, unknown>>;
    expect(data[HOT]).toEqual({
      latest_pct: 0.9,
      basis: { max: 1_000_000, why: 'unknown' },
      latest_context_tokens: 900_000,
      latest_at: NOW,
      stage: 'critical',
      awaiting_post_compact: false,
    });
    expect(data[COMPACTED]).toMatchObject({ stage: null, awaiting_post_compact: true });
    // 본체 요청이 없는 세션은 표시할 값이 없어 빠진다.
    expect(EMPTY in data).toBe(false);
  });

  it('ids 가 없으면 400', async () => {
    const { status, body } = await get('/api/sessions/context');
    expect(status).toBe(400);
    expect(body.success).toBe(false);
  });

  it('ids 가 100개를 넘으면 400', async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `s${i}`).join(',');
    const { status } = await get(`/api/sessions/context?ids=${ids}`);
    expect(status).toBe(400);
  });
});
