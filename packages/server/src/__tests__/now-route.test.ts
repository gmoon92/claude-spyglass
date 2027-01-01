/** GET /api/now, /api/now/left — 이름과 마지막 부탁을 붙이고, 마지막으로 본 때를 해석한다. 무엇을 올리는지는 storage now.test.ts·now-left.test.ts 가 본다. */
import { afterAll, beforeAll, expect, it, setSystemTime } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NowLeftResponse, NowResponse } from '@spyglass/types';
import { createEvent, createRequest, createSession, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date(2027, 0, 1, 15, 0, 0).getTime();
const dir = mkdtempSync(join(tmpdir(), 'now-route-'));
let db: SpyglassDatabase;

const call = async (query = ''): Promise<{ status: number; data: NowResponse }> => {
  const res = await apiRouter(new Request(`http://x/api/now${query}`), db.instance);
  return { status: res.status, data: ((await res.json()) as { data: NowResponse }).data };
};
const prompt = (session: string, at: number, preview: string, origin: 'human' | 'auto' = 'human'): void => {
  createRequest(db.instance, {
    id: `${session}-${at}`, session_id: session, timestamp: at, type: 'prompt', event_type: 'prompt', preview, prompt_origin: origin,
  } as Parameters<typeof createRequest>[1]);
};
const event = (session: string, type: string, at: number, payload: object = {}): void =>
  createEvent(db.instance, { event_id: `${session}-${type}-${at}`, event_type: type, session_id: session, timestamp: at, payload: JSON.stringify(payload) });

beforeAll(() => {
  setSystemTime(new Date(NOW));
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  for (const id of ['asks', 'yesterday', 'old']) createSession(db.instance, { id, project_name: 'shop', started_at: NOW - 9 * DAY });
  prompt('asks', NOW - 50 * MIN, '분기 보고서 만들기');
  prompt('asks', NOW - 10 * MIN, '표는 달마다 나눠 줘');
  prompt('asks', NOW - 9 * MIN, '<task-notification>끝남</task-notification>', 'auto');
  event('asks', 'PermissionRequest', NOW - 5 * MIN, { tool_name: 'Bash', tool_input: { command: 'ls' } });
  prompt('yesterday', NOW - 3 * DAY, '사진 정리');
  event('yesterday', 'Stop', NOW - 2 * DAY);
  prompt('old', NOW - 9 * DAY, '옛 일');
  event('old', 'Stop', NOW - 8 * DAY);
});
afterAll(() => { setSystemTime(); db.close(); rmSync(dir, { recursive: true, force: true }); });

it('이름은 처음 한 말, 부탁은 마지막으로 한 말이다', async () => {
  const { data } = await call();
  expect(data.asOf).toBe(NOW);
  expect(data.waiting).toMatchObject([{ sessionId: 'asks', name: '분기 보고서 만들기', ask: '표는 달마다 나눠 줘', text: 'ls' }]);
});

it('마지막으로 본 때가 없으면 하루, 너무 오래됐으면 이레까지만 본다', async () => {
  expect((await call()).data.finished.rows).toEqual([]);
  const { rows } = (await call('?since=0')).data.finished;
  expect(rows.map((r) => r.name)).toEqual(['사진 정리']);
});

it('마지막으로 본 때가 정수가 아니면 400', async () => {
  expect((await call('?since=어제')).status).toBe(400);
});

it('하다 만 일에도 대화 이름을 붙인다', async () => {
  createSession(db.instance, { id: 'left', project_name: 'shop', started_at: NOW - DAY });
  prompt('left', NOW - 27 * 60 * MIN, '재고 표 정리');
  event('left', 'PermissionRequest', NOW - 26 * 60 * MIN, { tool_name: 'Bash', tool_input: { command: 'ls' } });
  const res = await apiRouter(new Request('http://x/api/now/left'), db.instance);
  expect(((await res.json()) as { data: NowLeftResponse }).data).toEqual({
    asOf: NOW,
    rows: [{ key: 'question:left', kind: 'question', sessionId: 'left', name: '재고 표 정리', project: 'shop', projectAliasNo: 1, at: NOW - 26 * 60 * MIN, left: 1, total: 1, items: ['ls'], until: null }],
  });
});
