/** GET /api/talks/savings — 기록은 지어냈다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '@spyglass/storage';
import { runReadRoute } from '../routes/read-routes';

let db: Database;
beforeAll(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('a', 'p', 1)");
});
afterAll(() => db.close());
const get = async (query: string) => {
  const res = await runReadRoute(new Request(`http://localhost/api/talks/savings${query}`), db);
  return [res.status, await res.json()] as const;
};

it('대화의 답을 주고, 모르는 대화는 404, id 가 없으면 400', async () => {
  expect(await get('?id=a')).toEqual([200, { success: true, data: { talkId: 'a', total: 0, weight: 0, parts: [], cells: [], top: 0, unread: 0 } }]);
  expect((await get('?id=none'))[0]).toBe(404);
  expect((await get(''))[0]).toBe(400);
});
