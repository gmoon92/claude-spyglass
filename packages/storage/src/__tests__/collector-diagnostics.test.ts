/**
 * getCollectorDiagnosticCounts — 수집기 자기 진단(4.17 F11)의 원천 수.
 *
 * 고정하는 것:
 *  - API 응답: 최근 1시간 프록시 요청 수 · 429 수 · 5xx(500~599, 529 과부하 포함) 수. 1시간 밖·count_tokens 는 세지 않는다.
 *  - 한도 헤더: 최근 6시간 판정 가능한 응답(rate_limit_json 이 있는 행) 수 · 그중 헤더가 있는 수,
 *    그리고 보관 기간 안에 구독 헤더(representative-claim)를 받은 적이 있는지.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getCollectorDiagnosticCounts, API_WINDOW_MS, LIMIT_HEADER_WINDOW_MS } from '../queries/collector-diagnostics';

const NOW = 10_000_000_000;
let db: Database;
let seq = 0;
beforeEach(() => { db = new Database(':memory:'); runMigrations(db); seq = 0; });
afterEach(() => db.close());

function proxy(ago: number, status: number, o: { path?: string; rl?: string | null } = {}) {
  seq += 1;
  db.run(
    `INSERT INTO proxy_requests (id, timestamp, method, path, status_code, rate_limit_json) VALUES (?, ?, 'POST', ?, ?, ?)`,
    [`p${seq}`, NOW - ago, o.path ?? '/v1/messages', status, o.rl ?? null],
  );
}
const SUB = JSON.stringify({ '5h-utilization': '0.4', 'representative-claim': 'five_hour' });

describe('getCollectorDiagnosticCounts', () => {
  test('API 응답 — 최근 1시간 요청·429·5xx 만 센다', () => {
    proxy(1_000, 200);
    proxy(2_000, 429);
    proxy(3_000, 529);
    proxy(4_000, 500);
    proxy(5_000, 404);
    proxy(6_000, 429, { path: '/v1/messages/count_tokens' });
    proxy(API_WINDOW_MS + 1, 429);

    // lastRateLimitedAt(F04 limits 의 last_429_at): 창 안 /v1/messages 429 중 마지막 — count_tokens·창 밖은 빠진다.
    expect(getCollectorDiagnosticCounts(db, NOW).api).toEqual({
      windowMs: API_WINDOW_MS, total: 5, rateLimited: 1, serverErrors: 2, lastRateLimitedAt: NOW - 2_000,
    });
  });

  test('한도 헤더 — 최근 6시간 판정 가능한 응답과 헤더 있는 응답, 구독 헤더를 받은 적', () => {
    proxy(LIMIT_HEADER_WINDOW_MS + 10_000, 200, { rl: SUB });
    proxy(1_000, 200, { rl: '{}' });
    proxy(2_000, 200, { rl: '{}' });
    proxy(3_000, 500, { rl: null });

    expect(getCollectorDiagnosticCounts(db, NOW).limitHeaders).toEqual({
      windowMs: LIMIT_HEADER_WINDOW_MS, responses: 2, withHeaders: 0, subscriberSeen: true,
    });
  });

  test('기준 시각보다 뒤의 기록은 세지 않는다(창은 [now - 창, now])', () => {
    proxy(-1_000, 429);
    proxy(-2_000, 200, { rl: '{}' });
    const c = getCollectorDiagnosticCounts(db, NOW);
    expect(c.api.total).toBe(0);
    expect(c.limitHeaders.responses).toBe(0);
  });

  test('아무 기록도 없으면 모두 0, 구독 헤더를 받은 적 없음', () => {
    expect(getCollectorDiagnosticCounts(db, NOW)).toEqual({
      api: { windowMs: API_WINDOW_MS, total: 0, rateLimited: 0, serverErrors: 0, lastRateLimitedAt: null },
      limitHeaders: { windowMs: LIMIT_HEADER_WINDOW_MS, responses: 0, withHeaders: 0, subscriberSeen: false },
    });
  });
});
