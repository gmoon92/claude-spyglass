/**
 * GET /api/usage/top-sessions — 라우트 계약 테스트 (5.2 4b-2, 컨펌 K3·B2)
 *
 * 재현한 문제:
 *  - 홈 「비싼 세션」 이 /api/usage/today top_sessions(오늘 고정)라 기간 단추(7일·30일·전체·직접 지정)를 따르지 못했다.
 *
 * 검증 범위:
 *  - 기간 없이 = 보관 기록 전체. 무게(입력 1·출력 5) 큰 순, 세션 단위 합. 모양 { session_id, weight, tokens, name, alias_no }.
 *  - from/to(ms, 둘 다 포함)로 좁히면 그 안의 호출만 더한다 — 순위가 바뀐다.
 *  - limit 기본 3, 1~20 로 자름. project 로 그 프로젝트 세션만. from/to 가 정수가 아니면 400.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createSession, createRequest } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-usage-top-sessions-${SUFFIX}.db`);
let db: SpyglassDatabase;

const BASE = 1_000_000_000_000;

/** 훅 도구 행 하나 = API 호출 하나(api_request_id 로 구분). 무게 = 입력 + 출력×5. */
function call(id: string, session: string, ts: number, input: number, output = 0): void {
  createRequest(db.instance, {
    id, session_id: session, timestamp: ts, type: 'tool_call', event_type: 'tool', api_request_id: `msg-${id}`,
    tokens_input: input, tokens_output: output, tokens_total: input + output, duration_ms: 10,
  });
}

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 'old', project_name: 'alpha', started_at: BASE });
  createSession(db.instance, { id: 'mid', project_name: 'alpha', started_at: BASE });
  createSession(db.instance, { id: 'new', project_name: 'beta', started_at: BASE });
  createSession(db.instance, { id: 'tiny', project_name: 'beta', started_at: BASE });
  // old: 오래전에 크게 씀(무게 1000).
  call('o1', 'old', BASE + 1_000, 1_000);
  createRequest(db.instance, { id: 'p1', session_id: 'old', timestamp: BASE + 900, type: 'prompt', event_type: 'prompt', turn_id: 'p1', preview: '가짜 표 만들기', prompt_origin: 'human' } as Parameters<typeof createRequest>[1]);
  // mid: 두 번에 나눠 씀(무게 300 + 출력 100×5 = 800).
  call('m1', 'mid', BASE + 5_000, 300);
  call('m2', 'mid', BASE + 6_000, 0, 100);
  // new: 최근에 씀(무게 600).
  call('n1', 'new', BASE + 9_000, 600);
  call('t1', 'tiny', BASE + 9_500, 10);
});

afterAll(() => {
  try { db.close(); } catch {}
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch {} }
});

interface TopResponse {
  success: boolean;
  data: Array<{ session_id: string; weight: number; tokens: number; name: string | null; alias_no: number | null }>;
  meta: { from: number | null; to: number | null; limit: number; project: string | null };
  error?: string;
}

async function get(query = '', status = 200): Promise<TopResponse> {
  const res = await apiRouter(new Request(`http://x/api/usage/top-sessions${query}`), db.instance);
  expect(res.status).toBe(status);
  return await res.json() as TopResponse;
}

describe('GET /api/usage/top-sessions', () => {
  it('기간 없이: 보관 기록 전체에서 세션별 무게 큰 순 3개', async () => {
    const body = await get();
    expect(body.success).toBe(true);
    expect(body.data).toEqual([
      { session_id: 'old', weight: 1000, tokens: 1000, name: '가짜 표 만들기', alias_no: 1 },
      { session_id: 'mid', weight: 800, tokens: 400, name: null, alias_no: 2 },
      { session_id: 'new', weight: 600, tokens: 600, name: null, alias_no: 3 },
    ]);
    expect(body.meta).toEqual({ from: null, to: null, limit: 3, project: null });
  });

  it('from/to(둘 다 포함)로 좁히면 그 안의 호출만 — 오래된 큰 세션이 빠진다', async () => {
    const body = await get(`?from=${BASE + 6_000}&to=${BASE + 9_500}`);
    expect(body.data.map((s) => [s.session_id, s.weight])).toEqual([['new', 600], ['mid', 500], ['tiny', 10]]);
  });

  it('limit 은 1~20 로 자르고 project 로 그 프로젝트 세션만', async () => {
    expect((await get('?limit=1')).data.map((s) => s.session_id)).toEqual(['old']);
    expect((await get('?limit=999')).meta.limit).toBe(20);
    expect((await get('?limit=0')).meta.limit).toBe(1);
    const beta = await get('?project=beta');
    expect(beta.data.map((s) => s.session_id)).toEqual(['new', 'tiny']);
    expect(beta.meta.project).toBe('beta');
  });

  it('from/to 가 정수가 아니면 400', async () => {
    const body = await get('?from=abc', 400);
    expect(body.success).toBe(false);
  });
});
