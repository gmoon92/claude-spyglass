/**
 * GET /api/usage/limits — 라우트 계약 테스트.
 *
 * 쓰임: 메뉴 막대·한도 게이지가 "5시간 창 n% / 주간 n%" 와 리셋 시각을 그린다.
 * 응답 모양: { success, data: { state, observed_at, stale, status, representative_claim, five_hour, seven_day, window_state, refilled_at } }
 *   - state: 'ok'(한도 관측 있음) | 'none'(응답은 왔는데 한도 정보 없음 — 구독 아님) | 'unknown'(관측 없음)
 *   - five_hour·seven_day: { used_percentage(0~100), resets_at(ms), status } | null(없음·리셋 지남)
 *   - window_state: { five_hour, seven_day } 'ok' | 'reset' | 'absent' — state 가 ok 가 아니면 null
 *   - refilled_at: { five_hour, seven_day } 리셋이 지난 창의 그 리셋 시각(ms), 아니면 null
 *
 * 해석 규칙 자체는 storage usage-limits.test.ts 가 고정한다. 여기서는 HTTP 경계와 조직 ID 비노출만 본다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createProxyRequest } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-usage-limits-${SUFFIX}.db`);
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
});
afterAll(() => {
  db.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

function call(method = 'GET'): Promise<Response> {
  return apiRouter(new Request('http://127.0.0.1:45277/api/usage/limits', { method }), db.instance);
}

describe('GET /api/usage/limits', () => {
  it('관측이 없으면 state unknown 과 빈 값', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      data: { state: 'unknown', observed_at: null, stale: false, status: null, representative_claim: null, five_hour: null, seven_day: null, window_state: null, refilled_at: null },
    });
  });

  it('마지막 관측을 퍼센트로 주고 조직 ID 는 넣지 않는다', async () => {
    const now = Date.now();
    const reset = String(Math.floor(now / 1000) + 3600);
    createProxyRequest(db.instance, {
      id: 'p1', timestamp: now - 1000, method: 'POST', path: '/v1/messages', status_code: 200,
      anthropic_org_id: 'org-secret-1234',
      rate_limit_json: JSON.stringify({
        '5h-utilization': '0.45', '5h-reset': reset, '5h-status': 'allowed',
        '7d-utilization': '0.99', '7d-reset': reset, '7d-status': 'allowed_warning',
        'representative-claim': 'seven_day', status: 'allowed_warning', reset,
      }),
    });
    const res = await call();
    const text = await res.text();
    expect(text).not.toContain('org-secret');
    const { data } = JSON.parse(text);
    expect(data.state).toBe('ok');
    expect(data.observed_at).toBe(now - 1000);
    expect(data.stale).toBe(false);
    expect(data.five_hour).toEqual({ used_percentage: 45, resets_at: Number(reset) * 1000, status: 'allowed' });
    expect(data.seven_day.used_percentage).toBe(99);
    expect(data.representative_claim).toBe('seven_day');
  });

  it('GET 이외 메서드는 처리하지 않는다(404)', async () => {
    expect((await call('POST')).status).toBe(404);
  });
});
