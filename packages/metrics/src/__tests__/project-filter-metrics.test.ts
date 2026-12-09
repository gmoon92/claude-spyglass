/**
 * ?project= — 왼쪽 카드(토큰 · 최근 24시간, 캐시 적중률)를 한 프로젝트로 좁히는 응답 형태 테스트 (프로젝트 선택 전체 적용).
 *
 * 재현한 문제: 프로젝트를 고르면 대시보드 나머지는 좁혀지는데 왼쪽 카드 3장은 모든 프로젝트 값이었다
 *   (/api/metrics/burn-rate·cache-trend 가 project 를 받지 않음).
 *
 * 검증 핵심: project 없으면 전체(meta.project null), 있으면 그 프로젝트 세션의 호출만 센다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { SpyglassDatabase, closeDatabase, createSession, createRequest } from '@spyglass/storage';
import { metricsRouter } from '../router';
import { servedPorts } from '@spyglass/types';

const SERVED_ORIGIN = `http://localhost:${[...servedPorts()][0]}`;
const TEST_DB_PATH = `/tmp/spyglass-metrics-project-${Date.now()}-${process.pid}.db`;
const HOUR = 3_600_000;
const T0 = 1778904000000;
let db: SpyglassDatabase;
let seq = 0;

function tool(session: string, input: number, cacheRead: number): void {
  createRequest(db.instance, {
    id: `r-${++seq}`, session_id: session, timestamp: T0 + seq * 1000, type: 'tool_call', event_type: 'tool', tool_name: 'Bash',
    tokens_input: input, tokens_output: 0, tokens_total: input, cache_read_tokens: cacheRead, tokens_confidence: 'high',
  } as never);
}

beforeEach(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 'a1', project_name: 'alpha', started_at: T0 - HOUR });
  createSession(db.instance, { id: 'b1', project_name: 'beta', started_at: T0 - HOUR });
  tool('a1', 100, 900);
  tool('b1', 300, 0);
});
afterEach(() => {
  closeDatabase();
  for (const ext of ['', '-wal', '-shm']) {
    try { require('fs').unlinkSync(TEST_DB_PATH + ext); } catch {}
  }
});

async function body<T>(path: string): Promise<{ success: boolean; data: T; meta: { project?: string | null } }> {
  const res = await metricsRouter(new Request(`http://localhost${path}`, { headers: { Origin: SERVED_ORIGIN } }), db.instance);
  expect(res!.status).toBe(200);
  return res!.json() as never;
}
const RANGE = `from=${T0}&to=${T0 + HOUR}`;

describe('GET /api/metrics/burn-rate?project=', () => {
  it('없으면 전체, 있으면 그 프로젝트 토큰만', async () => {
    const all = await body<{ current_total: number }>(`/api/metrics/burn-rate?${RANGE}`);
    expect(all.meta.project).toBeNull();
    expect(all.data.current_total).toBe(100 + 900 + 300);
    const beta = await body<{ current_total: number }>(`/api/metrics/burn-rate?${RANGE}&project=beta`);
    expect(beta.meta.project).toBe('beta');
    expect(beta.data.current_total).toBe(300);
  });
});

describe('GET /api/metrics/cache-trend?project=', () => {
  it('그 프로젝트의 기간 적중률', async () => {
    const alpha = await body<{ hit_rate_window: number | null }>(`/api/metrics/cache-trend?${RANGE}&project=alpha`);
    expect(alpha.meta.project).toBe('alpha');
    expect(alpha.data.hit_rate_window).toBeCloseTo(0.9, 4);
    const beta = await body<{ hit_rate_window: number | null }>(`/api/metrics/cache-trend?${RANGE}&project=beta`);
    expect(beta.data.hit_rate_window).toBe(0);
    const none = await body<{ hit_rate_window: number | null }>(`/api/metrics/cache-trend?${RANGE}&project=none`);
    expect(none.data.hit_rate_window).toBeNull();
  });
});
