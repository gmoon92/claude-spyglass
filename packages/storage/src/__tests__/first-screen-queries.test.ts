/** 첫 화면의 조회 — 첫 화면의 색인이 하나도 없든, 한 표의 것만 섰든, 다 섰든 값이 같고, 적어 둔 색인만 타는가. 값은 모두 지어냈다. */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getCollectorDiagnosticCounts } from '../queries/collector-diagnostics';
import { createIndex, FIRST_SCREEN_INDEXES } from '../queries/first-screen-indexes';
import { countMyAsks } from '../queries/my-asks';
import { getNow } from '../queries/now';
import { getDayAlive } from '../queries/picture-alive';
import { getDayHours } from '../queries/picture-day';
import { listSessionStates } from '../queries/session-state';
import { getLimitWeek, getUsageLimits } from '../queries/usage-limits';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date(2026, 8, 20, 15, 30).getTime();

const MIDNIGHT = new Date(NOW).setHours(0, 0, 0, 0);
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
  // 일하는 사이에 자동 알림이 끼고, 답은 그 뒤에 끝났다.
  ask('b', NOW - 9 * MIN, { turn_id: 'b-mine' });
  ask('b', NOW - 8 * MIN, { turn_id: 'b-note', prompt_origin: 'auto' });
  event('Stop', 'b', NOW - 7 * MIN);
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
  counts: getCollectorDiagnosticCounts(db, NOW),
});
const TABLES = [...new Set(FIRST_SCREEN_INDEXES.map((index) => index.table))];
const make = (ok: (table: string) => boolean) => { for (const index of FIRST_SCREEN_INDEXES) if (ok(index.table)) createIndex(db, index); };
const done = (from: number) => getDayAlive(db, { from, now: NOW, project: null, running: [] }).done;

describe('첫 화면의 조회', () => {
  it('색인이 하나도 없을 때, 하나씩 늘 때, 다 섰을 때 값이 같다', () => {
    const before = screen();
    expect(before.picture.alive!.done.some((d) => d.turnId === 'b-mine')).toBe(true);
    expect(before.picture.alive!.stuck.length).toBeGreaterThan(0);
    for (const index of FIRST_SCREEN_INDEXES) {
      createIndex(db, index);
      expect(screen()).toEqual(before);
    }
  });

  it.each(TABLES)('%s 의 색인만 섰을 때 값이 같다', (table) => {
    const before = screen();
    make((t) => t === table);
    expect(screen()).toEqual(before);
  });

  const CASES: Array<[string, (table: string) => boolean]> = [['하나도 없을 때', () => false], ['requests 의 것만 섰을 때', (t) => t === 'requests'], ['다 섰을 때', () => true]];
  it.each(CASES)('표를 통째로 읽지 않고, 통계가 있어도 같은 색인을 탄다: %s', (_name, ok) => {
    make(ok);
    const asked = new Set<string>();
    const real = db.query.bind(db);
    const spy = spyOn(db, 'query').mockImplementation(((sql: string) => { asked.add(sql); return real(sql); }) as typeof db.query);
    screen();
    spy.mockRestore();
    const plans = () => [...asked].filter((sql) => /^\s*(SELECT|WITH)/i.test(sql) && /\b(requests|proxy_requests|claude_events)\b/.test(sql) && !/LIKE '%/.test(sql))
      .map((sql) => (real(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>).map((row) => row.detail).join('\n'));
    const before = plans();
    expect(before.filter((plan) => /SCAN (?:\w+\.)?(?:requests|proxy_requests|claude_events|[repc])\b(?! USING)/.test(plan))).toEqual([]);
    const used = FIRST_SCREEN_INDEXES.filter((index) => before.some((plan) => new RegExp(`INDEX ${index.name}\\b`).test(plan))).map((index) => index.name);
    expect(used).toEqual(FIRST_SCREEN_INDEXES.filter((index) => ok(index.table)).map((index) => index.name));
    db.run('ANALYZE');
    expect(plans()).toEqual(before);
  });
});

describe.each([['색인이 없을 때', false], ['색인이 다 섰을 때', true]] as const)('세는 규칙: %s', (_name, built) => {
  beforeEach(() => make(() => built));

  it('내 부탁은 맡긴 대화의 것과 저절로 들어온 말을 빼고 센다', () => {
    ask('a', NOW - MIN, { prompt_origin: 'task_notification' });
    expect(countMyAsks(db, NOW - DAY, NOW)).toBe(42);
  });

  it('자정과 지금에 걸친 부탁은 세고, 그 앞과 뒤의 것은 세지 않는다', () => {
    const base = countMyAsks(db, MIDNIGHT, NOW)!;
    for (const at of [MIDNIGHT - 1, MIDNIGHT, NOW, NOW + 1]) ask('a', at);
    expect(countMyAsks(db, MIDNIGHT, NOW)).toBe(base + 2);
  });

  it('어제 물은 것이 자정 뒤에 끝나면 오늘 끝난 것이다', () => {
    insert('sessions', { id: 'late', project_name: '가나', started_at: MIDNIGHT - 2 * 60 * MIN, hub_role: null });
    ask('late', MIDNIGHT - 30 * MIN, { turn_id: 'over-midnight' });
    event('Stop', 'late', MIDNIGHT);
    expect(done(MIDNIGHT).filter((d) => d.talkId === 'late')).toEqual([expect.objectContaining({ at: MIDNIGHT, turnId: 'over-midnight' })]);
    expect(done(MIDNIGHT + 1).filter((d) => d.talkId === 'late')).toEqual([]);
  });

  it('며칠 전에 시작해 오늘 이어 간 대화도 센다', () => {
    insert('sessions', { id: 'long', project_name: '가나', started_at: NOW - 9 * DAY, ended_at: NOW - 8 * DAY, hub_role: null });
    const base = countMyAsks(db, MIDNIGHT, NOW)!;
    ask('long', NOW - 9 * DAY);
    ask('long', NOW - 20 * MIN, { turn_id: 'again' });
    event('Stop', 'long', NOW - 10 * MIN);
    expect(countMyAsks(db, MIDNIGHT, NOW)).toBe(base + 1);
    expect(done(MIDNIGHT).some((d) => d.turnId === 'again')).toBe(true);
  });

  it('맡긴 대화만 돈 날은 부탁도 끝난 것도 없다', () => {
    db.run("UPDATE sessions SET hub_role = 'worker'");
    expect(countMyAsks(db, MIDNIGHT, NOW)).toBe(0);
    expect(done(NOW - DAY)).toEqual([]);
  });

  it('같은 때의 부탁이 둘이어도 끝난 부탁은 하나다', () => {
    ask('a', NOW - 3 * MIN, { turn_id: 't1' });
    ask('a', NOW - 3 * MIN, { turn_id: 't2' });
    event('Stop', 'a', NOW - MIN);
    expect(done(NOW - 3 * MIN)).toHaveLength(1);
  });

  it('허락을 기다린다는 알림은 일로 세지 않고, 다음 말을 기다린다는 알림은 쉬는 것으로 센다', () => {
    const stateOf = () => listSessionStates(db, { now: NOW, activeSince: NOW - 30 * MIN, sessionIds: ['a'] })[0];
    ask('a', NOW - 5 * MIN);
    event('Stop', 'a', NOW - 4 * MIN);
    insert('claude_events', { event_id: 'n1', event_type: 'Notification', notification_type: 'permission_prompt', session_id: 'a', timestamp: NOW - 2 * MIN, payload: '{}' });
    expect(stateOf()).toMatchObject({ last: 'resting', startedAt: NOW - 4 * MIN, lastAt: NOW - 4 * MIN });
    insert('claude_events', { event_id: 'n2', event_type: 'Notification', notification_type: 'idle_prompt', session_id: 'a', timestamp: NOW - MIN, payload: '{}' });
    expect(stateOf()).toMatchObject({ last: 'resting', startedAt: NOW - 4 * MIN, lastAt: NOW - MIN });
  });
});
