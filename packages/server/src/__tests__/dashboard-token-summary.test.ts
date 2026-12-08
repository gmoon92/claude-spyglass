/**
 * /api/dashboard summary 의 요청·토큰 정의 테스트 (ux-clarity A6).
 *
 * 결정(사용자): 토큰 = 프록시 실측(API 호출 1건 = 1행) 기준, 기본 표시는 캐시 포함 전체.
 * 프록시를 거치지 않은 세션은 훅 추정값을 쓰고 tokensEstimated 로 알린다.
 *
 * 재현한 버그(예전 summary): totalRequests 는 도구 호출 행 수, totalTokens 는 도구 행의 입력+출력(캐시 제외)이었다.
 *  - 병렬 도구 행이 같은 API 응답 usage 를 각자 가져 중복 합산됐다.
 *  - 프록시 실측 호출(proxy_requests)은 세지 않았다.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { SpyglassDatabase, createProxyRequest, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { invalidateDashboardCacheNow } from '../routes/dashboard';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = `/tmp/spyglass-dash-token-${SUFFIX}.db`;
const NOW = Date.now() - 60_000;

let db: SpyglassDatabase;

interface Summary {
  totalRequests: number;
  totalTokens: number;
  tokensEstimated: boolean;
  estimatedTokens: number;
  tokenBreakdown: { input: number; output: number; cacheCreation: number; cacheRead: number };
}

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 'proxied', project_name: 'p', started_at: NOW - 10_000 });
  createSession(db.instance, { id: 'hookonly', project_name: 'p', started_at: NOW - 10_000 });
});

afterEach(() => {
  db.instance.run('DELETE FROM requests');
  db.instance.run('DELETE FROM proxy_requests');
  invalidateDashboardCacheNow();
});

afterAll(() => {
  db.close();
  for (const ext of ['', '-wal', '-shm']) {
    try { require('fs').unlinkSync(TEST_DB_PATH + ext); } catch {}
  }
});

async function summary(): Promise<Summary> {
  const path = `/api/dashboard?from=${NOW - 3_600_000}&to=${NOW + 3_600_000}`;
  const body = await (await apiRouter(new Request(`http://x${path}`), db.instance)).json() as { data: { summary: Summary } };
  return body.data.summary;
}

function hookTool(id: string, session: string, ts: number, msg: string, out: number, cacheRead: number): void {
  createRequest(db.instance, {
    id, session_id: session, timestamp: ts, type: 'tool_call', event_type: 'tool', tool_name: 'Bash',
    api_request_id: msg, tokens_input: 1, tokens_output: out, tokens_total: 1 + out,
    cache_read_tokens: cacheRead, duration_ms: 10,
  });
}

describe('GET /api/dashboard — 요청·토큰', () => {
  it('프록시 세션은 API 호출 수와 캐시 포함 전체 토큰을 쓴다', async () => {
    hookTool('h1', 'proxied', NOW, 'msg_a', 50, 1000);
    hookTool('h2', 'proxied', NOW + 1, 'msg_a', 50, 1000);
    createProxyRequest(db.instance, {
      id: 'px1', timestamp: NOW, method: 'POST', path: '/v1/messages', status_code: 200, model: 'm',
      tokens_input: 1, tokens_output: 50, cache_creation_tokens: 9, cache_read_tokens: 1000,
      session_id: 'proxied', api_request_id: 'msg_a',
    });
    const s = await summary();
    expect(s.totalRequests).toBe(1);
    expect(s.totalTokens).toBe(1060);
    expect(s.tokensEstimated).toBe(false);
    expect(s.tokenBreakdown).toEqual({ input: 1, output: 50, cacheCreation: 9, cacheRead: 1000 });
  });

  it('프록시 없는 세션은 같은 응답의 병렬 도구 행을 한 번만 세고 추정으로 알린다', async () => {
    hookTool('h1', 'hookonly', NOW, 'msg_b', 50, 1000);
    hookTool('h2', 'hookonly', NOW + 1, 'msg_b', 50, 1000);
    const s = await summary();
    expect(s.totalRequests).toBe(1);
    expect(s.totalTokens).toBe(1051);
    expect(s.tokensEstimated).toBe(true);
    expect(s.estimatedTokens).toBe(1051);
  });
});
