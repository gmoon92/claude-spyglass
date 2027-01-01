/** GET /api/repeats — 묶은 때와 묶음을 주고, 지난 기록을 채우는 동안은 그렇다고 알리고, 「이건 아님」으로 빼고 되돌릴 수 있다. 무엇을 묶는지는 storage repeats.test.ts 가 본다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RepeatsResponse } from '@spyglass/types';
import { backfillFindTexts, createRequest, createSession, drainRecountQueue, RECOUNT_KINDS, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const DAY = 86_400_000;
const dir = mkdtempSync(join(tmpdir(), 'repeats-route-'));
let db: SpyglassDatabase;

const call = async (path: string, init?: RequestInit) => {
  const res = await apiRouter(new Request(`http://x${path}`, init), db.instance);
  return { status: res.status, data: ((await res.json()) as { data: RepeatsResponse }).data };
};

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  const first = Date.now() - 5 * DAY;
  createSession(db.instance, { id: 'talk', project_name: 'shop', started_at: first });
  for (let i = 0; i < 3; i++) {
    createRequest(db.instance, { id: `p${i}`, session_id: 'talk', turn_id: `t${i}`, timestamp: first + i * DAY, type: 'prompt', prompt_origin: 'human', preview: '회의록 세 줄로 줄여 줘' });
  }
  drainRecountQueue(db.instance, RECOUNT_KINDS);
});
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

it('이건 아님으로 빼고 되돌린다', async () => {
  const before = Date.now();
  const { status, data } = await call('/api/repeats');
  expect(status).toBe(200);
  expect(data.asOf).toBeGreaterThanOrEqual(before);
  expect(data).toMatchObject({ filling: false, rows: [{ count: 3, days: 3 }] });
  const key = data.rows[0]!.key;
  await call('/api/now/away', { method: 'POST', body: JSON.stringify({ kind: 'repeat', key, at: data.rows[0]!.asks[0]!.at }) });
  expect((await call('/api/repeats')).data.rows).toEqual([]);
  await call(`/api/now/away?kind=repeat&key=${key}`, { method: 'DELETE' });
  expect((await call('/api/repeats')).data.rows).toHaveLength(1);
});

it('지난 기록을 다 담기 전에는 모자란 수를 주지 않는다', async () => {
  db.instance.run("DELETE FROM metadata WHERE key = 'find_texts_covered_from'");
  expect((await call('/api/repeats')).data).toMatchObject({ filling: true, rows: [] });
  while (!backfillFindTexts(db.instance));
  expect((await call('/api/repeats')).data).toMatchObject({ filling: false, rows: [{ count: 3 }] });
});
