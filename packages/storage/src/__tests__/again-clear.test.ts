/** 「최근 14일 재발 없음」이 된 날(queries/again/clear.ts) — 14일이 찬 그날에 서고, 뒤에 다시 나와도 남고, 쉬어서 안 나온 것에는 서지 않는다. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { clearMarks } from '../queries/again/clear';
import { putAway } from '../queries/now-away';
import { getDayDays, getDayHours } from '../queries/picture-day';
import { resolveProjectScope } from '../queries/project-scope';

const NOW = new Date(2026, 11, 30, 15).getTime();
/** n 일 전. */
const ago = (n: number, hour = 12): number => new Date(2026, 11, 30 - n, hour).getTime();
const day = (n: number): string => {
  const d = new Date(ago(n));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
let db: Database;

/** 날마다 다른 대화에서 한 번씩 나온 문제. */
const problem = (id: number, days: number[], kind = 'wall'): void => {
  db.run('INSERT INTO again_groups (id, kind, sort, key, tool, text, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, kind, kind === 'wall' ? 'wall' : null, `k${id}`, kind === 'wall' ? 'Bash' : null, `문제 ${id}`, ago(Math.max(...days)), ago(Math.min(...days))]);
  for (const d of days) db.run('INSERT INTO again_days (group_id, day, session_id, n) VALUES (?, ?, ?, 1)', [id, day(d), `s${d}`]);
};
const used = (days: number[]): void => days.forEach((d) => db.run(`INSERT INTO usage_by_session_hour
  (hour, session_id, model, estimated, calls, errors, streams, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens,
   response_ms_sum, response_ms_count, first_token_ms_sum, first_token_ms_count, cost_usd)
  VALUES (?, 's', 'm', 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)`, [ago(d)]));
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const month = () => clearMarks(db, ago(29, 0), NOW).map(({ id, at }) => [id, at]);

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

describe('clearMarks', () => {
  it('마지막으로 나온 날에서 14일째의 0시에 선다', () => {
    used(range(0, 40));
    problem(1, [18, 16, 14]);
    problem(2, [17, 15, 13]); // 열사흘째
    expect(clearMarks(db, ago(29, 0), NOW)).toEqual([{ kind: 'clear', at: ago(0, 0), problem: 'stuck', id: 'k1', name: '문제 1', tool: 'Bash', explain: null }]);
  });

  it('뒤에 다시 나와도 그날의 것은 남고, 14일이 차는 날에 나왔으면 서지 않는다', () => {
    used(range(0, 50));
    problem(1, [26, 25, 24, 2]);
    problem(2, [26, 25, 24, 10]);
    expect(month()).toEqual([['k1', ago(10, 0)]]);
  });

  it('반복된 적이 없거나, 그 14일에 쓴 날이 이레가 안 되면 서지 않는다', () => {
    problem(1, [16, 15, 14]);
    used(range(0, 5));
    expect(month()).toEqual([]);
    used([6]);
    expect(month()).toEqual([['k1', ago(0, 0)]]);
    problem(2, [15, 14]);
    expect(month()).toHaveLength(1);
  });

  it('내가 한 말은 이틀에 세 번부터다', () => {
    used(range(0, 20));
    problem(1, [15, 14], 'said');
    expect(month()).toEqual([]);
    db.run("UPDATE again_days SET n = 2 WHERE session_id = 's15'");
    expect(clearMarks(db, ago(0, 0), NOW)).toMatchObject([{ problem: 'said', name: '문제 1', tool: null }]);
  });

  it('치운 것과 다른 프로젝트의 것은 뺀다', () => {
    used(range(0, 20));
    problem(1, [16, 15, 14]);
    db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s14', '가나', 1), ('x', '다라', 1)");
    const of = (project: string): number => clearMarks(db, ago(29, 0), NOW, resolveProjectScope(db, project)).length;
    expect([of('가나'), of('다라')]).toEqual([1, 0]);
    putAway(db, { kind: 'wall', key: 'k1', at: NOW });
    expect(month()).toEqual([]);
  });

  it('하루와 한 주의 그림에 함께 온다', () => {
    used(range(0, 20));
    problem(1, [18, 17, 14]);
    problem(2, [20, 19, 17]);
    expect(getDayHours(db, NOW).marks).toMatchObject([{ kind: 'clear', id: 'k1' }]);
    expect(getDayDays(db, NOW, 'week').marks).toMatchObject([{ kind: 'clear', id: 'k2', at: ago(3, 0) }, { kind: 'clear', id: 'k1' }]);
  });
});
