/**
 * 화면이 되풀이해 부르는 집계가 큰 테이블을 통째로 읽지 않는지 본다(서버가 한 스레드라 그동안 모든 세션이 멈춘다).
 *
 * 함수가 실제로 내는 SQL 을 가로채 EXPLAIN QUERY PLAN 으로 확인한다. 2.8GB 운영 사본에서 잰 값:
 *  - 실행 시간 P95·평균: 행마다 테이블을 다시 읽어 75·56ms → 부분 색인만 읽어 5·3ms
 *  - 컨텍스트 사용률: 모든 턴의 첫 프록시 행을 만들어 285ms → 세션마다 마지막 턴만 찾아 3ms
 *  - 메타 문서 사용량의 직접 호출: 시각 색인으로 요청 전체를 읽음 → slash_command 부분 색인
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getAvgPromptDurationMs, getP95DurationMs } from '../queries/request/aggregate-latency';
import { getStripStats } from '../queries/request/aggregate-strip';
import { getSessionContextUsage } from '../queries/metrics/usage';
import { listMetaDocsWithUsage } from '../queries/meta-document';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

/** run 이 내는 SQL 중 needle 이 든 것의 실행 계획. */
function planOf(run: (d: Database) => void, needle: string): string {
  const plans: string[] = [];
  const spy = new Proxy(db, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop !== 'query') return typeof value === 'function' ? value.bind(target) : value;
      return (sql: string) => {
        const st = target.query(sql);
        if (!sql.includes(needle)) return st;
        return {
          all: (...p: never[]) => (plans.push(explain(sql, p)), st.all(...p)),
          get: (...p: never[]) => (plans.push(explain(sql, p)), st.get(...p)),
        };
      };
    },
  });
  run(spy);
  expect(plans).toHaveLength(1);
  return plans[0];
}

function explain(sql: string, params: never[]): string {
  return (db.query(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail: string }>).map((r) => r.detail).join('\n');
}

describe('되풀이 집계의 실행 계획', () => {
  it('전체 기간 실행 시간은 부분 색인만 읽는다', () => {
    for (const run of [getP95DurationMs, getAvgPromptDurationMs, getStripStats]) {
      expect(planOf((d) => run(d), 'duration_ms > 0')).toContain('idx_requests_tool_duration_partial');
    }
  });

  it('컨텍스트 사용률은 고른 턴의 프록시 행만 찾는다', () => {
    const plan = planOf((d) => getSessionContextUsage(d), 'proxy_requests');
    expect(plan).toMatch(/SEARCH p USING INDEX \S+ \(turn_id=\?/);
    expect(plan).not.toContain('MATERIALIZE');
  });

  it('메타 문서 사용량은 직접 호출을 slash_command 색인으로 찾는다', () => {
    expect(planOf((d) => listMetaDocsWithUsage(d), 'usage_raw')).toContain('idx_requests_slash');
  });
});

describe('getSessionContextUsage — 고른 행', () => {
  it('세션의 마지막 prompt 와 그 턴의 첫 프록시 헤더를 준다. 턴이 없으면 null', () => {
    const req = db.prepare(`INSERT INTO requests (id, session_id, timestamp, type, turn_id, model, tokens_input, tokens_confidence)
                            VALUES (?, ?, ?, 'prompt', ?, 'm', ?, 'high')`);
    db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'p', 1), ('s2', 'p', 1)`);
    req.run('a', 's1', 10, 't1', 100);
    req.run('b', 's1', 20, 't2', 200);
    req.run('c', 's2', 10, null, 300);
    const proxy = db.prepare(`INSERT INTO proxy_requests (id, timestamp, method, path, session_id, turn_id, anthropic_beta)
                              VALUES (?, ?, 'POST', '/v1/messages', 's1', ?, ?)`);
    proxy.run('p1', 11, 't1', 'old-turn');
    proxy.run('p3', 23, 't2', 'later');
    proxy.run('p2', 21, 't2', 'first');
    const rows = getSessionContextUsage(db).sort((x, y) => x.session_id.localeCompare(y.session_id));
    expect(rows).toEqual([
      { session_id: 's1', model: 'm', anthropic_beta: 'first', final_tokens: 200 },
      { session_id: 's2', model: 'm', anthropic_beta: null, final_tokens: 300 },
    ]);
  });
});
