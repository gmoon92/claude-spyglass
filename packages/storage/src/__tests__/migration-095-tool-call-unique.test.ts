/**
 * 095 — 세션 안에서 도구 호출 하나는 한 행.
 *
 * 이미 겹친 행을 하나로 합치는 규칙, 트리거가 막는 것과 막지 않는 것, 찾기가 색인을 타는지 고정한다.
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
/** 095 이전 DB 처럼 겹친 행을 넣을 수 있게 한다. */
function allowDuplicates(): void {
  db.exec('DROP TRIGGER trg_requests_tool_call_once_insert; DROP TRIGGER trg_requests_tool_call_once_update');
}
const ids = (): string[] => (db.query('SELECT id FROM requests ORDER BY id').all() as Array<{ id: string }>).map((r) => r.id);

it('겹친 행은 완성된 행, 훅 행, 먼저 온 행 순으로 하나만 남기고 본문도 함께 지운다', () => {
  allowDuplicates();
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
  allowDuplicates();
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
  add('blank-1', '');
  add('blank-2', '');
  add('slash-1', 'slash:s1-T1', { type: 'prompt', event: 'prompt' });
  add('slash-2', 'slash:s1-T1', { type: 'prompt', event: 'prompt' });
  expect(ids()).toEqual(['blank-1', 'blank-2', 'no-id-1', 'no-id-2', 'other-session', 'slash-1', 'slash-2', 't1']);
});

it('고칠 때도 막는다 — 다른 칸만 고치거나 같은 값을 다시 쓰는 것은 막지 않는다', () => {
  add('a', 'X');
  add('b', 'Y');
  add('c', 'X', { session: 's2' });
  add('p', 'X', { type: 'prompt', event: 'prompt' });
  for (const sql of ["SET tool_use_id = 'X' WHERE id = 'b'", "SET session_id = 's1' WHERE id = 'c'", "SET type = 'tool_call' WHERE id = 'p'"]) {
    expect(() => db.run(`UPDATE requests ${sql}`)).toThrow(/UNIQUE/);
  }
  db.run("UPDATE requests SET tokens_input = 5, tool_use_id = tool_use_id, session_id = session_id");
  db.run("UPDATE requests SET tool_use_id = 'Z' WHERE id = 'b'");
  expect(ids()).toEqual(['a', 'b', 'c', 'p']);
});

it('색인으로 좁혀 찾은 겹친 행이 표를 모두 훑어 찾은 것과 같다', () => {
  allowDuplicates();
  let seed = 7;
  const rand = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  interface Sample { id: string; session: string; call: string | null; type: string; event: string; source: string; at: number }
  const rows: Sample[] = Array.from({ length: 400 }, (_, i) => ({
    id: `r${String(i).padStart(3, '0')}`, session: `s${1 + rand(2)}`, call: [null, '', ...Array.from({ length: 60 }, (_x, k) => `T${k}`)][rand(62)],
    type: rand(8) === 0 ? 'prompt' : 'tool_call', event: ['tool', 'tool', 'pre_tool'][rand(3)],
    source: rand(3) === 0 ? 'subagent-transcript' : 'claude-code-hook', at: 1 + rand(5),
  }));
  for (const r of rows) add(r.id, r.call, r);
  const tokens = new Map(rows.map((r) => [r.id, rand(2) * (1 + rand(9))]));
  for (const [id, n] of tokens) db.run('UPDATE requests SET tokens_input = ? WHERE id = ?', [n, id]);

  const order = (r: Sample): string => `${r.event === 'pre_tool' ? 1 : 0}${r.source === 'subagent-transcript' ? 1 : 0}${r.at}${r.id}`;
  const groups = new Map<string, Sample[]>();
  for (const r of rows) {
    const key = r.type === 'tool_call' && r.call ? `${r.session}|${r.call}` : r.id;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const expected = [...groups.values()].map((g) => {
    const keep = g.sort((a, b) => (order(a) < order(b) ? -1 : 1))[0];
    const rest = g.slice(1).sort((a, b) => (`${a.event === 'pre_tool' ? 1 : 0}${a.at}${a.id}` < `${b.event === 'pre_tool' ? 1 : 0}${b.at}${b.id}` ? -1 : 1));
    return { id: keep.id, tokens: tokens.get(keep.id) || rest.map((r) => tokens.get(r.id)!).find((n) => n > 0) || 0 };
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
  expect(expected.length).toBeLessThan(300);

  db.run(SQL_095);
  expect(db.query('SELECT id, tokens_input AS tokens FROM requests ORDER BY id').all()).toEqual(expected);
});

it('겹친 행 찾기와 트리거의 찾기가 tool_use_id 색인을 탄다 — 통계가 없어도, ANALYZE 뒤에도', () => {
  const plan = (sql: string): string => {
    const statement = db.query(`EXPLAIN QUERY PLAN ${sql}`);
    return (statement.all(...new Array(statement.paramsCount).fill('x') as string[]) as Array<{ detail: string }>).map((r) => r.detail).join('\n');
  };
  const lookups = (db.query("SELECT sql FROM sqlite_master WHERE name LIKE 'trg_requests_tool_call_once_%'").all() as Array<{ sql: string }>)
    .map(({ sql }) => /SELECT 1 FROM requests[^)]*/.exec(sql)![0].replace(/NEW\.\w+/g, '?'));
  expect(lookups).toHaveLength(2);
  const findDuplicates = /CREATE TABLE _tool_call_dups AS([^;]*);/.exec(SQL_095)![1];
  for (let i = 0; i < 300; i++) add(`r${i}`, `T${i}`, { session: `s${1 + (i % 2)}`, at: i });
  for (const analyzed of [false, true]) {
    if (analyzed) db.run('ANALYZE');
    for (const sql of lookups) expect(plan(sql)).toBe('SEARCH requests USING INDEX idx_requests_tool_use_id (tool_use_id=?)');
    expect(plan(findDuplicates)).toContain('SEARCH requests USING INDEX idx_requests_tool_use_id (tool_use_id=?)');
    expect(plan(findDuplicates)).not.toContain('SCAN requests');
  }
});
