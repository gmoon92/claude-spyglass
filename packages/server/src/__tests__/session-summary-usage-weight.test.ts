/**
 * GET /api/sessions/:id/summary · /api/sessions/summary 의 usage_weight (5.2, 기획 D3)
 *
 * 재현한 문제:
 *  - 세션 상세 사실 줄 「사용량」 이 원 토큰(summary tokens.total)만 받아 목록·홈의 비용 무게와 어긋났다.
 *
 * 검증 범위:
 *  - 한 세션 요약·목록형 요약 모두 usage_weight = 세션 목록 행(/api/sessions)의 usage_weight 와 같은 값.
 *  - 캐시 계수(1.25·0.1)가 들어간 소수 값, 호출 없는 세션은 0. 기존 tokens 는 그대로.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createSession, createRequest } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-summary-usage-weight-${SUFFIX}.db`);
let db: SpyglassDatabase;
const BASE = Date.now() - 60_000;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 'busy', project_name: 'alpha', started_at: BASE });
  createSession(db.instance, { id: 'quiet', project_name: 'alpha', started_at: BASE + 1 });
  // busy: 입력 10 + 출력 2×5 + 캐시 쓰기 4×1.25 + 캐시 읽기 15×0.1 = 26.5
  createRequest(db.instance, {
    id: 'b1', session_id: 'busy', timestamp: BASE + 1_000, type: 'tool_call', event_type: 'tool', api_request_id: 'msg-b1',
    tokens_input: 10, tokens_output: 2, tokens_total: 12, duration_ms: 10, cache_creation_tokens: 4, cache_read_tokens: 15,
  });
  createRequest(db.instance, {
    id: 'q1', session_id: 'quiet', timestamp: BASE + 2_000, type: 'prompt', event_type: 'prompt',
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
  });
});

afterAll(() => {
  try { db.close(); } catch {}
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch {} }
});

async function json<T>(path: string): Promise<T> {
  const res = await apiRouter(new Request(`http://x${path}`), db.instance);
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: T }).data;
}

describe('세션 요약의 usage_weight', () => {
  it('한 세션 요약 — 비용 무게(소수), 호출 없으면 0, 기존 tokens 그대로', async () => {
    const busy = await json<{ usage_weight: number; tokens: unknown }>('/api/sessions/busy/summary');
    expect(busy.usage_weight).toBe(26.5);
    expect(busy.tokens).toBeDefined();
    expect((await json<{ usage_weight: number }>('/api/sessions/quiet/summary')).usage_weight).toBe(0);
  });

  it('목록형 요약·세션 목록 행과 같은 값', async () => {
    const list = await json<Array<{ id?: string; session_id?: string; usage_weight: number }>>('/api/sessions/summary?limit=10');
    const rows = await json<Array<{ id: string; usage_weight: number }>>('/api/sessions');
    const fromRows = new Map(rows.map((r) => [r.id, r.usage_weight]));
    expect(list.length).toBe(2);
    for (const s of list) expect(s.usage_weight).toBe(fromRows.get((s.session_id ?? s.id)!)!);
  });
});
