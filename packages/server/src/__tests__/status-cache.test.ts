/**
 * status-cache.test.ts — 상태 API 10초 캐시를 언제 건너뛰고 언제 비우는가 (C1)
 *
 * 배경: 설정 화면에서 [고치기]·[다시 확인] 을 눌러도 GET /api/status 가 10초 캐시를 돌려줘, 고친 직후에도
 *   고치기 전 상태가 보였다. resetStatusCache 는 테스트에서만 불렸다.
 *
 * 계약:
 *   - 그냥 읽으면 10초 동안 같은 응답(여러 화면이 자주 읽어도 파일·DB 를 매번 보지 않게).
 *   - `?fresh=1`([다시 확인])은 캐시를 건너뛰고 새로 판정한다. 새 값이 캐시가 된다.
 *   - 설정을 바꾸는 요청(훅·프록시 설치·되돌리기 등)이 성공하면 캐시를 비운다 — 다음 읽기가 새 판정.
 *
 * 격리: HOME 은 preload(scripts/test-isolate-home.ts)가 임시 폴더로 바꾼다. 쓰기 전에 settings.json 이 그 안인지 확인한다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';
import { invalidateStatusCache } from '../routes/status';
import { getSettingsPath } from '../settings/claude-hooks';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-status-cache-${SUFFIX}.db`);
let db: SpyglassDatabase;

beforeAll(() => {
  // 운영 ~/.claude/settings.json 에 닿지 않는지 — 아니면 여기서 멈춘다.
  const home = process.env.SPYGLASS_TEST_HOME;
  expect(home).toBeTruthy();
  expect(getSettingsPath()).toBe(join(home!, '.claude', 'settings.json'));
  mkdirSync(dirname(getSettingsPath()), { recursive: true });
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
});
afterAll(() => {
  db.close();
  rmSync(dirname(getSettingsPath()), { recursive: true, force: true });
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});
beforeEach(() => invalidateStatusCache());

function request(path: string, init?: RequestInit): Promise<Response> {
  return apiRouter(new Request(`http://127.0.0.1:45277${path}`, init), db.instance);
}
async function hooksReason(query = ''): Promise<string> {
  const body = (await (await request(`/api/status${query}`)).json()) as { data: { items: Array<{ id: string; reason: string }> } };
  return body.data.items.find((i) => i.id === 'hooks')!.reason;
}

describe('상태 API 캐시', () => {
  it('그냥 읽으면 10초 동안 예전 판정 — fresh=1 은 새로 판정하고 그 값이 캐시가 된다', async () => {
    writeFileSync(getSettingsPath(), '{ broken');
    expect(await hooksReason()).toBe('settings-broken');
    writeFileSync(getSettingsPath(), '{}'); // 사용자가 직접 고침
    expect(await hooksReason()).toBe('settings-broken'); // 캐시
    expect(await hooksReason('?fresh=1')).toBe('not-registered');
    expect(await hooksReason()).toBe('not-registered');
  });

  it('설정을 바꾸는 요청이 성공하면 캐시를 비운다 — [고치기] 직후 읽기가 새 판정', async () => {
    writeFileSync(getSettingsPath(), '{}');
    expect(await hooksReason()).toBe('not-registered');
    const res = await request('/api/settings/hooks/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: 'full' }),
    });
    expect(res.status).toBe(200);
    expect(await hooksReason()).not.toBe('not-registered');
  });
});
