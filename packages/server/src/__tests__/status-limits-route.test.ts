/**
 * GET /api/status — limits 항목(F04, ADR-003 결정 1). 실제 DB(proxy_requests)에서 판정까지 — 판정 규칙은 evaluate.test.ts.
 *
 * 재현: 429 만 있음 → throttled, 헤더 rejected → rejected, 리셋이 지난 창 → null(그리고 rejected 로 남지 않음), 구독 아님 → no-data.
 * 창 값이 null 인 이유는 detail.window_state(reset·absent — storage getUsageLimits 와 같은 값).
 * 429 수는 F11 수집기 진단과 같은 쿼리(storage getCollectorDiagnosticCounts)를 쓴다.
 * 새 항목은 맨 뒤(7번째) — 순서 계약은 evaluate.test.ts 한 곳.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';
import { invalidateStatusCache } from '../routes/status';

let db: SpyglassDatabase;
let path = '';
const NOW = Date.now();
const sec = (ms: number) => String(Math.floor(ms / 1000));
let n = 0;

function row(ts: number, status: number, rateLimit: Record<string, string> | null): void {
  db.instance
    .query("INSERT INTO proxy_requests (id, timestamp, method, path, status_code, rate_limit_json) VALUES (?, ?, 'POST', '/v1/messages', ?, ?)")
    .run(`p${n++}`, ts, status, rateLimit === null ? null : JSON.stringify(rateLimit));
}
const headers = (status: string, resetMs: number) => ({
  '5h-utilization': '0.4', '5h-reset': sec(resetMs), '5h-status': 'allowed',
  '7d-utilization': '0.99', '7d-reset': sec(resetMs), '7d-status': status,
  'representative-claim': 'seven_day', status, reset: sec(resetMs),
});

beforeEach(() => {
  path = join(tmpdir(), `spyglass-status-limits-${Date.now()}-${process.pid}-${n}.db`);
  db = new SpyglassDatabase({ dbPath: path, autoInit: true });
  invalidateStatusCache();
});
afterEach(() => {
  db.close();
  for (const f of [path, `${path}-wal`, `${path}-shm`]) { try { unlinkSync(f); } catch { /* 없음 */ } }
});

async function limits(): Promise<{ level: string; reason: string; detail: Record<string, unknown> }> {
  const res = await apiRouter(new Request('http://127.0.0.1:45277/api/status?fresh=1'), db.instance);
  const body = (await res.json()) as { data: { items: Array<{ id: string; level: string; reason: string; detail: Record<string, unknown> }> } };
  const ids = body.data.items.map((i) => i.id);
  expect(ids[ids.length - 1]).toBe('limits');
  return body.data.items.find((i) => i.id === 'limits')!;
}

describe('GET /api/status — limits', () => {
  it('429 만 있음 → throttled + count_429_1h·last_429_at', async () => {
    row(NOW - 10 * 60_000, 429, null);
    row(NOW - 5 * 60_000, 429, null);
    row(NOW - 2 * 3_600_000, 429, null); // 1시간 밖
    const it = await limits();
    expect(it).toMatchObject({ level: 'warn', reason: 'throttled' });
    expect(it.detail).toMatchObject({ count_429_1h: 2, last_429_at: NOW - 5 * 60_000 });
  });

  it('헤더 rejected → rejected(error), 창 값·관측 시각', async () => {
    row(NOW - 60_000, 200, headers('rejected', NOW + 3_600_000));
    const it = await limits();
    expect(it).toMatchObject({ level: 'error', reason: 'rejected' });
    expect((it.detail.seven_day as { used_percentage: number }).used_percentage).toBe(99);
    expect(it.detail.observed_at).toBe(NOW - 60_000);
  });

  it('리셋이 지난 창은 null 이고 rejected 로 남지 않는다(CON-010)', async () => {
    row(NOW - 2 * 3_600_000, 200, headers('rejected', NOW - 3_600_000));
    const it = await limits();
    expect(it.detail).toMatchObject({ five_hour: null, seven_day: null });
    expect(it.detail.window_state).toEqual({ five_hour: 'reset', seven_day: 'reset' });
    expect(it.detail.refilled_at).toEqual({ five_hour: Number(sec(NOW - 3_600_000)) * 1000, seven_day: Number(sec(NOW - 3_600_000)) * 1000 });
    expect(it.reason).not.toBe('rejected');
  });

  it('헤더에 없는 창은 window_state absent — 화면이 줄을 뺀다(5.0.0 검증 #7)', async () => {
    const { '5h-utilization': _u, '5h-reset': _r, '5h-status': _s, ...onlyWeek } = headers('allowed', NOW + 3_600_000);
    row(NOW - 60_000, 200, onlyWeek);
    const it = await limits();
    expect(it.detail.five_hour).toBeNull();
    expect(it.detail.window_state).toEqual({ five_hour: 'absent', seven_day: 'ok' });
  });

  it('구독 아님(헤더 없는 2xx \'{}\') → no-data', async () => {
    row(NOW - 60_000, 200, {});
    const it = await limits();
    expect(it).toMatchObject({ level: 'ok', reason: 'no-data' });
    expect(it.detail.window_state).toBeNull();
  });
});
