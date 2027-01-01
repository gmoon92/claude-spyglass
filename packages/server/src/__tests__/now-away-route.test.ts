/** POST·DELETE /api/now/away — 치우기와 되돌리기 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const dir = mkdtempSync(join(tmpdir(), 'now-away-'));
let db: SpyglassDatabase;
const call = (method: string, query = '', body?: string): Promise<Response> =>
  apiRouter(new Request(`http://x/api/now/away${query}`, { method, body }), db.instance);

beforeAll(() => { db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true }); });
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

it('치운 적이 있으면 되돌리고, 없는 것을 되돌려도 실패가 아니다', async () => {
  const at = Date.now();
  const put = await call('POST', '', JSON.stringify({ key: 'stuck:s1:Bash', kind: 'stuck', at }));
  expect(await put.json()).toEqual({ success: true, data: { at } });
  const back = async (): Promise<unknown> => (await call('DELETE', '?kind=stuck&key=stuck%3As1%3ABash')).json();
  expect(await back()).toEqual({ success: true, data: { deleted: true } });
  expect(await back()).toEqual({ success: true, data: { deleted: false } });
});

it.each([
  ['JSON 아님', '{'],
  ['null', 'null'],
  ['빈 key', JSON.stringify({ key: '', kind: 'stuck', at: 1 })],
  ['너무 긴 key', JSON.stringify({ key: 'x'.repeat(201), kind: 'stuck', at: 1 })],
  ['모르는 kind', JSON.stringify({ key: 'a', kind: 'other', at: 1 })],
  ['at 이 없음', JSON.stringify({ key: 'a', kind: 'stuck' })],
  ['지금보다 뒤의 at', JSON.stringify({ key: 'a', kind: 'stuck', at: Date.now() + 3_600_000 })],
])('%s 이면 400', async (_name, body) => {
  expect((await call('POST', '', body)).status).toBe(400);
});
