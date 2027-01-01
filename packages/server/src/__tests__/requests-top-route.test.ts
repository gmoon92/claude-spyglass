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
 *  - calls·rereadShare 는 그 기록이 든 부탁의 것이다.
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

  describe('그 부탁이 비싼 까닭', () => {
    const ask = (id: string, ts: number): void => {
      createRequest(db.instance, {
        id, session_id: 's3', timestamp: ts, type: 'prompt', turn_id: id, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
      });
    };
    const tool = (id: string, ts: number, tokens: number): void => {
      createRequest(db.instance, {
        id, session_id: 's3', timestamp: ts, type: 'tool_call', tool_name: 'Bash', tokens_input: 0, tokens_output: tokens, tokens_total: tokens, duration_ms: 0,
      });
    };
    const call = (key: string, ts: number, t: { input?: number; output?: number; write?: number; read?: number }): void => {
      db.instance.query(`INSERT INTO api_calls (session_id, call_key, ts, model, agent_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens,
                                                estimated, is_error, is_stream) VALUES ('s3', ?, ?, 'm', '', ?, ?, ?, ?, 0, 0, 0)`)
        .run(key, ts, t.input ?? 0, t.output ?? 0, t.write ?? 0, t.read ?? 0);
    };
    beforeAll(() => {
      createSession(db.instance, { id: 's3', project_name: 'p', started_at: BASE });
      tool('before', BASE + 50, 40);
      call('c0', BASE + 60, { read: 1_000 });
      ask('T1', BASE + 100);
      call('c1', BASE + 110, { input: 100, write: 80, read: 3_000 });
      tool('in-first', BASE + 120, 30);
      call('c2', BASE + 130, { output: 20, read: 3_000 });
      ask('T2', BASE + 200);
      call('c3', BASE + 210, { input: 10 });
      tool('in-second', BASE + 220, 20);
      ask('T3', BASE + 300);
      tool('not-counted', BASE + 310, 10);
    });
    const reasons = async () => Object.fromEntries((await get('?session_id=s3&limit=4')).data.map((r) => [r.id, [r.calls, r.rereadShare]]));

    it('같은 부탁의 호출만 세고, 다시 읽은 몫에 캐시 쓰기는 넣지 않는다', async () => {
      // 무게 100 + 5×20 + 1.25×80 + 0.1×6000 = 900, 읽기 600
      expect(await reasons()).toMatchObject({ 'in-first': [2, 600 / 900], 'in-second': [1, 0] });
    });

    it('앞선 부탁이 없거나 호출 기록이 없으면 null', async () => {
      expect(await reasons()).toMatchObject({ before: [null, null], 'not-counted': [null, null] });
    });
  });

  it('from/to 가 정수가 아니면 400', async () => {
    const body = await get('?from=yesterday', 400);
    expect(body.success).toBe(false);
  });
});
