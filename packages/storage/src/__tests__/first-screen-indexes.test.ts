/** 첫 화면의 색인(queries/first-screen-indexes.ts) — 없을 때, 일부만 있을 때, 다 있을 때 화면의 값이 같고, 다 있으면 실제로 쓰이는가. 값은 모두 지어냈다. */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createIndex, FIRST_SCREEN_INDEXES, readForIndex } from '../queries/first-screen-indexes';
import { countMyAsks } from '../queries/my-asks';
import { getNow } from '../queries/now';
import { getDayAlive } from '../queries/picture-alive';
import { getDayHours } from '../queries/picture-day';
import { getLimitWeek, getUsageLimits } from '../queries/usage-limits';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date(2026, 8, 20, 15, 30).getTime();
let db: Database;
let n = 0;

const insert = (table: string, row: Record<string, string | number | null>) =>
  db.run(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
const ask = (s: string, ts: number, more: Record<string, string> = {}) =>
  insert('requests', { id: `r${n++}`, session_id: s, timestamp: ts, type: 'prompt', prompt_origin: 'human', ...more });
const tool = (s: string, ts: number, kind: string) =>
  insert('requests', { id: `r${n++}`, session_id: s, timestamp: ts, type: 'tool_call', tool_name: 'Glob', event_type: kind, duration_ms: 10 });
const event = (type: string, s: string, ts: number, payload: object = {}) =>
  insert('claude_events', { event_id: `e${n++}`, event_type: type, session_id: s, timestamp: ts, payload: JSON.stringify(payload) });
const limit = (ts: number, used: number) => insert('proxy_requests', {
  id: `p${n++}`, session_id: 'a', timestamp: ts, method: 'POST', path: '/v1/messages', model: 'claude-opus-5-6', response_time_ms: 10,
  rate_limit_json: JSON.stringify({ '5h-utilization': String(used), '5h-reset': String((NOW + 60 * MIN) / 1000), '7d-utilization': String(used), '7d-reset': String((NOW + DAY) / 1000), 'representative-claim': 'five_hour', status: 'allowed' }),
});

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  for (const [id, role] of [['a', null], ['b', null], ['w', 'worker']] as const) insert('sessions', { id, project_name: '가나', started_at: NOW - DAY, hub_role: role });
  for (let m = 600; m > 0; m -= 30) {
    for (const s of ['a', 'b', 'w']) {
      ask(s, NOW - m * MIN, { turn_id: `${s}-${m}` });
      tool(s, NOW - (m - 1) * MIN, m % 60 ? 'tool' : 'tool_failure');
      event('PostToolBatch', s, NOW - (m - 2) * MIN);
      if (m % 90) event('Stop', s, NOW - (m - 5) * MIN);
    }
    limit(NOW - m * MIN, .5 - m / 2000);
  }
  ask('b', NOW - 2 * MIN);
  for (let i = 0; i < 4; i++) { // 한 번에 함께 부른 도구는 하나로 센다. 막힘마다 묶음을 끝낸다
    event('PostToolUseFailure', 'b', NOW - (100 - i) * MIN, { tool_name: 'Glob', error: 'no such thing' });
    event('PostToolBatch', 'b', NOW - (100 - i) * MIN + 1);
  }
});
afterEach(() => db.close());

/** 첫 화면이 묻는 것. */
const screen = () => ({
  picture: getDayHours(db, NOW),
  now: getNow(db, { now: NOW, since: NOW - DAY }),
  limits: getUsageLimits(db, NOW),
  week: getLimitWeek(db, NOW),
});
const build = (from: number, to: number) => { for (const index of FIRST_SCREEN_INDEXES.slice(from, to)) { readForIndex(db, index); createIndex(db, index); } };

describe('첫 화면의 색인', () => {
  it('하나도 없을 때, 하나씩 생기는 동안, 다 있을 때 화면의 값이 같다', () => {
    const before = screen();
    expect(before.picture.alive!.done.length).toBeGreaterThan(0);
    expect(before.picture.alive!.stuck.length).toBeGreaterThan(0);
    for (let i = 0; i < FIRST_SCREEN_INDEXES.length; i++) {
      build(i, i + 1);
      expect(screen()).toEqual(before);
    }
  });

  it('다 있으면 첫 화면의 조회가 여덟을 모두 쓴다', () => {
    build(0, FIRST_SCREEN_INDEXES.length);
    const asked = new Set<string>();
    const real = db.query.bind(db);
    const spy = spyOn(db, 'query').mockImplementation(((sql: string) => { asked.add(sql); return real(sql); }) as typeof db.query);
    screen();
    spy.mockRestore();
    const plans = [...asked].filter((sql) => /^\s*(SELECT|WITH)/i.test(sql))
      .flatMap((sql) => (real(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>).map((row) => row.detail)).join('\n');
    expect(FIRST_SCREEN_INDEXES.map((index) => index.name).filter((name) => !new RegExp(`INDEX ${name}\\b`).test(plans))).toEqual([]);
  });

  it('내 부탁은 맡긴 대화의 것과 저절로 들어온 말을 빼고 센다', () => {
    const count = () => countMyAsks(db, NOW - DAY, NOW);
    ask('a', NOW - MIN, { prompt_origin: 'task_notification' });
    expect(count()).toBe(41);
    build(0, FIRST_SCREEN_INDEXES.length);
    expect(count()).toBe(41);
  });

  it('같은 때의 부탁이 둘이어도 끝난 부탁은 하나다', () => {
    const done = () => getDayAlive(db, { from: NOW - 3 * MIN, now: NOW, project: null, running: [] }).done;
    ask('a', NOW - 3 * MIN, { turn_id: 't1' });
    ask('a', NOW - 3 * MIN, { turn_id: 't2' });
    event('Stop', 'a', NOW - MIN);
    expect(done()).toHaveLength(1);
    build(0, FIRST_SCREEN_INDEXES.length);
    expect(done()).toHaveLength(1);
  });
});
