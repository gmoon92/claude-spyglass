/** GET /api/talks — 인자를 해석하고 이름과 마지막 부탁을 붙인다. 무엇이 드는지는 storage talks.test.ts 가 본다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TalksResponse } from '@spyglass/types';
import { backfillFindTexts, createRequest, createSession, drainRecountQueue, RECOUNT_KINDS, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const dir = mkdtempSync(join(tmpdir(), 'talks-route-'));
let db: SpyglassDatabase;
const call = async (query: string): Promise<{ status: number; data: TalksResponse }> => {
  const res = await apiRouter(new Request(`http://x/api/talks${query}`), db.instance);
  return { status: res.status, data: ((await res.json()) as { data: TalksResponse }).data };
};

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  const T = Date.now() - 600_000;
  ['one', 'two'].forEach((id, i) => {
    createSession(db.instance, { id, project_name: 'shop', started_at: T });
    const add = (n: number, p: object): void => {
      createRequest(db.instance, { id: `${id}${n}`, session_id: id, turn_id: `${id}-t${n}`, timestamp: T + i * 10 + n, type: 'prompt', prompt_origin: 'human', ...p } as Parameters<typeof createRequest>[1]);
    };
    add(0, { preview: '분기 보고서\n만들기' });
    add(1, { preview: '그래프도 넣어 줘' });
    add(2, { preview: '<task-notification>끝</task-notification>', prompt_origin: 'auto' });
    add(3, { type: 'response', prompt_origin: undefined, preview: '넣었습니다. 둘째 쪽에 있습니다.' });
  });
  drainRecountQueue(db.instance, RECOUNT_KINDS);
});
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

it('이름은 처음 한 말, 마지막 부탁은 마지막에 내가 친 말이다', async () => {
  const { data } = await call('?limit=1');
  expect(data).toMatchObject({ filling: false, rows: [{ projectAliasNo: 1, aliasNo: 2 }] });
  expect(data.rows).toMatchObject([{ sessionId: 'two', name: '분기 보고서 만들기', lastAsk: '그래프도 넣어 줘', tellingAsk: '그래프도 넣어 줘', answer: '넣었습니다.', rest: '둘째 쪽에 있습니다.', waiting: null }]);
  expect((await call(`?limit=1&before=${data.next}`)).data).toMatchObject({ rows: [{ sessionId: 'one' }], next: null });
});

it('project 로 그 프로젝트의 대화만 준다', async () => {
  expect((await call('?project=shop')).data.rows).toHaveLength(2);
  expect((await call('?project=blog')).data.rows).toEqual([]);
});

it('마지막 부탁은 맞장구여도 마지막 말이다. 이름을 가를 말만 맞장구를 건너뛴다', async () => {
  const at = Date.now() - 1000;
  createSession(db.instance, { id: 'nod', project_name: 'nod', started_at: at });
  const say = (n: number, preview: string): void => { createRequest(db.instance, { id: `nod${n}`, session_id: 'nod', turn_id: `nod-t${n}`, timestamp: at + n, type: 'prompt', prompt_origin: 'human', preview }); };
  const asks = async (): Promise<(string | null)[]> => { const r = (await call('?id=nod')).data.rows[0]!; return [r.lastAsk, r.tellingAsk]; };
  say(0, '응, 바로 해줘');
  expect(await asks()).toEqual(['응, 바로 해줘', '응, 바로 해줘']);
  say(1, '합계 칸을 더해 줘');
  say(2, '네 계속해줘');
  say(3, 'Sounds good, continue.');
  expect(await asks()).toEqual(['Sounds good, continue.', '합계 칸을 더해 줘']);
  say(4, '응 그런데 표는 빼 줘');
  expect(await asks()).toEqual(['응 그런데 표는 빼 줘', '응 그런데 표는 빼 줘']);
});

it('sort 로 차례를 고른다. 모르는 정렬은 400 이다', async () => {
  expect([(await call('?sort=full')).data.rows.length, (await call('?sort=x')).status]).toEqual([2, 400]);
});

it('group 으로 묶음 하나를, folds 로 접은 묶음의 수를 준다. 모르는 묶음은 400 이다', async () => {
  expect([(await call('?group=open')).data.rows.length, (await call('/folds')).data]).toEqual([2, { once: 0, given: 0 }] as never);
  expect((await call('?group=x')).status).toBe(400);
});

it('id 로 하나를 준다. 없는 대화는 404, 읽을 수 없는 before 는 400 이다', async () => {
  expect((await call('?id=one')).data.rows.map((r) => r.sessionId)).toEqual(['one']);
  expect((await call('?id=none')).status).toBe(404);
  expect((await call('?before=x')).status).toBe(400);
});

it('지난 기록을 담는 동안에는 다 준 것이 아니라고 알린다', async () => {
  db.instance.run("DELETE FROM metadata WHERE key = 'find_texts_covered_from'");
  expect((await call('')).data).toMatchObject({ filling: true, next: null });
  while (!backfillFindTexts(db.instance));
  expect((await call('')).data.filling).toBe(false);
});
