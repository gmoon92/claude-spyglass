/**
 * GET /api/status — 마지막 훅 수신 시각은 claude_events 와 requests 중 늦은 쪽(F07, 개발 대장 msg_48652d334589).
 *
 * 재현: Claude 세션이 이미 열린 채로 spyglass 를 켜면 첫 기록이 /collect(requests)로만 와 claude_events 가 비어 있다.
 *   claude_events 만 보면 첫 Stop 전까지 hooks 항목의 lastEventAt 이 null 이라 상단 줄이 '첫 기록 대기' 로 남았다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';
import { invalidateStatusCache } from '../routes/status';

const TEST_DB_PATH = join(tmpdir(), `spyglass-status-last-event-${Date.now()}-${process.pid}.db`);
const NOW = Date.now();
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  db.instance.query('INSERT INTO sessions (id, project_name, started_at) VALUES (?, ?, ?)').run('s1', 'hub', NOW - 600_000);
  db.instance.query('INSERT INTO requests (id, session_id, timestamp, type) VALUES (?, ?, ?, ?)').run('r1', 's1', NOW - 5_000, 'tool_call');
  invalidateStatusCache();
});
afterAll(() => {
  db.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

describe('GET /api/status — requests 만 있을 때', () => {
  it('hooks 항목 lastEventAt 이 null 이 아니라 requests 의 마지막 시각', async () => {
    const res = await apiRouter(new Request('http://127.0.0.1:45277/api/status'), db.instance);
    const body = await res!.json() as any;
    const hooks = body.data.items.find((i: { id: string }) => i.id === 'hooks');
    expect(hooks.detail.lastEventAt).toBe(NOW - 5_000);
  });
});
