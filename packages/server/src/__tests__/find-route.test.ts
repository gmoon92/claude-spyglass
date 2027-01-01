/** GET /api/find — 인자를 해석하고 대화 이름을 붙인다. 무엇을 찾는지는 storage find.test.ts 가 본다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FileHistoryResponse, FindResponse } from '@spyglass/types';
import { createRequest, createSession, drainRecountQueue, RECOUNT_KINDS, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const T = new Date(2026, 11, 20, 12).getTime();
const dir = mkdtempSync(join(tmpdir(), 'find-route-'));
let db: SpyglassDatabase;

const call = async (query: string): Promise<{ status: number; data: FindResponse }> => {
  const res = await apiRouter(new Request(`http://x/api/find${query}`), db.instance);
  return { status: res.status, data: ((await res.json()) as { data: FindResponse }).data };
};
const ids = async (query: string): Promise<string[]> => (await call(query)).data.rows.map((r) => r.id);

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  for (const id of ['talk', 'auto']) createSession(db.instance, { id, project_name: 'shop', started_at: T });
  const add = (id: string, p: object): void => {
    createRequest(db.instance, { id, session_id: 'talk', timestamp: T, type: 'response', turn_id: 't1', ...p } as Parameters<typeof createRequest>[1]);
  };
  add('first', { type: 'prompt', prompt_origin: 'human', preview: '분기 보고서 만들기' });
  add('middle', { preview: '표 100% 중', timestamp: T + 1 });
  add('last', { preview: '표 100% 끝', timestamp: T + 2 });
  add('no-name', { preview: '표 1000개', timestamp: T + 3, session_id: 'auto' });
  drainRecountQueue(db.instance, RECOUNT_KINDS);
});
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

it('이름은 그 대화에서 처음 한 말이고, 없으면 null 이다', async () => {
  const { status, data } = await call(`?q=${encodeURIComponent('표')}`);
  expect(status).toBe(200);
  expect(data.rows.map((r) => [r.id, r.name, r.project, r.projectAliasNo])).toEqual([['no-name', null, 'shop', 1], ['last', '분기 보고서 만들기', 'shop', 1]]);
  expect(data).toMatchObject({ from: T, filling: false, next: null, days: [{ day: '2026-12-20', n: 2 }] });
});

it('주소의 100%25 는 글자 100% 다. scope=all 이면 중간의 답도 준다', async () => {
  expect(await ids('?q=100%25')).toEqual(['last']);
  expect(await ids('?q=100%25&scope=all')).toEqual(['last', 'middle']);
});

it('next 를 before 로 주면 이어진다', async () => {
  const q = `?q=${encodeURIComponent('표')}&limit=1`;
  const { data } = await call(q);
  expect(data.rows.map((r) => r.id)).toEqual(['no-name']);
  expect(await ids(`${q}&before=${encodeURIComponent(data.next!)}`)).toEqual(['last']);
});

it('이름이 맞는 프로젝트를 첫 쪽에 함께 준다. 그 안에서 찾는 중이면 주지 않는다', async () => {
  const projectOf = async (query: string): Promise<string | null> => (await call(query)).data.project;
  expect([await projectOf('?q=sho'), await projectOf(`?q=${encodeURIComponent('표')}`), await projectOf('?q=sho&before=1')]).toEqual(['shop', null, null]);
  const { data } = await call(`?q=${encodeURIComponent('표')}&project=shop`);
  expect([data.project, data.rows.length]).toEqual([null, 2]);
  expect(await ids(`?q=${encodeURIComponent('표')}&project=blog`)).toEqual([]);
});

it('낱말이 없으면 빈 목록, 모르는 인자 값은 400 이다', async () => {
  expect((await call('?q=')).data.rows).toEqual([]);
  for (const bad of ['kind=x', 'scope=mine', 'before=x', 'limit=0']) expect((await call(`?q=a&${bad}`)).status).toBe(400);
});

it('찾은 줄 하나의 앞뒤를 한 줄로 다듬어 준다. id 가 없으면 400, 모르는 줄은 404 다', async () => {
  expect((await call('/one?id=first')).data as unknown).toMatchObject({ ask: '분기 보고서 만들기', answer: { text: '표 100% 끝', cut: false }, nextAsk: null, decision: null });
  expect([(await call('/one')).status, (await call('/one?id=none')).status]).toEqual([400, 404]);
});

it('파일의 내력은 부탁을 한 줄로 다듬고 대화 이름을 붙인다. 경로가 없으면 400 이다', async () => {
  const add = (id: string, p: object): void => {
    createRequest(db.instance, { id, session_id: 'talk', timestamp: T + 1, type: 'prompt', ...p } as Parameters<typeof createRequest>[1]);
  };
  add('ask', { turn_id: 't2', prompt_origin: 'human', preview: '시간 초과를\n  30초로' });
  add('image', { turn_id: 't3', prompt_origin: 'human', preview: '<image>' });
  for (const turn_id of ['t2', 't3']) add(`edit-${turn_id}`, { turn_id, type: 'tool_call', event_type: 'tool', tool_name: 'Edit', tool_detail: '/repo/로그인 창.ts', timestamp: T + Number(turn_id[1]) });
  drainRecountQueue(db.instance, RECOUNT_KINDS);

  const get = (query: string): Promise<Response> => apiRouter(new Request(`http://x/api/files/history${query}`), db.instance);
  const { data } = (await (await get(`?path=${encodeURIComponent('/repo/로그인 창.ts')}`)).json()) as { data: FileHistoryResponse };
  expect(data.rows.map((r) => [r.turnId, r.ask, r.askBy, r.name])).toEqual([['t3', null, 'me', '분기 보고서 만들기'], ['t2', '시간 초과를 30초로', 'me', '분기 보고서 만들기']]);
  expect((await get('')).status).toBe(400);
});
