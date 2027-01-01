/**
 * 파일의 내력(GET /api/files/history 의 조회) — 고친 턴마다 그때의 부탁이 붙고, 겹친 때를 알리는가.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getFileHistory } from '../queries/find-history';
import { FIND_RECOUNT } from '../queries/find-texts';
import { createRequest, type CreateRequestParams } from '../queries/request/write';
import { drainRecountQueue } from '../queries/usage/recount-queue';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('a', 'p', 1), ('b', 'p', 1)`);
});
afterEach(() => db.close());

const T = new Date(2026, 11, 20, 12).getTime();
const MIN = 60_000;
const DAY = 1_440 * MIN;
const FILE = '/repo/login.ts';
let seq = 0;
const add = (session: string, turn: string | undefined, at: number, p: Partial<CreateRequestParams>): string =>
  createRequest(db, { id: `r${seq++}`, session_id: session, turn_id: turn, timestamp: at, type: 'prompt', ...p });
const ask = (session: string, turn: string, at: number, preview: string, prompt_origin = 'human'): string => add(session, turn, at, { preview, prompt_origin });
const edit = (session: string, turn: string | undefined, at: number, tool_detail = FILE): string =>
  add(session, turn, at, { type: 'tool_call', event_type: 'tool', tool_name: 'Edit', tool_detail });
const read = (path = FILE) => {
  drainRecountQueue(db, [FIND_RECOUNT], 10_000, (_kind, err) => { if (err) throw err; });
  return getFileHistory(db, path);
};

describe('고친 턴', () => {
  it('턴마다 한 줄로 묶고 그 턴을 시작한 부탁을 붙인다. 다른 파일은 넣지 않는다', () => {
    ask('a', 't1', T, '시간 초과를 30초로');
    edit('a', 't1', T + 1);
    edit('a', 't1', T + 2);
    edit('a', 't1', T + 3, '/repo/login.ts.bak');
    ask('a', 't2', T + DAY, '<알림>', 'auto');
    edit('a', 't2', T + DAY + 1);
    const { rows, days, from, filling } = read();
    expect(rows).toEqual([
      { at: T + DAY + 1, sessionId: 'a', turnId: 't2', ask: '시간 초과를 30초로', askBy: 'auto', edits: 1 },
      { at: T + 2, sessionId: 'a', turnId: 't1', ask: '시간 초과를 30초로', askBy: 'me', edits: 2 },
    ]);
    expect({ days, from, filling }).toEqual({ days: 2, from: T, filling: false });
  });

  it('스스로 이어 간 턴에는 바로 앞에 내가 친 말을 붙이고, 워커가 맡은 일은 그 글을 그대로 둔다', () => {
    db.run(`UPDATE sessions SET hub_role = 'worker' WHERE id = 'b'`);
    ask('a', 'early', T, '<알림>', 'auto');
    edit('a', 'early', T + 1);
    ask('a', 't1', T + 2, '첫 부탁');
    ask('a', 't2', T + 3, '둘째 부탁');
    ask('a', 't3', T + 4, '<알림>', 'auto');
    edit('a', 't3', T + 5);
    ask('a', 't4', T + 6, '나중 부탁');
    ask('b', 'w1', T + 7, '워커가 들은 내 말');
    ask('b', 'w2', T + 8, '맡긴 일', 'auto');
    edit('b', 'w2', T + 9);
    expect(read().rows.map((r) => [r.turnId, r.ask, r.askBy])).toEqual([
      ['w2', '맡긴 일', 'other'], ['t3', '둘째 부탁', 'auto'], ['early', null, 'auto'],
    ]);
  });

  it('부탁이 기록에 없으면 null 이다', () => {
    edit('a', 'gone', T);
    edit('b', undefined, T + DAY);
    expect(read().rows.map((r) => [r.turnId, r.ask, r.askBy])).toEqual([[null, null, null], ['gone', null, null]]);
  });

  it('고친 적 없는 파일은 비어 있다', () => {
    expect(read('/repo/none.ts')).toMatchObject({ rows: [], clashes: [], days: 0 });
  });
});

describe('겹친 때', () => {
  const clashes = () => read().clashes.map((c) => [(c.at - T) / MIN, ...c.sessionIds, ...c.turnIds]);

  it('30분 안에 다른 대화가 고쳤을 때만 겹친 것이다', () => {
    edit('a', 'a1', T);
    edit('a', 'a2', T + 10 * MIN);
    edit('b', 'b1', T + 40 * MIN);
    expect(clashes()).toEqual([]);
    edit('a', 'a3', T + 69 * MIN);
    expect(clashes()).toEqual([[69, 'b', 'a', 'b1', 'a3']]);
  });

  it('번갈아 고치는 동안은 하나로, 떨어져서 또 겹치면 따로 알린다', () => {
    for (let i = 0; i < 6; i++) edit(i % 2 ? 'b' : 'a', `t${i}`, T + i * 10 * MIN);
    edit('a', 'x', T + 500 * MIN);
    edit('b', 'y', T + 505 * MIN);
    expect(clashes()).toEqual([[505, 'a', 'b', 'x', 'y'], [10, 'a', 'b', 't0', 't1']]);
  });
});
