/**
 * GET /api/usage/limits — 라우트 계약 테스트.
 *
 * 쓰임: 메뉴 막대·한도 게이지가 "5시간 창 n% / 주간 n%" 와 리셋 시각을 그린다.
 * 응답 모양: { success, data: { state, observed_at, stale, status, representative_claim, five_hour, seven_day, window_state, refilled_at, source, sources } }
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
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { SpyglassDatabase, createProxyRequest } from '@spyglass/storage';
import { apiRouter } from '../api';
import { startUsageSnapshot, stopUsageSnapshot } from '../runtime/usage-snapshot';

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
      data: { state: 'unknown', observed_at: null, stale: false, status: null, representative_claim: null, five_hour: null, seven_day: null, window_state: null, refilled_at: null, five_hour_full_at: null, source: null, sources: { statusline: null, proxy: null } },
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

  it('상태 줄 파일의 값이 더 크면 그 값을 준다 — 상태 화면(/api/status)도 같은 값', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spyglass-usage-home-'));
    try {
      const now = Date.now();
      const resets = Math.floor(now / 1000) * 1000 + 3600_000;
      createProxyRequest(db.instance, {
        id: 'p2', timestamp: now - 500, method: 'POST', path: '/v1/messages', status_code: 200,
        rate_limit_json: JSON.stringify({ '7d-utilization': '0.38', '7d-reset': String(resets / 1000), '7d-status': 'allowed' }),
      });
      writeFileSync(join(home, 'usage-snapshot.json'), JSON.stringify({
        updated_at: new Date(now - 100).toISOString(),
        five_hour: { used_percentage: null, resets_at: null },
        seven_day: { used_percentage: 80, resets_at: new Date(resets).toISOString() },
      }));
      startUsageSnapshot(join(home, 'usage-snapshot.json'));
      const { data } = await (await call()).json();
      expect(data.seven_day).toEqual({ used_percentage: 80, resets_at: resets, status: null });
      expect(data).toMatchObject({ state: 'ok', source: 'statusline', observed_at: now - 100, stale: false });
      expect(data.sources.proxy.seven_day.used_percentage).toBe(38);
      const status = await (await apiRouter(new Request('http://127.0.0.1:45277/api/status?fresh=1'), db.instance)).json();
      const item = status.data.items.find((i: { id: string }) => i.id === 'limits');
      expect(item.detail).toMatchObject({ seven_day: data.seven_day, source: 'statusline', observed_at: now - 100 });
    } finally {
      stopUsageSnapshot();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('GET 이외 메서드는 처리하지 않는다(404)', async () => {
    expect((await call('POST')).status).toBe(404);
  });
});

it('GET /api/usage/limits/week 는 차 온 길을 주고 조직 ID 를 내지 않는다', async () => {
  const res = await apiRouter(new Request('http://127.0.0.1:45277/api/usage/limits/week'), db.instance);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { success: boolean; data: object };
  expect(body.success).toBe(true);
  expect(Object.keys(body.data).sort()).toEqual(['last', 'points', 'resets_at', 'since']);
});
