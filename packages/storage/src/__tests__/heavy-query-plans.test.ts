/**
 * 화면이 되풀이해 부르는 집계가 큰 테이블을 통째로 읽지 않는지 본다(서버가 한 스레드라 그동안 모든 세션이 멈춘다).
 *
 * 함수가 실제로 내는 SQL 을 가로채 EXPLAIN QUERY PLAN 으로 확인한다. 2.8GB 운영 사본에서 잰 값:
 *  - 실행 시간 P95·평균: 행마다 테이블을 다시 읽어 75·56ms → 부분 색인만 읽어 5·3ms
 *  - 도구별 통계·실행 시간(기간): 파일 캐시가 비면 7일에 2.3초·2.0초 → 좁은 사본(092)만 읽어 0.16초·0.07초
 *  - 컨텍스트 사용률: 모든 턴의 첫 프록시 행을 만들어 285ms → 세션마다 마지막 턴만 찾아 3ms
 *  - 메타 문서 사용량의 직접 호출: 시각 색인으로 요청 전체를 읽음 → slash_command 부분 색인
 * 파일 캐시가 빈 3GB 운영 사본에서 잰 값(행마다 본문을 디스크에서 찾는다):
 *  - 기간 토큰의 훅 행 14일: 시각 색인 → 본문 14.4초 → 091 덮는 색인만 읽어 0.07초
 *  - 라이브 세션 목록: 그 세션들의 모든 요청 4.8초 → 세션마다 최신 행 0.14초
 *  - 활성 프록시 세션: 프록시 세션 색인 전체 0.6초 → 최근 30분만 1ms
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getAvgPromptDurationMs, getP95DurationMs } from '../queries/request/aggregate-latency';
import { getToolStats } from '../queries/request/aggregate-tool';
import { getStripStats } from '../queries/request/aggregate-strip';
import { getSessionContextUsage } from '../queries/metrics/usage';
import { listMetaDocsWithUsage } from '../queries/meta-document';
import { getTokenUsageTotals } from '../queries/request/token-usage';
import { setMetadata } from '../queries/metadata';
import { API_CALLS_COVERED_KEY } from '../queries/usage/api-calls';
import { getActiveProxySessions } from '../queries/proxy-active-sessions';
import { listLiveSessions } from '../domain/session-status';
import { talkBasis } from '../queries/usage/context-basis';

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
  it('도구별 통계와 실행 시간은 좁은 사본에서 물은 기간만 읽는다', () => {
    for (const run of [getP95DurationMs, getAvgPromptDurationMs, getStripStats]) {
      expect(planOf((d) => run(d, 1), 'duration_ms > 0')).toBe('SEARCH tool_calls USING PRIMARY KEY (timestamp>?)');
    }
    expect(planOf((d) => getToolStats(d, 5, 1), 'call_count')).toContain('SEARCH tool_calls USING PRIMARY KEY (timestamp>?)');
  });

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

  it('기간 토큰은 호출 표의 시각 색인과 시간 합계만 읽는다', () => {
    const at = 1_800_000_000_000; // 정각이 아닌 시작
    expect(planOf((d) => getTokenUsageTotals(d, at, at + 1000), 'FROM api_calls WHERE ts >=')).toBe('SEARCH api_calls USING COVERING INDEX idx_api_calls_time (ts>? AND ts<?)');
    expect(planOf((d) => getTokenUsageTotals(d, at), 'FROM usage_by_session_hour')).toMatch(/^SEARCH usage_by_session_hour USING PRIMARY KEY \(hour>\? AND hour<\?\)$/);
  });

  it('표를 채우기 전 기간 토큰의 훅 행은 덮는 색인만 읽는다', () => {
    setMetadata(db, API_CALLS_COVERED_KEY, String(Number.MAX_SAFE_INTEGER));
    expect(planOf((d) => getTokenUsageTotals(d, 1), 'FROM requests')).toContain('SCAN requests USING COVERING INDEX idx_requests_session_usage');
  });

  it('표를 채우기 전 훅 응답이 프록시에 있는지는 번호 색인만으로 찾는다', () => {
    setMetadata(db, API_CALLS_COVERED_KEY, String(Number.MAX_SAFE_INTEGER));
    expect(planOf((d) => getTokenUsageTotals(d, 1), 'p.api_request_id')).toMatch(/SEARCH p USING COVERING INDEX idx_proxy_requests_api_request_id \(api_request_id=\?\)/);
  });

  it('라이브 세션 목록은 세션의 요청을 모두 잇지 않고 최신 행만 찾는다', () => {
    const plan = planOf((d) => listLiveSessions(d, 1), 'last_activity_at');
    expect(plan).toContain('CORRELATED SCALAR SUBQUERY');
    expect(plan).not.toContain('JOIN');
  });

  it('활성 프록시 세션은 최근 구간만 시각 색인으로 읽는다', () => {
    expect(planOf((d) => getActiveProxySessions(d, 1), 'last_request_at')).toMatch(/SEARCH p USING .*INDEX \S+ \(timestamp>\?\)/);
  });
});

describe('컨텍스트를 나눌 값', () => {
  const ask = (model: string) => (d: Database): void => void talkBasis(d, 's1').of({ at: 1, model, beta: null, version: '2.1.358', tokens: 1 });

  it('기준을 넘긴 적이 있는지는 좁은 표에서 그 대화의 행만 읽는다', () => {
    expect(planOf(ask('claude-opus-5-5'), 'FROM api_calls')).toBe('SEARCH api_calls USING PRIMARY KEY (session_id=?)');
  });

  it('모델의 한도가 기준이면 묻지 않는다', () => {
    expect(() => planOf(ask('claude-haiku-4-5'), 'FROM api_calls')).toThrow();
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
    const proxy = db.prepare(`INSERT INTO proxy_requests (id, timestamp, method, path, session_id, turn_id, anthropic_beta, client_user_agent)
                              VALUES (?, ?, 'POST', '/v1/messages', 's1', ?, ?, 'claude-cli/2.1.358 (external, cli)')`);
    proxy.run('p1', 11, 't1', 'old-turn');
    proxy.run('p3', 23, 't2', 'later');
    proxy.run('p2', 21, 't2', 'first');
    const rows = getSessionContextUsage(db).sort((x, y) => x.session_id.localeCompare(y.session_id));
    expect(rows).toEqual([
      { session_id: 's1', model: 'm', anthropic_beta: 'first', version: 'claude-cli/2.1.358 (external, cli)', at: 20, final_tokens: 200 },
      { session_id: 's2', model: 'm', anthropic_beta: null, version: null, at: 10, final_tokens: 300 },
    ]);
  });
});

describe('getTokenUsageTotals — 기간의 훅 행', () => {
  it('같은 응답이 여러 행이면 토큰이 가장 큰 행을 한 번 센다', () => {
    db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'p', 1), ('s2', 'p', 1)`);
    const req = db.prepare(`INSERT INTO requests (id, session_id, timestamp, type, event_type, api_request_id, tokens_input)
                            VALUES (?, ?, ?, 'tool_call', ?, ?, ?)`);
    req.run('late', 's1', 30, 'tool', 'm1', 1);
    req.run('early', 's1', 20, 'assistant_response', 'm1', 10);
    req.run('tie-z', 's2', 40, 'tool', 'm2', 100);
    req.run('tie-a', 's2', 40, 'tool', 'm2', 1000);
    req.run('running', 's2', 41, 'pre_tool', 'm3', 10000);
    req.run('old', 's2', 5, 'tool', 'm4', 100000);
    expect(getTokenUsageTotals(db, 10)).toMatchObject({ requests: 2, tokens_input: 1010 });
  });
});

describe('listLiveSessions — 고른 행', () => {
  it('마지막 활동은 진행 중 도구 행을 빼고 세고(Agent 는 센다), 시작이 같으면 id 순이다', () => {
    const now = 10_000_000;
    db.run(`INSERT INTO sessions (id, project_name, started_at, ended_at) VALUES ('b', 'p', 5, NULL), ('a', 'p', 5, NULL), ('c', 'p', 9, NULL),
            ('ended', 'p', 9, 10), ('stale', 'p', 9, NULL), ('running', 'p', 9, NULL)`);
    const req = db.prepare(`INSERT INTO requests (id, session_id, timestamp, type, event_type, tool_name) VALUES (?, ?, ?, 'tool_call', ?, ?)`);
    req.run('1', 'a', now - 30, 'tool', 'Read');
    req.run('2', 'a', now - 10, 'pre_tool', 'Read');
    req.run('3', 'b', now - 40, 'tool', 'Read');
    req.run('4', 'b', now - 20, 'pre_tool', 'Agent');
    req.run('5', 'c', now - 50, null, null);
    req.run('6', 'ended', now - 5, 'tool', 'Read');
    req.run('7', 'stale', 1, 'tool', 'Read');
    req.run('8', 'running', now - 5, 'pre_tool', 'Read');
    expect(listLiveSessions(db, now).map((s) => [s.id, s.last_activity_at, s.live_state])).toEqual([
      ['c', now - 50, 'live'], ['a', now - 30, 'live'], ['b', now - 20, 'live'],
    ]);
  });
});
