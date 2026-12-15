/**
 * status-inflight.test.ts — 상태 API 진행 중 판정 공유 (5.2 성능 3a-1)
 *
 * 배경: 첫 진입 때 상단 줄·업데이트 흐름·홈이 GET /api/status 를 거의 동시에 보낸다. 10초 캐시는 판정이 끝난 뒤에만
 *   채워져, 판정(collectStatusInputs 가 await 하는 동안)에 겹쳐 들어온 요청은 저마다 settings.json·셸 프로필·DB 를
 *   다시 읽었다(운영 5.1.0 CDP: status 3건).
 *
 * 계약:
 *   - 캐시가 비었을 때 겹쳐 들어온 일반 읽기는 판정 하나를 기다려 같은 응답을 받는다.
 *   - `?fresh=1`([다시 확인])은 진행 중 판정을 기다리지 않고 새로 판정한다 — 누른 뒤의 파일 상태를 봐야 한다.
 *   - invalidateStatusCache(설정 변경 성공) 뒤의 읽기는 그 전에 시작한 판정을 쓰지 않는다.
 *
 * 격리: HOME 은 preload(scripts/test-isolate-home.ts)가 임시 폴더로 바꾼다.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';
import { invalidateStatusCache } from '../routes/status';
import * as collect from '../status/collect';

const TEST_DB_PATH = join(tmpdir(), `spyglass-status-inflight-${Date.now()}-${process.pid}.db`);
let db: SpyglassDatabase;

beforeAll(() => {
  expect(process.env.SPYGLASS_TEST_HOME).toBeTruthy();
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
});
afterAll(() => {
  db.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

let spy: ReturnType<typeof spyOn>;
beforeEach(() => {
  invalidateStatusCache();
  spy = spyOn(collect, 'collectStatusInputs');
});
afterEach(() => spy.mockRestore());

function get(path: string): Promise<Response> {
  return apiRouter(new Request(`http://127.0.0.1:45277${path}`), db.instance);
}
async function checkedAt(res: Promise<Response>): Promise<string> {
  const body = (await (await res).json()) as { success: boolean; data: { checkedAt: string } };
  expect(body.success).toBe(true);
  return body.data.checkedAt;
}

describe('상태 API 진행 중 판정 공유', () => {
  it('캐시가 빈 채로 겹쳐 들어온 일반 읽기 3건은 판정 한 번을 나눠 받는다', async () => {
    const results = await Promise.all([checkedAt(get('/api/status')), checkedAt(get('/api/status')), checkedAt(get('/api/status'))]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(new Set(results).size).toBe(1);
  });

  it('fresh=1 은 진행 중 일반 판정을 기다리지 않고 새로 판정한다', async () => {
    await Promise.all([get('/api/status'), get('/api/status?fresh=1')]);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('invalidateStatusCache 뒤의 읽기는 그 전에 시작한 판정을 쓰지 않는다', async () => {
    const before = get('/api/status');
    // 라우터 체인을 지나 판정이 실제로 시작된 뒤에 비운다.
    while (spy.mock.calls.length < 1) await Bun.sleep(0);
    invalidateStatusCache();
    const after = get('/api/status');
    await Promise.all([before, after]);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
