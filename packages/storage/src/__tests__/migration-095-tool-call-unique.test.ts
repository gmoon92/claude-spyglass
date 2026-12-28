/**
 * 095 — 세션 안에서 도구 호출 하나는 한 행.
 *
 * 이미 겹친 행을 하나로 합치는 규칙, 고유 색인이 막는 것과 막지 않는 것, 저장 코드의 조회가 그 색인을 쓰는지 고정한다.
 */

import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runMigrations } from '../migrator';

const SQL_095 = readFileSync(join(import.meta.dir, '..', '..', 'migrations', '095-requests-tool-call-unique.sql'), 'utf8');

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  db.run('PRAGMA foreign_keys = ON');
  runMigrations(db);
  for (const id of ['s1', 's2']) db.run("INSERT INTO sessions (id, project_name, started_at) VALUES (?, 'p', 1)", [id]);
});
afterEach(() => db.close());

interface Row { session?: string; type?: string; event?: string | null; source?: string; at?: number; parent?: string | null; api?: string | null }
function add(id: string, toolUseId: string | null, r: Row = {}): void {
  db.run(
    `INSERT INTO requests (id, session_id, timestamp, type, event_type, source, tool_use_id, parent_tool_use_id, api_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, r.session ?? 's1', r.at ?? 1, r.type ?? 'tool_call', r.event === undefined ? 'tool' : r.event,
      r.source ?? 'claude-code-hook', toolUseId, r.parent ?? null, r.api ?? null],
  );
  db.run('INSERT INTO request_payloads (request_id, payload) VALUES (?, ?)', [id, `{"from":"${id}"}`]);
}
const ids = (): string[] => (db.query('SELECT id FROM requests ORDER BY id').all() as Array<{ id: string }>).map((r) => r.id);

it('겹친 행은 완성된 행, 훅 행, 먼저 온 행 순으로 하나만 남기고 본문도 함께 지운다', () => {
  db.run('DROP INDEX idx_requests_tool_call');
  add('a-pre-1', 'A', { event: 'pre_tool', at: 1 });
  add('a-pre-2', 'A', { event: 'pre_tool', at: 2 });
  add('b-pre', 'B', { event: 'pre_tool', at: 1 });
  add('b-tool', 'B', { at: 2 });
  add('c-hook', 'C', { at: 2, parent: null, api: 'msg_hook' });
  add('c-sub', 'C', { at: 1, source: 'subagent-transcript', parent: 'agent', api: 'msg_sub' });
  add('d-tool', 'D', { at: 1 });
  add('d-tool-2', 'D', { at: 2, api: 'msg_d' });
  add('e-s1', 'E');
  add('e-s2', 'E', { session: 's2' });
  add('f-1', null);
  add('f-2', null);
  add('g-1', 'slash:s1-T1', { type: 'prompt', event: 'prompt' });
  add('g-2', 'slash:s1-T1', { type: 'prompt', event: 'prompt' });

  db.run(SQL_095);

  const kept = ['a-pre-1', 'b-tool', 'c-hook', 'd-tool', 'e-s1', 'e-s2', 'f-1', 'f-2', 'g-1', 'g-2'];
  expect(ids()).toEqual(kept);
  expect((db.query('SELECT request_id AS id FROM request_payloads ORDER BY id').all() as Array<{ id: string }>).map((r) => r.id)).toEqual(kept);
  // 남는 행에 없는 값만 옮긴다.
  const links = (id: string) => db.query('SELECT parent_tool_use_id AS parent, api_request_id AS api FROM requests WHERE id = ?').get(id);
  expect(links('c-hook')).toEqual({ parent: 'agent', api: 'msg_hook' });
  expect(links('d-tool')).toEqual({ parent: null, api: 'msg_d' });

  db.run(SQL_095); // 다시 돌아도 같다
  expect(ids()).toEqual(kept);
});

it('남는 행의 빈 칸은 지울 행의 값으로 채우고, 있던 값과 토큰 묶음은 지킨다', () => {
  db.run('DROP INDEX idx_requests_tool_call');
  const set = (id: string, values: Record<string, string | number>): void => {
    db.run(`UPDATE requests SET ${Object.keys(values).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(values), id]);
  };
  const row = (id: string): unknown => db.query(`SELECT model, duration_ms AS ms, tokens_input AS i, tokens_output AS o, tokens_total AS t,
    cache_creation_tokens AS cc, cache_read_tokens AS cr, tokens_confidence AS conf, agent_id AS agent FROM requests WHERE id = ?`).get(id);
  // 토큰 없는 사본이 먼저 왔다.
  add('a-empty', 'A', { at: 1 }); set('a-empty', { tokens_confidence: 'error', duration_ms: 7 });
  add('a-full', 'A', { at: 2 }); set('a-full', { tokens_input: 1, tokens_output: 2, tokens_total: 3, cache_creation_tokens: 4, cache_read_tokens: 5, model: 'opus', duration_ms: 9 });
  // 먼저 온 행에 토큰이 있으면 한 칸이 0 이어도 섞지 않는다.
  add('b-first', 'B', { at: 1 }); set('b-first', { tokens_input: 1, tokens_total: 1, model: 'opus' });
  add('b-later', 'B', { at: 2 }); set('b-later', { tokens_input: 8, tokens_output: 8, tokens_total: 16, model: 'haiku', duration_ms: 3, agent_id: 'x' });
  // 본문이 없는 행이 남으면 본문을 옮긴다. 끝난 행의 것이 먼저다.
  add('c-keep', 'C', { at: 1 }); add('c-pre', 'C', { at: 0, event: 'pre_tool' }); add('c-done', 'C', { at: 2 });
  db.run("DELETE FROM request_payloads WHERE request_id = 'c-keep'");

  db.run(SQL_095);

  expect(ids()).toEqual(['a-empty', 'b-first', 'c-keep']);
  expect(row('a-empty')).toEqual({ model: 'opus', ms: 7, i: 1, o: 2, t: 3, cc: 4, cr: 5, conf: 'high', agent: null });
  expect(row('b-first')).toEqual({ model: 'opus', ms: 3, i: 1, o: 0, t: 1, cc: 0, cr: 0, conf: 'high', agent: 'x' });
  expect(db.query('SELECT request_id AS id, payload FROM request_payloads ORDER BY id').all()).toEqual([
    { id: 'a-empty', payload: '{"from":"a-empty"}' }, { id: 'b-first', payload: '{"from":"b-first"}' }, { id: 'c-keep', payload: '{"from":"c-done"}' },
  ]);
  expect(db.query("SELECT total_tokens AS t FROM sessions WHERE id = 's1'").get()).toEqual({ t: 13 });
});

it('같은 세션의 같은 도구 호출만 막는다', () => {
  add('t1', 'X', { event: 'pre_tool' });
  expect(() => add('t2', 'X')).toThrow(/UNIQUE/);
  db.run("UPDATE requests SET event_type = 'tool' WHERE id = 't1'");
  add('other-session', 'X', { session: 's2' });
  add('no-id-1', null);
  add('no-id-2', null);
  add('slash-1', 'slash:s1-T1', { type: 'prompt', event: 'prompt' });
  add('slash-2', 'slash:s1-T1', { type: 'prompt', event: 'prompt' });
  expect(ids()).toEqual(['no-id-1', 'no-id-2', 'other-session', 'slash-1', 'slash-2', 't1']);
});

it('저장할 때의 조회가 이 색인을 쓴다 — 통계가 없어도, ANALYZE 뒤에도', () => {
  const plan = (): string => (db.query(
    "EXPLAIN QUERY PLAN SELECT id, event_type FROM requests WHERE session_id = ? AND tool_use_id = ? AND type = 'tool_call'",
  ).all('s1', 'X') as Array<{ detail: string }>).map((r) => r.detail).join(' | ');
  for (let i = 0; i < 300; i++) add(`r${i}`, `T${i}`, { session: `s${1 + (i % 2)}`, at: i });
  expect(plan()).toContain('idx_requests_tool_call (tool_use_id=? AND session_id=?)');
  db.run('ANALYZE');
  expect(plan()).toContain('idx_requests_tool_call (tool_use_id=? AND session_id=?)');
});
