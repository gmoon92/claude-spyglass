/** GET /api/home/summary — 홈의 두 칸이 같은 기간의 /api/dashboard summary 와 같은 값이다. */

import { afterAll, beforeAll, describe, expect, it, setSystemTime } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createProxyRequest, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';

const MIN = 60_000;
const NOW = new Date(2026, 11, 28, 15, 0, 0).getTime();
const MIDNIGHT = new Date(2026, 11, 28).getTime();
const dir = mkdtempSync(join(tmpdir(), 'home-summary-'));
let db: SpyglassDatabase;

type Json = { success: boolean; data: Record<string, Record<string, unknown>> & { summary: Record<string, unknown> } };
const call = async (path: string, method = 'GET'): Promise<{ status: number; body: Json }> => {
  const res = await apiRouter(new Request(`http://x${path}`, { method }), db.instance);
  return { status: res.status, body: await res.json() as Json };
};

beforeAll(() => {
  setSystemTime(new Date(NOW));
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  createSession(db.instance, { id: 'proxied', project_name: 'p', started_at: NOW - 10 * MIN });
  createSession(db.instance, { id: 'hook', project_name: 'p', started_at: NOW - 10 * MIN });
  const tool = (id: string, at: number, ms: number, out: number): void => {
    createRequest(db.instance, {
      id, session_id: 'hook', timestamp: at, type: 'tool_call', event_type: 'tool', tool_name: 'Bash', api_request_id: id,
      tokens_input: 1, tokens_output: out, tokens_total: 1 + out, cache_read_tokens: 7, duration_ms: ms,
    });
  };
  tool('recent-a', NOW - 5 * MIN, 100, 10);
  tool('recent-b', NOW - 29 * MIN, 900, 20);
  tool('today', NOW - 31 * MIN, 5_000, 40);
  tool('yesterday', MIDNIGHT - 1, 9_000, 80);
  createProxyRequest(db.instance, {
    id: 'px', timestamp: NOW - 2 * MIN, method: 'POST', path: '/v1/messages', session_id: 'proxied',
    tokens_input: 3, tokens_output: 4, cache_creation_tokens: 5, cache_read_tokens: 6,
  } as Parameters<typeof createProxyRequest>[1]);
});
afterAll(() => { setSystemTime(); db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('GET /api/home/summary', () => {
  it('최근 30분과 오늘의 값이 대시보드와 같다', async () => {
    const { status, body } = await call(`/api/home/summary?today=${MIDNIGHT}`);
    expect(status).toBe(200);
    expect(body.data.recent).toMatchObject({ from: NOW - 30 * MIN, to: NOW, totalRequests: 3, p95DurationMs: 900, errorRate: 0 });
    expect(body.data.today).toMatchObject({ from: MIDNIGHT, to: NOW, tokensEstimated: true });
    const pick = (o: Record<string, unknown>, keys: string[]): unknown[] => keys.map((k) => o[k]);
    for (const [part, keys] of [
      ['recent', ['totalRequests', 'p95DurationMs', 'errorRate']],
      ['today', ['totalTokens', 'tokensEstimated', 'tokenBreakdown']],
    ] as const) {
      const p = body.data[part];
      const dash = (await call(`/api/dashboard?from=${p.from}&to=${p.to}`)).body.data.summary;
      expect(pick(p, [...keys])).toEqual(pick(dash, [...keys]));
    }
  });

  it('today 를 주지 않으면 서버의 자정부터 센다. 숫자가 아니면 400, 다른 메서드는 받지 않는다', async () => {
    expect((await call('/api/home/summary')).body.data.today.from).toBe(MIDNIGHT);
    expect((await call('/api/home/summary?today=x')).status).toBe(400);
    expect((await call('/api/home/summary', 'POST')).status).not.toBe(200);
  });
});
