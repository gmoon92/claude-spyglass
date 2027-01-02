/** 그림을 움직이는 값(queries/picture-alive.ts) — 속도, 끝난 부탁, 이어 막힌 묶음. 값은 모두 지어냈다. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getDayAlive } from '../queries/picture-alive';
import { keepUsualStep } from '../queries/usual-step';
import { RECOUNT_KINDS } from '../queries/usage/recount-kinds';
import { drainRecountQueue } from '../queries/usage/recount-queue';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date(2026, 8, 20, 15, 30).getTime();
let db: Database;
let n = 0;

const session = (id: string, role: string | null = null) => db.run('INSERT INTO sessions (id, project_name, started_at, hub_role) VALUES (?, ?, 1, ?)', [id, '가나', role]);
const call = (s: string, ts: number, input: number) => db.run(
  `INSERT INTO proxy_requests (id, session_id, timestamp, method, path, model, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
   VALUES (?, ?, ?, 'POST', '/v1/messages', 'claude-opus-5-6', ?, 0, 0, 0)`, [`p${n++}`, s, ts, input]);
const event = (type: string, s: string, ts: number, payload: object = {}, agent: string | null = null) => db.run(
  'INSERT INTO claude_events (event_id, event_type, session_id, timestamp, payload, agent_id) VALUES (?, ?, ?, ?, ?, ?)', [`e${n++}`, type, s, ts, JSON.stringify(payload), agent]);
const fail = (s: string, ts: number, more: object = {}, agent: string | null = null) => event('PostToolUseFailure', s, ts, { tool_name: 'Glob', error: 'no such thing', ...more }, agent);
const request = (type: string, s: string, ts: number, more: Record<string, string | number> = {}) => {
  const row = { id: `r${n++}`, session_id: s, timestamp: ts, type, ...more };
  db.run(`INSERT INTO requests (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
};
const ask = (s: string, ts: number, origin = 'human') => request('prompt', s, ts, { prompt_origin: origin });
const worked = (s: string, ts: number, took = 0) => request('tool_call', s, ts, { tool_name: 'Glob', event_type: 'tool', duration_ms: took });
const read = (now = NOW, running: string[] = []) => getDayAlive(db, { from: now - DAY, now, project: null, running });

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  session('a');
  session('b');
});
afterEach(() => db.close());

describe('속도', () => {
  const days = (count: number, input: number) => { for (let d = 1; d <= count; d++) call('a', NOW - d * DAY, input); while (drainRecountQueue(db, RECOUNT_KINDS) > 0); };

  it('지난 5분을 평소의 세 배와 견주고 1에서 자른다', () => {
    days(8, 100);
    call('a', NOW - 2 * MIN, 150);
    call('b', NOW - MIN, 900);
    call('b', NOW - 6 * MIN, 900);
    expect(read(NOW, ['a', 'b', 'c']).live).toEqual([{ talkId: 'a', rate: .5, times: 1.5 }, { talkId: 'b', rate: 1, times: 9 }, { talkId: 'c', rate: 0, times: 0 }]);
  });

  it('기록이 이레가 안 되면 평소대로 본다', () => {
    days(6, 100);
    call('a', NOW - MIN, 900);
    expect(read(NOW, ['a']).live).toEqual([{ talkId: 'a', rate: 1 / 3, times: null }]);
  });

  it('적어 둔 평소는 그날만 쓰고, 날이 바뀌면 다시 센다', () => {
    days(8, 100);
    keepUsualStep(db, NOW);
    db.run('DELETE FROM api_calls');
    days(8, 300);
    call('a', NOW - MIN, 300);
    expect(read(NOW, ['a']).live).toMatchObject([{ times: 3 }]);
    call('a', NOW + DAY - MIN, 300);
    expect(read(NOW + DAY, ['a']).live).toMatchObject([{ times: 1 }]);
  });
});

describe('끝난 부탁', () => {
  it('내 부탁 뒤에 답이 끝난 것만, 부탁 하나에 한 번 센다', () => {
    session('w', 'worker');
    ask('a', NOW - 50 * MIN); event('Stop', 'a', NOW - 45 * MIN); event('Stop', 'a', NOW - 44 * MIN);
    ask('a', NOW - 40 * MIN); // 답이 끝나기 전에 멈추고 다시 말했다
    ask('a', NOW - 35 * MIN); event('Stop', 'a', NOW - 32 * MIN, {}, 'sub-1'); event('Stop', 'a', NOW - 30 * MIN);
    ask('a', NOW - 20 * MIN, 'task_notification'); event('Stop', 'a', NOW - 19 * MIN);
    ask('w', NOW - 20 * MIN); event('Stop', 'w', NOW - 19 * MIN);
    ask('b', NOW - 5 * MIN);
    expect(read().done).toMatchObject([{ talkId: 'a', at: NOW - 45 * MIN }, { talkId: 'a', at: NOW - 30 * MIN }]);
  });

  const edit = (s: string, ts: number, turn: string, path: string, more: Record<string, string> = {}) =>
    request('tool_call', s, ts, { tool_name: 'Edit', event_type: 'tool', turn_id: turn, tool_detail: path, ...more });

  it('그 부탁이 남긴 파일을 센다 — 같은 파일은 하나이고, 막힌 편집과 임시 파일과 다른 부탁의 것은 빼고, 에이전트의 것은 든다', () => {
    request('prompt', 'a', NOW - 50 * MIN, { prompt_origin: 'human', turn_id: 't1' });
    edit('a', NOW - 49 * MIN, 't1', '/w/a.ts');
    edit('a', NOW - 48 * MIN, 't1', '/w/a.ts');
    edit('a', NOW - 47 * MIN, 't1', '/w/b.ts', { tool_name: 'Write', agent_id: 'sub-1' });
    edit('a', NOW - 46 * MIN, 't1', '/w/c.ts', { event_type: 'tool_failure' });
    edit('a', NOW - 46 * MIN, 't1', '/tmp/d.ts');
    event('Stop', 'a', NOW - 45 * MIN);
    request('prompt', 'a', NOW - 40 * MIN, { prompt_origin: 'human', turn_id: 't2' });
    event('Stop', 'a', NOW - 39 * MIN);
    expect(read().done).toEqual([{ talkId: 'a', at: NOW - 45 * MIN, turnId: 't1', files: 2 }, { talkId: 'a', at: NOW - 39 * MIN, turnId: 't2', files: 0 }]);
  });

  it('끝난 지 한 시간 안에 더 고친 것은 다시 센다', () => {
    request('prompt', 'a', NOW - 50 * MIN, { prompt_origin: 'human', turn_id: 't1' });
    event('Stop', 'a', NOW - 45 * MIN);
    expect(read().done).toMatchObject([{ files: 0 }]);
    edit('a', NOW - 40 * MIN, 't1', '/w/a.ts', { agent_id: 'sub-1' });
    expect(read().done).toMatchObject([{ files: 1 }]);
  });
});

describe('이어 막힘', () => {
  const at = (min: number): number => NOW - 300 * MIN + min * MIN;
  const fails = (mins: number[], s = 'a') => { for (const m of mins) fail(s, at(m)); };
  const runs = (now = NOW) => read(now).stuck.map((r) => [r.talkId, r.fails.map((t) => (t - at(0)) / MIN), r.solved_at === null ? null : (r.solved_at - at(0)) / MIN]);

  it('사이에 그 도구가 되면 끊기고, 처음 된 때가 풀린 때다', () => {
    fails([0, 1, 2, 3]);
    worked('a', at(4), MIN);
    worked('a', at(8));
    fails([9, 10]);
    expect(runs()).toEqual([['a', [0, 1, 2, 3], 5]]);
  });

  it('처음 막힌 요청을 함께 준다. 뒤의 요청에서 또 막혀도 처음 것이다', () => {
    request('prompt', 'a', at(0) - 1, { turn_id: 'first' });
    request('prompt', 'a', at(1) + 1, { turn_id: 'later' });
    fails([0, 1, 2]);
    expect(read().stuck.map((r) => r.turnId)).toEqual(['first']);
  });

  it('다른 도구나 다른 에이전트가 된 것은 풀린 것이 아니다', () => {
    fails([0, 1, 2]);
    request('tool_call', 'a', at(3), { tool_name: 'Read', event_type: 'tool', duration_ms: 0 });
    request('tool_call', 'a', at(3), { tool_name: 'Glob', event_type: 'tool', duration_ms: 0, agent_id: 'sub-1' });
    expect(runs()).toEqual([['a', [0, 1, 2], null]]);
  });

  it('한 답에서 함께 부른 것이 한꺼번에 막히면 한 번이다', () => {
    for (const m of [0, 2, 4]) { fails([m, m + .1, m + .2]); event('PostToolBatch', 'a', at(m + .5)); }
    expect(runs()).toEqual([['a', [0, 2, 4], null]]);
  });

  it('내가 멈춘 것과 찾는 것이 없다는 답만 이어진 것은 세지 않는다', () => {
    fails([0, 1]);
    fail('a', at(2), { is_interrupt: true });
    for (const m of [0, 1, 2, 3]) fail('b', at(m), { error: 'Exit code 1' });
    expect(runs()).toEqual([]);
  });

  it('첫 막힘에서 한 시간이 지나면 새 묶음이고, 그 뒤에 된 것은 풀린 것이 아니다', () => {
    fails([0, 20, 40, 61]);
    worked('a', at(70));
    expect(runs()).toEqual([['a', [0, 20, 40], null]]);
  });

  it('뒤에 온 기록을 이어 읽은 것이 처음부터 읽은 것과 같다', () => {
    fails([0, 1]);
    expect(runs(at(2))).toEqual([]);
    fails([2, 3]);
    expect(runs(at(4))).toEqual([['a', [0, 1, 2, 3], null]]);
    worked('a', at(10));
    expect(runs(at(11))).toEqual([['a', [0, 1, 2, 3], 10]]);
    fails([200, 201, 202], 'b');
    const kept = runs();
    expect(kept).toHaveLength(2);
    const copy = Database.deserialize(db.serialize());
    expect(getDayAlive(copy, { from: NOW - DAY, now: NOW, project: null, running: [] }).stuck).toEqual(read().stuck);
    copy.close();
  });

  it('하루가 지난 묶음은 빠진다', () => {
    fails([0, 1, 2]);
    expect(runs()).toHaveLength(1);
    expect(runs(at(3) + DAY)).toEqual([]);
  });
});
