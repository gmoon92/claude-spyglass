/**
 * ?project= — 대시보드·최근 요청·캐시 API 를 한 프로젝트로 좁히는 응답 형태 테스트 (프로젝트 선택 전체 적용).
 *
 * 재현한 문제: 화면에서 프로젝트를 골라도 지표(세션·요청·토큰·응답 시간·오류율)·요청 유형 도넛·캐시·최근 요청 표가
 *   모든 프로젝트 값이었다 — 세 API 가 project 파라미터를 받지 않았다.
 *
 * 검증 핵심:
 *  - project 없으면 기존 전체 응답(project: null).
 *  - project 가 있으면 summary·types·active·최근 요청·캐시가 그 프로젝트 값. projects(왼쪽 표)는 늘 전체.
 *  - 대시보드 캐시가 프로젝트별로 나뉜다(전체 응답을 프로젝트 요청에 돌려주지 않는다).
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { invalidateDashboardCacheNow } from '../routes/dashboard';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = `/tmp/spyglass-project-filter-${SUFFIX}.db`;
const NOW = Date.now() - 60_000;

let db: SpyglassDatabase;
let seq = 0;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 'a1', project_name: 'alpha', started_at: NOW - 10_000 });
  createSession(db.instance, { id: 'b1', project_name: 'beta', started_at: NOW - 10_000 });
  createSession(db.instance, { id: 'b2', project_name: 'beta', started_at: NOW - 10_000 });
  tool('a1', 10, 100, 3000);
  prompt('a1', 1000, 3000); // prompt 행 캐시는 직전 턴 값이라 캐시·토큰 집계에서 빠진다
  tool('b1', 40, 200);
  tool('b2', 60, 300);
});

afterEach(() => invalidateDashboardCacheNow());

afterAll(() => {
  db.close();
  for (const ext of ['', '-wal', '-shm']) {
    try { require('fs').unlinkSync(TEST_DB_PATH + ext); } catch {}
  }
});

function tool(session: string, duration: number, tokens: number, cacheRead = 0): void {
  createRequest(db.instance, {
    id: `r-${++seq}`, session_id: session, timestamp: NOW + seq, type: 'tool_call', event_type: 'tool', tool_name: 'Bash',
    tokens_input: tokens, tokens_output: 0, tokens_total: tokens, duration_ms: duration, tokens_confidence: 'high',
    cache_read_tokens: cacheRead,
  } as never);
}
function prompt(session: string, input: number, cacheRead: number): void {
  createRequest(db.instance, {
    id: `r-${++seq}`, session_id: session, timestamp: NOW + seq, type: 'prompt',
    tokens_input: input, tokens_output: 0, tokens_total: input, tokens_confidence: 'high', cache_read_tokens: cacheRead,
  } as never);
}

async function get<T>(path: string): Promise<T> {
  const res = await apiRouter(new Request(`http://x${path}`), db.instance);
  expect(res.status).toBe(200);
  return (await res.json()) as T;
}

const RANGE = `from=${NOW - 3_600_000}&to=${NOW + 3_600_000}`;

interface Dash {
  success: boolean;
  data: {
    project: string | null;
    summary: { totalSessions: number; totalRequests: number; totalTokens: number; avgDurationMs: number | null; errorRate: number };
    projects: Array<{ project_name: string }>;
    types: Array<{ type: string; count: number }>;
    active: Array<{ id: string }>;
  };
}

describe('GET /api/dashboard?project=', () => {
  it('없으면 전체(project: null)', async () => {
    const b = await get<Dash>(`/api/dashboard?${RANGE}`);
    expect(b.success).toBe(true);
    expect(b.data.project).toBeNull();
    expect(b.data.summary.totalSessions).toBe(3);
    expect(b.data.summary.totalTokens).toBe(3600); // 도구 행 3건 600 + a1 캐시 읽기 3000(프롬프트 행은 제외)
  });

  it('있으면 지표·유형은 그 프로젝트, projects 는 전체', async () => {
    const b = await get<Dash>(`/api/dashboard?${RANGE}&project=beta`);
    expect(b.data.project).toBe('beta');
    expect(b.data.summary.totalSessions).toBe(2);
    expect(b.data.summary.totalTokens).toBe(500);
    expect(b.data.summary.totalRequests).toBe(2);
    expect(b.data.summary.avgDurationMs).toBe(50);
    expect(b.data.types.map((t) => [t.type, t.count])).toEqual([['tool_call', 2]]);
    expect(b.data.projects.map((p) => p.project_name).sort()).toEqual(['alpha', 'beta']);
    for (const s of b.data.active) expect(['b1', 'b2']).toContain(s.id);
  });

  it('캐시가 프로젝트별로 나뉜다 — 전체 다음 프로젝트 요청이 전체 값을 받지 않는다', async () => {
    const all = await get<Dash>(`/api/dashboard?${RANGE}`);
    const alpha = await get<Dash>(`/api/dashboard?${RANGE}&project=alpha`);
    expect(all.data.summary.totalSessions).toBe(3);
    expect(alpha.data.summary.totalSessions).toBe(1);
    expect(alpha.data.project).toBe('alpha');
  });
});

describe('GET /api/requests?project=', () => {
  it('그 프로젝트 세션의 요청만, meta.project', async () => {
    const b = await get<{ data: Array<{ session_id: string }>; meta: { project: string | null; p95DurationMs: number } }>(
      `/api/requests?limit=50&${RANGE}&project=alpha`,
    );
    expect(b.meta.project).toBe('alpha');
    expect(b.data.length).toBe(2);
    expect(new Set(b.data.map((r) => r.session_id))).toEqual(new Set(['a1']));
    expect(b.meta.p95DurationMs).toBe(10);
    const all = await get<{ data: unknown[]; meta: { project: string | null } }>(`/api/requests?limit=50&${RANGE}`);
    expect(all.data.length).toBe(4);
    expect(all.meta.project).toBeNull();
  });

  it('by-type 도 좁힌다', async () => {
    const b = await get<{ data: Array<{ session_id: string }>; meta: { project: string | null } }>(
      `/api/requests/by-type/tool_call?${RANGE}&project=beta`,
    );
    expect(b.data.length).toBe(2);
    expect(b.meta.project).toBe('beta');
  });
});

describe('GET /api/stats/cache?project=', () => {
  it('그 프로젝트의 캐시 합계, meta.project', async () => {
    const alpha = await get<{ data: { cacheReadTokens: number; hitRate: number }; meta: { project: string | null } }>(
      `/api/stats/cache?${RANGE}&project=alpha`,
    );
    expect(alpha.meta.project).toBe('alpha');
    expect(alpha.data.cacheReadTokens).toBe(3000);
    // 토큰 단일 출처 — 도구 응답 행만(prompt 행 제외): 입력 100 + 캐시 읽기 3000
    expect(alpha.data.hitRate).toBeCloseTo(3000 / (100 + 3000), 4);
    const beta = await get<{ data: { cacheReadTokens: number } }>(`/api/stats/cache?${RANGE}&project=beta`);
    expect(beta.data.cacheReadTokens).toBe(0);
  });
});

describe('GET /api/requests/top?project=', () => {
  it('그 프로젝트 세션 요청 중 토큰 많은 순, meta.project', async () => {
    const b = await get<{ data: Array<{ session_id: string; tokens_total: number }>; meta: { project: string | null } }>(
      `/api/requests/top?limit=5&${RANGE}&project=beta`,
    );
    expect(b.meta.project).toBe('beta');
    expect(b.data.map((r) => [r.session_id, r.tokens_total])).toEqual([['b2', 300], ['b1', 200]]);
    const all = await get<{ data: Array<{ session_id: string }>; meta: { project: string | null } }>(`/api/requests/top?limit=1&${RANGE}`);
    expect(all.data.map((r) => r.session_id)).toEqual(['a1']); // 프롬프트 1000
    expect(all.meta.project).toBeNull();
  });
});

describe('GET /api/sessions/active?project=', () => {
  it('그 프로젝트의 활성 세션만, meta.project', async () => {
    const all = await get<{ data: Array<{ id: string }>; meta: { project: string | null } }>('/api/sessions/active');
    expect(all.meta.project).toBeNull();
    expect(all.data.map((s) => s.id).sort()).toEqual(['a1', 'b1', 'b2']); // 방금 활동한 세션 3개 — 빈 목록으로 통과하지 않게
    const beta = await get<{ data: Array<{ id: string }>; meta: { project: string | null } }>('/api/sessions/active?project=beta');
    expect(beta.meta.project).toBe('beta');
    for (const s of beta.data) expect(['b1', 'b2']).toContain(s.id);
    expect(beta.data.length).toBe(all.data.filter((s) => s.id.startsWith('b')).length);
  });
});

