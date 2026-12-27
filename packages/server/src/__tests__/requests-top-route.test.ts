/**
 * GET /api/requests/top — 라우트 계약 테스트 (ux-clarity F3 후속).
 *
 * 재현한 문제:
 *  - 기간을 받지 않아 대시보드 날짜 필터와 묶을 수 없었다(보관 중인 전체에서만 골랐다).
 *  - SELECT * 라 payload 원문(사용자 입력 전체)까지 API 로 나갔다.
 *
 * 검증 범위:
 *  - 응답 모양: data[] 는 tokens_total 큰 순, payload·payload_algo 없음, preview 는 있음.
 *    meta.{from,to,limit,project}.
 *  - from/to(ms, 둘 다 포함)·session_id·limit(1~100 로 자름) 해석.
 *  - from/to 가 정수가 아니면 400.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createSession, createRequest } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-requests-top-${SUFFIX}.db`);
let db: SpyglassDatabase;

const BASE = 1_000_000_000_000;

function put(id: string, session: string, ts: number, tokens: number): void {
  createRequest(db.instance, {
    id, session_id: session, timestamp: ts, type: 'prompt',
    tokens_input: tokens, tokens_output: 0, tokens_total: tokens, duration_ms: 10,
    payload: `{"prompt":"secret body ${id}"}`, preview: `preview ${id}`,
  });
}

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'p', started_at: BASE });
  createSession(db.instance, { id: 's2', project_name: 'p', started_at: BASE });
  put('old-big', 's1', BASE + 1_000, 900);
  put('mid', 's1', BASE + 5_000, 500);
  put('new', 's2', BASE + 9_000, 300);
  put('new-small', 's2', BASE + 9_500, 100);
});

afterAll(() => {
  try { db.close(); } catch {}
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch {} }
});

interface TopResponse {
  success: boolean;
  data: Array<Record<string, unknown>>;
  meta: { from: number | null; to: number | null; limit: number; project: string | null };
  error?: string;
}

async function get(query = '', status = 200): Promise<TopResponse> {
  const res = await apiRouter(new Request(`http://x/api/requests/top${query}`), db.instance);
  expect(res.status).toBe(status);
  return await res.json() as TopResponse;
}

describe('GET /api/requests/top', () => {
  it('기간 없이: 전체에서 토큰 큰 순, payload 원문은 나가지 않는다', async () => {
    const body = await get();
    expect(body.success).toBe(true);
    expect(body.data.map((r) => r.id)).toEqual(['old-big', 'mid', 'new', 'new-small']);
    for (const r of body.data) {
      expect(r).not.toHaveProperty('payload');
      expect(r).not.toHaveProperty('payload_algo');
    }
    expect(body.data[0]).toMatchObject({ session_id: 's1', type: 'prompt', tokens_total: 900, preview: 'preview old-big' });
    expect(JSON.stringify(body)).not.toContain('secret body');
    expect(body.meta).toEqual({ from: null, to: null, limit: 10, project: null });
  });

  it('from/to(둘 다 포함)로 기간을 좁힌다', async () => {
    const body = await get(`?from=${BASE + 5_000}&to=${BASE + 9_000}`);
    expect(body.data.map((r) => r.id)).toEqual(['mid', 'new']);
    expect(body.meta).toMatchObject({ from: BASE + 5_000, to: BASE + 9_000 });
  });

  it('from 만 주면 그 뒤 전체', async () => {
    const body = await get(`?from=${BASE + 2_000}`);
    expect(body.data.map((r) => r.id)).toEqual(['mid', 'new', 'new-small']);
  });

  it('session_id 와 limit', async () => {
    const body = await get('?session_id=s2&limit=1');
    expect(body.data.map((r) => r.id)).toEqual(['new']);
    expect(body.meta.limit).toBe(1);
  });

  it('limit 는 1~100 으로 자르고, 숫자가 아니면 기본 10', async () => {
    expect((await get('?limit=0')).meta.limit).toBe(1);
    expect((await get('?limit=5000')).meta.limit).toBe(100);
    expect((await get('?limit=abc')).meta.limit).toBe(10);
  });

  it('from/to 가 정수가 아니면 400', async () => {
    const body = await get('?from=yesterday', 400);
    expect(body.success).toBe(false);
  });
});
