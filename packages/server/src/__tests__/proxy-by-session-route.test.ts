/**
 * GET /api/proxy-requests?session_id= — 상한을 넘는 세션의 계약 (버그 H1).
 *
 * 세션 상세 [대화] 탭이 limit=500 으로 받는다. 상한을 넘으면 가장 최근 limit 건을 오름차순으로 주고,
 * meta.session_total 에 세션 전체 건수를 실어 화면이 "N번째 요청" 번호를 세션 기준으로 맞추게 한다.
 * 자르는 규칙 자체는 storage proxy-by-session-latest.test.ts 가 고정한다. 여기서는 HTTP 경계만 본다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-proxy-by-session-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');
let db: SpyglassDatabase;
const BASE = 1_700_000_000_000;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  const ins = db.instance.query(
    'INSERT INTO proxy_requests (id, timestamp, method, path, session_id) VALUES (?, ?, ?, ?, ?)',
  );
  for (let i = 1; i <= 12; i += 1) ins.run(`p${i}`, BASE + i * 1000, 'POST', '/v1/messages', 's1');
});
afterAll(() => {
  db.close();
  rmSync(TEST_DIR, { recursive: true, force: true });
});

async function list(query: string): Promise<{ data: { id: string }[]; meta: Record<string, number> }> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45277/api/proxy-requests?${query}`), db.instance);
  expect(res.status).toBe(200);
  return res.json();
}

describe('GET /api/proxy-requests?session_id=', () => {
  it('상한을 넘으면 가장 최근 건을 오름차순으로 주고 세션 전체 건수를 함께 준다', async () => {
    const body = await list('session_id=s1&limit=5');
    expect(body.data.map((r) => r.id)).toEqual(['p8', 'p9', 'p10', 'p11', 'p12']);
    expect(body.meta.session_total).toBe(12);
    expect(body.meta.limit).toBe(5);
  });

  it('세션 지정이 없으면 session_total 을 싣지 않는다', async () => {
    const body = await list('limit=5');
    expect(body.meta.session_total).toBeUndefined();
  });
});
