/** 평소 대화의 쓴 양 — 내 부탁이 둘부터인 대화의 가운뎃값이고, 오늘 쓴 것은 들지 않는다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createRequest, createSession, getUsualTalkWeight, runMigrations } from '../index';
import { FIND_RECOUNT } from '../queries/find-texts';
import { drainRecountQueue } from '../queries/usage/recount-queue';

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 20, 15).getTime();
let db: Database;
let n = 0;

function talk(id: string, at: number, input: number, { origin = 'human', worker = false, asks = 2 } = {}): void {
  createSession(db, { id, project_name: '가나', started_at: at });
  if (worker) db.run("UPDATE sessions SET hub_role = 'worker' WHERE id = ?", [id]);
  for (let k = 0; k < asks; k++) createRequest(db, {
    id: `p${n++}`, session_id: id, timestamp: at + k, type: 'prompt', event_type: 'prompt', turn_id: `${id}-t${k}`, preview: '가짜 부탁', prompt_origin: origin,
  } as Parameters<typeof createRequest>[1]);
  use(id, at + asks, input);
}
function use(id: string, at: number, input: number): void {
  createRequest(db, {
    id: `c${n}`, session_id: id, timestamp: at, type: 'tool_call', event_type: 'tool', tool_name: 'Bash', api_request_id: `msg-${n++}`, model: 'fake-model',
    tokens_input: input, tokens_output: 0, tokens_total: input,
  });
}
const usual = (id = 't1'): number | null => {
  while (drainRecountQueue(db, [FIND_RECOUNT]) > 0);
  return getUsualTalkWeight(db, id, NOW);
};

beforeAll(() => {
  db = new Database(':memory:');
  runMigrations(db);
  for (let i = 1; i <= 9; i++) talk(`t${i}`, NOW - i * DAY, i * 100);
});
afterAll(() => db.close());

it('대화가 열이 되어야 견준다', () => {
  expect(usual()).toBeNull();
  talk('t10', NOW - 10 * DAY, 1000);
  expect(usual()).toBe(550);
});

it('워커, 저절로 시작한 대화, 서른 날보다 앞선 대화, 오늘 쓴 것은 세지 않는다', () => {
  talk('worker', NOW - DAY, 9000, { worker: true });
  talk('auto', NOW - DAY, 9000, { origin: 'auto' });
  talk('old', NOW - 32 * DAY, 9000);
  talk('today', NOW - 1000, 9000);
  use('t1', NOW - 1000, 9000);
  expect(usual()).toBe(550);
});

it('부탁이 하나뿐인 대화는 견주지도 않고, 가운뎃값에도 안 들어간다', () => {
  talk('once', NOW - DAY, 9000, { asks: 1 });
  expect(usual('once')).toBeNull();
  expect(usual()).toBe(550);
});
