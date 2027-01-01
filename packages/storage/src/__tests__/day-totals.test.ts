/** 하루의 합계(day_totals, Migration 100) — 끝난 날만 세고, 늦게 온 기록은 다시 세고, 원본이 지워진 뒤에는 그대로인가. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { backfillDayTotals } from '../queries/day-totals';
import { deleteOldData } from '../queries/session/retention';
import { RECOUNT_KINDS } from '../queries/usage/recount-kinds';
import { drainRecountQueue } from '../queries/usage/recount-queue';
import { settleUsage } from '../queries/usage/settle';

const at = (day: number, hour: number): number => new Date(2026, 8, day, hour).getTime();
const key = (day: number): string => `2026-09-${String(day).padStart(2, '0')}`;
let db: Database;
let n = 0;

const session = (id: string, project: string, role: string | null = null) =>
  db.run('INSERT INTO sessions (id, project_name, started_at, hub_role) VALUES (?, ?, ?, ?)', [id, project, at(1, 0), role]);
const call = (s: string, ts: number, input: number, model = 'claude-opus-5-6') => db.run(
  `INSERT INTO proxy_requests (id, session_id, timestamp, method, path, model, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
   VALUES (?, ?, ?, 'POST', '/v1/messages', ?, ?, 0, 0, 0)`, [`p${n++}`, s, ts, model, input]);
const ask = (s: string, ts: number, origin = 'human') =>
  db.run("INSERT INTO requests (id, session_id, timestamp, type, prompt_origin) VALUES (?, ?, ?, 'prompt', ?)", [`q${n++}`, s, ts, origin]);
const edit = (s: string, ts: number, tool: string, path: string) =>
  db.run("INSERT INTO requests (id, session_id, timestamp, type, event_type, tool_name, tool_detail) VALUES (?, ?, ?, 'tool_call', 'tool', ?, ?)", [`t${n++}`, s, ts, tool, path]);
const event = (s: string, ts: number, type: string, payload: object = {}, task: string | null = null) =>
  db.run('INSERT INTO claude_events (event_id, event_type, session_id, timestamp, payload, task_id) VALUES (?, ?, ?, ?, ?, ?)', [`e${n++}`, type, s, ts, JSON.stringify(payload), task]);
/** 서버의 한 걸음(usage-sync.ts)처럼 시간 합계부터 채운다. */
const fill = (now: number) => {
  while (drainRecountQueue(db, RECOUNT_KINDS) > 0);
  while (!backfillDayTotals(db, now));
};
const row = (day: number, project = '') => db.query('SELECT * FROM day_totals WHERE day = ? AND project_name = ?').get(key(day), project) as Record<string, number | string | null> | null;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  session('a', '가나');
  session('w', '가나', 'worker');
  session('b', '다라');
});
afterEach(() => db.close());

describe('day_totals', () => {
  it('그날 전체와 프로젝트마다 한 줄이고, 내 것과 워커 것과 모르는 것을 가른다', () => {
    call('a', at(10, 9), 100);
    call('w', at(10, 10), 50, 'claude-haiku-5-5');
    call('b', at(10, 11), 30);
    call('gone', at(10, 12), 7);
    ask('a', at(10, 9));
    ask('a', at(10, 9), 'auto');
    ask('w', at(10, 10));
    fill(at(11, 1));
    expect(row(10)).toMatchObject({ weight: 187, weight_mine: 130, weight_worker: 50, talks: 4, talks_mine: 2, talks_worker: 1, asks_mine: 1 });
    expect(JSON.parse(row(10)!.models as string)).toEqual({ 'claude-opus-5-6': 137, 'claude-haiku-5-5': 50 });
    expect(row(10, '가나')).toMatchObject({ weight: 150, talks: 2, asks_mine: 1 });
    expect(row(10, '다라')).toMatchObject({ weight: 30, talks: 1, asks_mine: 0 });
  });

  it('파일은 겹치지 않게 세고 임시 폴더의 것은 뺀다', () => {
    call('a', at(10, 9), 1);
    edit('a', at(10, 9), 'Write', '/w/a.md');
    edit('a', at(10, 10), 'Edit', '/w/a.md');
    edit('b', at(10, 11), 'Edit', '/w/a.md');
    edit('b', at(10, 11), 'Edit', '/w/b.md');
    edit('a', at(10, 12), 'Write', '/tmp/x.py');
    fill(at(11, 1));
    expect(row(10)).toMatchObject({ files_made: 1, files_edited: 2 });
    expect(row(10, '가나')).toMatchObject({ files_made: 1, files_edited: 1 });
  });

  it('기록하기 전의 날은 모름이고, 기록이 시작된 뒤의 빈 날은 0 이다', () => {
    call('a', at(8, 9), 1);
    call('a', at(9, 9), 1);
    call('a', at(10, 9), 1);
    event('a', at(9, 9), 'TaskCompleted', {}, '1');
    event('a', at(9, 10), 'TaskCompleted', {}, '1');
    for (const m of [0, 1, 2, 3]) event('a', at(9, 11) + m * 1000, 'PostToolUseFailure', { tool_name: 'Bash', error: 'Exit code 2\nno' });
    for (const m of [0, 1, 2]) event('b', at(9, 12) + m * 1000, 'PostToolUseFailure', { tool_name: 'Bash', error: 'Exit code 2\nno' });
    fill(at(11, 1));
    expect(row(8)).toMatchObject({ weight: 1, tasks_done: null, failures: null, stuck: null, doc_calls: null, asks_mine: null });
    expect(row(9)).toMatchObject({ tasks_done: 1, failures: 7, stuck: 1 });
    expect(row(10)).toMatchObject({ tasks_done: 0, failures: 0, stuck: 0 });
  });

  it('오늘은 세지 않고, 이레 안의 날은 다음 날 다시 센다', () => {
    call('a', at(2, 9), 1);
    call('a', at(10, 9), 1);
    call('a', at(11, 9), 1);
    fill(at(11, 12));
    expect(row(11)).toBeNull();
    call('a', at(2, 10), 1);
    call('a', at(10, 10), 1);
    fill(at(11, 13));
    expect(row(10)).toMatchObject({ weight: 1 });
    fill(at(12, 1));
    expect(row(10)).toMatchObject({ weight: 2 });
    expect(row(2)).toMatchObject({ weight: 1 });
  });

  it('기록이 없는 날은 건너뛴다. 시계가 틀린 기록이 하나 섞여도 걸음은 기록이 있는 날만큼이다', () => {
    call('a', 9 * 3_600_000, 1);
    call('a', at(8, 9), 1);
    event('b', at(10, 9), 'TaskCompleted', {}, '1');
    while (drainRecountQueue(db, RECOUNT_KINDS) > 0);
    let steps = 1;
    while (!backfillDayTotals(db, at(12, 1)) && steps < 50) steps++;
    expect(steps).toBe(3);
    expect([row(8), row(9), row(10)]).toMatchObject([{ weight: 1 }, null, { tasks_done: 1, weight: 0 }]);
  });

  it('지우기 전에 밀린 날을 세고, 원본이 지워진 뒤에는 바뀌지 않는다', () => {
    call('a', at(10, 9), 5);
    ask('a', at(10, 9));
    edit('a', at(10, 9), 'Write', '/w/a.md');
    call('b', at(12, 9), 1);
    settleUsage(db);
    const before = [row(10), row(12)];
    expect(before[0]).toMatchObject({ weight: 5, asks_mine: 1, files_made: 1 });
    deleteOldData(db, at(12, 12));
    db.run("UPDATE metadata SET value = ? WHERE key = 'day_totals_at'", [`${key(13)}|`]);
    settleUsage(db);
    expect([row(10), row(12)]).toEqual(before);
  });
});
