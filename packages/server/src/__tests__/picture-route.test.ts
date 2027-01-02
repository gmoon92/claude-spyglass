/** GET /api/picture/day — 기간마다 모양이 맞고, 모르는 기간은 400 이며, 대화 이름은 사람이 처음 한 말이다. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createRequest, createSession, runMigrations } from '@spyglass/storage';
import type { DayPicture } from '@spyglass/types';
import { apiRouter } from '../api';

let db: Database;

const call = (session: string, prompt: string | null) => {
  const now = Date.now();
  createSession(db, { id: session, project_name: '가나', started_at: now - 2000 });
  if (prompt) createRequest(db, { id: `${session}-p`, session_id: session, timestamp: now - 2000, type: 'prompt', turn_id: `${session}-T1`, preview: prompt, payload: JSON.stringify({ prompt }) });
  createRequest(db, { id: `${session}-c`, session_id: session, timestamp: now - 1000, type: 'tool_call', event_type: 'tool', api_request_id: `msg-${session}`, tokens_input: 100, tokens_output: 0, tokens_total: 100 });
};
const get = async (query: string) => {
  const res = (await apiRouter(new Request(`http://x/api/picture/day${query}`), db))!;
  return { status: res.status, body: await res.json() as { success: boolean; data: DayPicture } };
};

beforeAll(() => {
  db = new Database(':memory:');
  runMigrations(db);
  call('a', '가짜 부탁입니다');
  call('b', null);
});
afterAll(() => db.close());

describe('GET /api/picture/day', () => {
  it.each(['day', 'week', 'month'] as const)('%s 는 많이 쓴 대화와 그 이름, 프로젝트, 가렸을 때의 번호를 준다', async (range) => {
    const { status, body } = await get(`?range=${range}`);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ range, talks: ['a', 'b'], names: { a: '가짜 부탁입니다', b: null }, projects: { a: '가나', b: '가나' }, alias_no: { a: 1, b: 2 }, project_alias_no: { a: 1, b: 1 } });
  });

  it.each(['day', 'week', 'month'] as const)('%s 는 대화가 시작한 때를 이름과 함께 준다', async (range) => {
    const { body } = await get(`?range=${range}`);
    const begun = Object.fromEntries(['a', 'b'].map((id) => [id, (db.query('SELECT started_at FROM sessions WHERE id = ?').get(id) as { started_at: number }).started_at]));
    expect(body.data.started).toEqual(begun);
  });

  it('기간을 빼면 지난 24시간이고, 모르는 기간은 400 이다', async () => {
    expect((await get('')).body.data.range).toBe('day');
    expect((await get('?range=year')).status).toBe(400);
  });
});
