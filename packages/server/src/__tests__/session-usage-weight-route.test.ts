/**
 * GET /api/sessions · /api/projects/:name/sessions 행의 usage_weight — 라우트 계약 테스트 (5.2, 기획 D3)
 *
 * 재현한 문제:
 *  - 세션 목록 「사용량」 칸이 원 토큰(total_tokens)만 받아, 홈과 같은 1차 숫자(비용 무게)를 보일 수 없었다.
 *
 * 검증 범위:
 *  - 행마다 usage_weight = 보관 기록 전체의 비용 무게. 출처가 홈 「비싼 세션」(/api/usage/top-sessions)과 같아
 *    같은 세션이면 값이 같다(캐시 계수 1.25·0.1, 같은 응답이 두 번 찍힌 훅 행은 한 번 — 단순 합과 다르다).
 *  - 호출이 없는 세션은 0. 기존 필드(total_tokens)는 그대로. 프로젝트 목록도 같은 값.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createSession, createRequest } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-session-usage-weight-${SUFFIX}.db`);
let db: SpyglassDatabase;

const BASE = 1_000_000_000_000;

interface Tokens { input?: number; output?: number; cacheCreation?: number; cacheRead?: number }

/** 훅 도구 행 하나. api_request_id 가 같으면 같은 API 호출(두 번 찍힌 응답). */
function call(id: string, session: string, ts: number, t: Tokens, msg = `msg-${id}`): void {
  const input = t.input ?? 0, output = t.output ?? 0;
  createRequest(db.instance, {
    id, session_id: session, timestamp: ts, type: 'tool_call', event_type: 'tool', api_request_id: msg,
    tokens_input: input, tokens_output: output, tokens_total: input + output, duration_ms: 10,
    cache_creation_tokens: t.cacheCreation ?? 0, cache_read_tokens: t.cacheRead ?? 0,
  });
}

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 'cachey', project_name: 'alpha', started_at: BASE + 3 });
  createSession(db.instance, { id: 'dup', project_name: 'alpha', started_at: BASE + 2 });
  createSession(db.instance, { id: 'idle', project_name: 'beta', started_at: BASE + 1 });
  // cachey: 입력 10 + 출력 2×5 + 캐시 쓰기 4×1.25 + 캐시 읽기 15×0.1 = 26.5
  call('c1', 'cachey', BASE + 1_000, { input: 10, output: 2, cacheCreation: 4, cacheRead: 15 });
  // dup: 같은 응답(msg-same)이 두 행 — 한 번만 센다(100). 단순 합이면 200.
  call('d1', 'dup', BASE + 2_000, { input: 100 }, 'msg-same');
  call('d2', 'dup', BASE + 2_001, { input: 100 }, 'msg-same');
  // idle: 프롬프트만 있고 API 호출이 없다(목록은 요청 행이 있는 세션만 보인다) — 무게 0.
  createRequest(db.instance, {
    id: 'i1', session_id: 'idle', timestamp: BASE + 3_000, type: 'prompt', event_type: 'prompt',
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
  });
});

afterAll(() => {
  try { db.close(); } catch {}
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch {} }
});

type Row = { id: string; usage_weight: number; total_tokens: number };

async function rows(path: string): Promise<Row[]> {
  const res = await apiRouter(new Request(`http://x${path}`), db.instance);
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: Row[] }).data;
}

async function topWeights(): Promise<Map<string, number>> {
  const res = await apiRouter(new Request('http://x/api/usage/top-sessions?limit=20'), db.instance);
  const body = (await res.json()) as { data: Array<{ session_id: string; weight: number }> };
  return new Map(body.data.map((s) => [s.session_id, s.weight]));
}

describe('세션 목록 행의 usage_weight', () => {
  it('/api/sessions — 비용 무게(캐시 계수·같은 응답 한 번), 호출 없으면 0', async () => {
    const byId = new Map((await rows('/api/sessions')).map((r) => [r.id, r]));
    expect(byId.get('cachey')!.usage_weight).toBe(26.5);
    expect(byId.get('dup')!.usage_weight).toBe(100);
    expect(byId.get('idle')!.usage_weight).toBe(0);
    // 기존 필드는 그대로 남는다.
    expect(typeof byId.get('cachey')!.total_tokens).toBe('number');
  });

  it('같은 세션이면 홈 「비싼 세션」(top-sessions) 무게와 같다', async () => {
    const top = await topWeights();
    for (const r of await rows('/api/sessions')) {
      expect(r.usage_weight).toBe(top.get(r.id) ?? 0);
    }
  });

  it('/api/projects/:name/sessions 도 같은 값', async () => {
    const alpha = await rows('/api/projects/alpha/sessions');
    expect(Object.fromEntries(alpha.map((r) => [r.id, r.usage_weight]))).toEqual({ cachey: 26.5, dup: 100 });
  });
});
