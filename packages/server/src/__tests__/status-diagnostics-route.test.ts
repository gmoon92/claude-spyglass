/**
 * GET /api/status — data.diagnostics (4.17 F11 수집기 자기 진단). 판정 규칙은 status/__tests__/diagnostics.test.ts.
 *
 * 단정:
 *  - diagnostics 는 [api-errors, limit-headers] 두 항목, 각 항목에 level·reason·fix·detail.
 *  - 최근 1시간 429 가 실제 DB 에서 세어져 api-errors 가 warn 이 된다.
 *  - 진단은 상태 항목(items)에 섞이지 않고 overall 에 영향을 주지 않는다(설정 진단에만 보임, ADR-003 결정 4).
 *
 * HOME 은 preload(scripts/test-isolate-home.ts)가 임시 폴더로 바꿔, 운영 ~/.claude·~/.spyglass 를 읽지 않는다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';
import { invalidateStatusCache } from '../routes/status';

const TEST_DB_PATH = join(tmpdir(), `spyglass-status-diag-${Date.now()}-${process.pid}.db`);
let db: SpyglassDatabase;
const NOW = Date.now();

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  const insert = db.instance.query(
    "INSERT INTO proxy_requests (id, timestamp, method, path, status_code, rate_limit_json) VALUES (?, ?, 'POST', '/v1/messages', ?, ?)",
  );
  insert.run('p1', NOW - 60_000, 200, '{}');
  insert.run('p2', NOW - 120_000, 429, null);
  insert.run('p3', NOW - 180_000, 200, '{}');
  invalidateStatusCache();
});
afterAll(() => {
  db.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

interface Item { id: string; level: 'ok' | 'warn' | 'error'; reason: string; fix: unknown; detail: Record<string, unknown> }
interface Data { overall: 'ok' | 'warn' | 'error'; items: Item[]; diagnostics: Item[] }

describe('GET /api/status — diagnostics', () => {
  it('두 진단 항목을 내고, 최근 1시간 429 를 세어 api-errors 가 warn 이다', async () => {
    const res = await apiRouter(new Request('http://x/api/status?fresh=1'), db.instance);
    const { data } = await res!.json() as { data: Data };
    expect(data.diagnostics.map((d) => d.id)).toEqual(['api-errors', 'limit-headers']);
    for (const d of data.diagnostics) expect(Object.keys(d).sort()).toEqual(['detail', 'fix', 'id', 'level', 'reason']);
    expect(data.diagnostics[0]).toMatchObject({ level: 'warn', reason: 'errors', detail: { total: 3, rateLimited: 1, serverErrors: 0 } });
    expect(data.diagnostics[1]).toMatchObject({ level: 'ok', reason: 'no-subscription' });
  });

  it('진단은 items 에 섞이지 않고 overall 은 items 만으로 정해진다', async () => {
    const res = await apiRouter(new Request('http://x/api/status?fresh=1'), db.instance);
    const { data } = await res!.json() as { data: Data };
    expect(data.items.some((i) => i.id === 'api-errors' || i.id === 'limit-headers')).toBe(false);
    const rank = { ok: 0, warn: 1, error: 2 } as const;
    const worst = data.items.reduce<'ok' | 'warn' | 'error'>((w, i) => (rank[i.level] > rank[w] ? i.level : w), 'ok');
    expect(data.overall).toBe(worst);
  });
});
