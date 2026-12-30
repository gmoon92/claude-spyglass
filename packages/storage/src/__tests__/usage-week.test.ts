/**
 * 주간 요약의 사용량 — getUsageWeek.
 *
 *  - 하루 7개와 합은 홈 14일 막대(getUsageToday days)의 같은 날 값과 같다.
 *  - 한 주는 월요일 자정부터 일요일 끝까지다. 이번 주 기록은 들어가지 않는다.
 *  - 그 전주를 첫날부터 기록하지 않았으면 비교하지 않는다(null). 기록하던 중 쓰지 않은 주는 0 이다.
 *  - 많이 쓴 프로젝트는 이름을 바꾼 프로젝트를 하나로 합치고, 세션이 지워진 뒤에도 남은 이름으로 센다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createSession } from '../queries/session/write';
import { createProxyRequest } from '../queries/proxy';
import { upsertProjectAlias } from '../queries/project-alias';
import { getUsageToday } from '../queries/request/token-usage';
import { getUsageWeek } from '../queries/request/usage-week';
import { USAGE_RECOUNT } from '../queries/usage/api-calls';
import { drainRecountQueue } from '../queries/usage/recount-queue';

let db: Database;
let seq = 0;
/** 2026년 12월의 로컬 시각. 21일이 월요일이다. */
const at = (day: number, h = 12, m = 0, s = 0, ms = 0): number => new Date(2026, 11, day, h, m, s, ms).getTime();
const NOW = at(30, 9);

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
  for (const [id, project] of [['a', 'demo-app'], ['b', 'demo-old'], ['c', 'toy'], ['d', 'lab'], ['e', 'tiny']]) {
    createSession(db, { id, project_name: project, started_at: 1 });
  }
});
afterEach(() => db.close());

/** 출력 토큰 하나가 무게 5 다. */
function call(ts: number, output: number, session: string | null = 'a', cacheRead = 0): void {
  createProxyRequest(db, {
    id: `p-${++seq}`, timestamp: ts, method: 'POST', path: '/v1/messages', status_code: 200, model: 'claude-opus-5-5',
    tokens_input: 0, tokens_output: output, cache_read_tokens: cacheRead, cache_creation_tokens: 0, session_id: session, api_request_id: `msg_${seq}`,
  });
}
/** 저장한 호출을 시간 합계 표에 넣는다. */
const drain = (): void => { drainRecountQueue(db, [USAGE_RECOUNT]); };

describe('getUsageWeek', () => {
  it('하루 7개와 두 주의 합이 홈 14일 막대와 같고, 주의 경계 밖은 들어가지 않는다', () => {
    call(at(13, 23, 59, 59, 999), 1000); // 그 전전주
    call(at(14, 0), 7);
    call(at(20, 23, 59, 59, 999), 11);
    call(at(21, 0), 20, 'a', 3);
    call(at(23, 10, 30), 1, 'b', 9);
    call(at(27, 23, 59, 59, 999), 40, null);
    call(at(28, 0), 1000); // 이번 주
    drain();

    const week = getUsageWeek(db, NOW);
    const home = getUsageToday(db, week.to).days;
    expect(home).toHaveLength(14);
    expect(week.days).toEqual(home.slice(7));
    expect(week.weight).toBe(home.slice(7).reduce((n, d) => n + d.weight, 0));
    expect(week.prev_weight).toBe(home.slice(0, 7).reduce((n, d) => n + d.weight, 0));
    expect(week.tokens).toBe(73);
    expect(week.cache_read_tokens).toBe(12);
    expect(week.prev_weight).toBe(90);
  });

  it('그 전주 중간부터 기록했으면 비교하지 않고, 기록하던 중 쓰지 않은 주는 0 이다', () => {
    call(at(16), 5);
    call(at(22), 5);
    drain();
    expect(getUsageWeek(db, NOW).prev_weight).toBeNull();
    db.run('DELETE FROM usage_by_session_hour');
    db.run('DELETE FROM api_calls');
    call(at(10), 5);
    call(at(22), 5);
    drain();
    expect(getUsageWeek(db, NOW).prev_weight).toBe(0);
  });

  it('기록이 없으면 0 이고 막대 칸은 7개다', () => {
    const week = getUsageWeek(db, NOW);
    expect(week).toMatchObject({ weight: 0, tokens: 0, prev_weight: null, projects: [] });
    expect(week.days.map((d) => d.weight)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('많이 쓴 프로젝트 셋 — 이름을 바꾼 프로젝트는 합치고, 세션을 모르는 호출은 뺀다', () => {
    upsertProjectAlias(db, { alias: 'demo-old', project_name: 'demo-app' });
    call(at(21), 10, 'a');
    call(at(22), 10, 'b');
    call(at(22), 15, 'c');
    call(at(23), 12, 'd');
    call(at(23), 1, 'e');
    call(at(24), 500, null);
    drain();
    const { projects, weight } = getUsageWeek(db, NOW);
    expect(projects.map((p) => [p.project_name, p.weight])).toEqual([['demo-app', 100], ['toy', 75], ['lab', 60]]);
    expect(weight).toBe(5 * 548);
  });

  it('정리로 세션 행이 지워졌어도 합계에 남은 이름으로 센다', () => {
    call(at(21), 10, 'c');
    drain();
    db.run("UPDATE usage_by_session_hour SET project_name = 'toy' WHERE session_id = 'c'");
    db.run("DELETE FROM sessions WHERE id = 'c'");
    expect(getUsageWeek(db, NOW).projects.map((p) => p.project_name)).toEqual(['toy']);
  });
});
