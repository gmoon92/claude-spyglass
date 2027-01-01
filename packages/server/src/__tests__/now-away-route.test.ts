/** POST·DELETE /api/now/away — 치우기와 되돌리기 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPutAway, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const dir = mkdtempSync(join(tmpdir(), 'now-away-'));
let db: SpyglassDatabase;
const call = (method: string, query = '', body?: string): Promise<Response> =>
  apiRouter(new Request(`http://x/api/now/away${query}`, { method, body }), db.instance);

beforeAll(() => { db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true }); });
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

it('치우고 되돌린다. 없는 것을 되돌려도 실패가 아니다', async () => {
  const row = { key: 'stuck:s1:Bash', at: Date.now() };
  expect((await call('POST', '', JSON.stringify({ key: row.key, kind: 'stuck' }))).status).toBe(200);
  expect(isPutAway(db.instance, 'stuck', row)).toBe(true);
  const back = async (): Promise<unknown> => (await call('DELETE', `?kind=stuck&key=${encodeURIComponent(row.key)}`)).json();
  expect(await back()).toEqual({ success: true, data: { deleted: true } });
  expect(await back()).toEqual({ success: true, data: { deleted: false } });
  expect(isPutAway(db.instance, 'stuck', row)).toBe(false);
});

it.each([
  ['JSON 아님', '{'],
  ['null', 'null'],
  ['빈 key', JSON.stringify({ key: '', kind: 'stuck' })],
  ['너무 긴 key', JSON.stringify({ key: 'x'.repeat(201), kind: 'stuck' })],
  ['모르는 kind', JSON.stringify({ key: 'a', kind: 'other' })],
])('%s 이면 400', async (_name, body) => {
  expect((await call('POST', '', body)).status).toBe(400);
});
