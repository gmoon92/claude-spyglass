/**
 * 토큰 사용량 단일 출처(token-usage.ts) 테스트 (ux-clarity A6).
 *
 * 결정(사용자): 토큰은 프록시 실측(proxy_requests, API 호출 1건 = 1행) 기준, 기본 표시는 캐시 포함 전체.
 * 프록시를 거치지 않은 세션은 훅 행으로 추정하고 '추정' 표시를 붙인다.
 *
 * 재현한 버그(예전 상단 '토큰'·좌하단 24h 카드):
 *  - 병렬 도구 호출 행마다 같은 API 응답 usage 가 들어가 중복 합산(약 25%).
 *  - prompt 행 usage 는 그 프롬프트가 아니라 직전 턴 마지막 호출 값(이중 합산·오귀속).
 *  - 캐시 토큰 제외, 도구 행만 집계(요청 수 = 도구 호출 수).
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { setMetadata } from '../queries/metadata';
import { API_CALLS_COVERED_KEY, backfillApiCalls } from '../queries/usage/api-calls';
import { createProxyRequest } from '../queries/proxy';
import { getCacheUsageHourly, getSessionUsageWeights, getTokenUsageHourly, getTokenUsageTotals, getTopUsageSessions } from '../queries/request/token-usage';

const HOUR = 3_600_000;
let db: Database;
let seq = 0;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
  createSession(db, { id: 'proxied', project_name: 'hub', started_at: 1 });
  createSession(db, { id: 'hookonly', project_name: 'hub', started_at: 1 });
});
afterEach(() => db.close());

function hook(session: string, type: 'prompt' | 'tool_call' | 'response', ts: number, msg: string | null,
  u: { i: number; o: number; cr: number; cc: number }): void {
  createRequest(db, {
    id: `r-${++seq}`, session_id: session, timestamp: ts, type: type as never,
    event_type: type === 'prompt' ? 'prompt' : type === 'tool_call' ? 'tool' : 'assistant_response',
    tool_name: type === 'tool_call' ? 'Bash' : undefined, api_request_id: msg,
    tokens_input: u.i, tokens_output: u.o, tokens_total: u.i + u.o,
    cache_read_tokens: u.cr, cache_creation_tokens: u.cc, duration_ms: 0, tokens_confidence: 'high',
  });
}
function proxy(session: string | null, ts: number, u: { i: number; o: number; cr: number; cc: number }, msg?: string | null): void {
  createProxyRequest(db, {
    id: `p-${++seq}`, timestamp: ts, method: 'POST', path: '/v1/messages', status_code: 200,
    model: 'claude-opus-5-5', tokens_input: u.i, tokens_output: u.o, cache_read_tokens: u.cr,
    cache_creation_tokens: u.cc, session_id: session, api_request_id: msg === undefined ? `msg_p${seq}` : msg,
  });
}

describe('getTokenUsageTotals — 훅 추정(프록시 없는 세션)', () => {
  beforeEach(() => {
    const m1 = { i: 2, o: 255, cr: 35_372, cc: 22_457 };
    // 같은 API 응답(msg_1)이 병렬 도구 행 2개에 들어간다 → 한 번만 센다.
    hook('hookonly', 'tool_call', 1000, 'msg_1', m1);
    hook('hookonly', 'tool_call', 1001, 'msg_1', m1);
    hook('hookonly', 'response', 2000, 'msg_2', { i: 2, o: 100, cr: 58_000, cc: 100 });
    // prompt 행 usage 는 직전 턴 값 — 집계에서 뺀다.
    hook('hookonly', 'prompt', 3000, null, { i: 1184, o: 25, cr: 0, cc: 0 });
  });

  it('같은 api_request_id 는 한 번, prompt 행 제외, 캐시 포함 전체', () => {
    const t = getTokenUsageTotals(db);
    expect(t.requests).toBe(2);
    expect(t.tokens_input).toBe(4);
    expect(t.tokens_output).toBe(355);
    expect(t.cache_read_tokens).toBe(93_372);
    expect(t.cache_creation_tokens).toBe(22_557);
    expect(t.tokens_total).toBe(4 + 355 + 93_372 + 22_557);
  });

  it('프록시가 없으면 전부 추정으로 표시한다', () => {
    const t = getTokenUsageTotals(db);
    expect(t.estimated).toBe(true);
    expect(t.estimated_tokens).toBe(t.tokens_total);
  });
});

describe('getTokenUsageTotals — 프록시 실측 우선', () => {
  it('같은 응답의 프록시 행과 훅 행은 한 번만 세고 프록시 값을 쓴다', () => {
    hook('proxied', 'tool_call', 1000, 'msg_x', { i: 9, o: 9, cr: 9, cc: 9 });
    proxy('proxied', 1000, { i: 10, o: 20, cr: 300, cc: 40 }, 'msg_x');
    proxy('proxied', 1500, { i: 1, o: 2, cr: 3, cc: 4 });
    const t = getTokenUsageTotals(db);
    expect(t.requests).toBe(2);
    expect(t.tokens_total).toBe(370 + 10);
    expect(t.estimated).toBe(false);
    expect(t.estimated_tokens).toBe(0);
  });

  it('프록시 세션 + 훅 전용 세션이 섞이면 합치고, 훅 몫만 추정이다', () => {
    proxy('proxied', 1000, { i: 10, o: 20, cr: 300, cc: 40 });
    hook('hookonly', 'response', 1000, 'msg_h', { i: 1, o: 1, cr: 1, cc: 1 });
    const t = getTokenUsageTotals(db);
    expect(t.requests).toBe(2);
    expect(t.tokens_total).toBe(370 + 4);
    expect(t.estimated).toBe(true);
    expect(t.estimated_tokens).toBe(4);
  });

  it('기간 밖 행은 세지 않는다', () => {
    proxy('proxied', 1000, { i: 10, o: 0, cr: 0, cc: 0 });
    proxy('proxied', 9000, { i: 99, o: 0, cr: 0, cc: 0 });
    expect(getTokenUsageTotals(db, 0, 2000).tokens_total).toBe(10);
  });
});

describe('프록시를 도중에 켜거나 끈 세션 — 프록시를 거치지 않은 호출도 센다', () => {
  const a = { i: 1, o: 10, cr: 100, cc: 0 };
  const b = { i: 2, o: 20, cr: 200, cc: 0 };
  const c = { i: 3, o: 30, cr: 300, cc: 0 };
  const none = { i: 0, o: 0, cr: 0, cc: 0 };

  it('프록시를 켜기 전과 끈 뒤의 호출을 추정으로 더한다', () => {
    hook('proxied', 'tool_call', 1000, 'msg_before', a);
    proxy('proxied', 2000, b, 'msg_on');
    hook('proxied', 'tool_call', 2001, 'msg_on', b);
    hook('proxied', 'response', 3000, 'msg_after', c);
    for (const t of [getTokenUsageTotals(db), getTokenUsageTotals(db, 0, 5000)]) {
      expect([t.requests, t.tokens_total]).toEqual([3, 111 + 222 + 333]);
      expect([t.estimated_requests, t.estimated_tokens]).toEqual([2, 111 + 333]);
    }
    expect(getSessionUsageWeights(db, ['proxied']).get('proxied')).toBe(getTopUsageSessions(db)[0].weight);
    expect(getTopUsageSessions(db)[0].tokens).toBe(666);
  });

  it('번호가 다르면 네 값이 프록시와 같아도 다른 호출이다', () => {
    proxy('proxied', 1000, a, 'msg_1');
    hook('proxied', 'tool_call', 2000, 'msg_2', a);
    expect(getTokenUsageTotals(db).requests).toBe(2);
  });

  it('번호가 같으면 훅의 토큰이 답이 끝나기 전의 값이어도 프록시 값만 쓴다', () => {
    hook('proxied', 'tool_call', 1000, 'msg_1', { ...a, o: 1 });
    proxy('proxied', 1000, a, 'msg_1');
    const t = getTokenUsageTotals(db);
    expect([t.requests, t.tokens_total, t.estimated]).toEqual([1, 111, false]);
  });

  it('번호 없는 훅 행은 네 값이 프록시나 번호 있는 훅 행과 같으면 세지 않는다', () => {
    proxy('proxied', 1000, a, 'msg_1');
    hook('proxied', 'tool_call', 1001, null, a);
    hook('proxied', 'tool_call', 2000, 'msg_2', b);
    hook('proxied', 'tool_call', 2001, null, b);
    hook('proxied', 'tool_call', 3000, null, c);
    hook('proxied', 'tool_call', 3001, null, c);
    // 프록시와 번호가 같은 훅 행의 네 값(프록시와 다르다)을 가진 번호 없는 행도 그 응답의 것이다.
    hook('proxied', 'tool_call', 1002, 'msg_1', { ...a, o: 4 });
    hook('proxied', 'tool_call', 1003, null, { ...a, o: 4 });
    const t = getTokenUsageTotals(db);
    expect([t.requests, t.tokens_total]).toEqual([3, 666]);
  });

  it('프록시를 거친 세션의 토큰 0 인 훅 행은 세지 않는다', () => {
    proxy('proxied', 1000, a, 'msg_1');
    hook('proxied', 'tool_call', 1001, null, none);
    hook('proxied', 'response', 1002, 'synthetic', none);
    expect(getTokenUsageTotals(db).requests).toBe(1);
  });

  it('프록시 행이 기간 바로 밖에 있는 응답을 훅 행으로 다시 세지 않는다', () => {
    proxy('proxied', 999, a, 'msg_1');
    hook('proxied', 'tool_call', 1001, 'msg_1', a);
    proxy('proxied', 1500, b, 'msg_2');
    expect(getTokenUsageTotals(db, 1000, 2000).tokens_total).toBe(222);
    // 기간 안에 프록시 행이 하나도 없어도 같다.
    expect(getTokenUsageTotals(db, 1000, 1400).tokens_total).toBe(0);
  });

  it('이어 붙인 두 기간의 합이 전체와 같다 — 프록시 행과 훅 행이 경계의 양쪽에 있어도', () => {
    hook('proxied', 'tool_call', 500, 'msg_0', c);
    proxy('proxied', 999, a, 'msg_1');
    hook('proxied', 'tool_call', 1001, 'msg_1', { ...a, o: 1 });
    proxy('proxied', 1500, b, 'msg_2');
    hook('proxied', 'tool_call', 1800, 'msg_3', c);
    const all = getTokenUsageTotals(db).tokens_total;
    expect(all).toBe(111 + 222 + 333 + 333);
    expect(getTokenUsageTotals(db, 0, 1000).tokens_total + getTokenUsageTotals(db, 1001, 5000).tokens_total).toBe(all);
  });

  it('세션을 모르는 프록시 행과 번호가 같은 훅 행도 한 번만 센다', () => {
    proxy(null, 1000, a, 'msg_1');
    hook('proxied', 'tool_call', 1001, 'msg_1', a);
    expect(getTokenUsageTotals(db).requests).toBe(1);
  });
});

describe('getTokenUsageHourly — 시간 버킷', () => {
  it('시간별 토큰·호출 수와 추정 토큰을 나눠 돌려준다', () => {
    proxy('proxied', 10 * HOUR + 5, { i: 10, o: 20, cr: 300, cc: 40 });
    hook('hookonly', 'response', 11 * HOUR + 5, 'msg_h', { i: 1, o: 1, cr: 1, cc: 1 });
    hook('hookonly', 'tool_call', 11 * HOUR + 6, 'msg_h', { i: 1, o: 1, cr: 1, cc: 1 });
    const rows = getTokenUsageHourly(db, 10 * HOUR, 12 * HOUR);
    expect(rows).toEqual([
      { hour_ts: 10 * HOUR, tokens: 370, requests: 1, estimated_tokens: 0 },
      { hour_ts: 11 * HOUR, tokens: 4, requests: 1, estimated_tokens: 4 },
    ]);
  });
});

describe('getTokenUsageTotals — 응답 id 가 없는 옛 훅 행(프록시 없는 세션, 수정 전에 쌓인 데이터)', () => {
  const u = { i: 3, o: 120, cr: 9000, cc: 400 };
  const one = 3 + 120 + 9000 + 400;

  it('같은 응답 usage 를 가진 id 없는 병렬 도구 행은 한 번만 센다', () => {
    hook('hookonly', 'tool_call', 1000, null, u);
    hook('hookonly', 'tool_call', 1001, null, u);
    const t = getTokenUsageTotals(db);
    expect(t.requests).toBe(1);
    expect(t.tokens_total).toBe(one);
  });

  it('id 없는 도구 행과 같은 응답의 응답 행(id 있음)도 한 번만 센다', () => {
    hook('hookonly', 'tool_call', 1000, null, u);
    hook('hookonly', 'response', 1002, 'msg_x', u);
    expect(getTokenUsageTotals(db).requests).toBe(1);
  });

  it('id 가 서로 다른 응답은 usage 가 같아도 따로 센다', () => {
    hook('hookonly', 'tool_call', 1000, 'msg_a', u);
    hook('hookonly', 'tool_call', 2000, 'msg_b', u);
    expect(getTokenUsageTotals(db).requests).toBe(2);
  });

  it('usage 가 다르면 id 가 없어도 따로 세고, 토큰이 모두 0 인 행은 세지 않는다', () => {
    hook('hookonly', 'tool_call', 1000, null, u);
    hook('hookonly', 'tool_call', 2000, null, { ...u, cr: 9100 });
    hook('hookonly', 'tool_call', 3000, null, { i: 0, o: 0, cr: 0, cc: 0 });
    hook('hookonly', 'tool_call', 3001, null, { i: 0, o: 0, cr: 0, cc: 0 });
    expect(getTokenUsageTotals(db).requests).toBe(2);
  });

  it('다른 세션의 같은 usage 는 묶지 않는다', () => {
    createSession(db, { id: 'hookonly2', project_name: 'hub', started_at: 1 });
    hook('hookonly', 'tool_call', 1000, null, u);
    hook('hookonly2', 'tool_call', 1000, null, u);
    expect(getTokenUsageTotals(db).requests).toBe(2);
  });
});

describe('같은 화면의 여러 카드 — 기간을 나눠 물어도 값이 맞고 원본을 되풀이해 읽지 않는다', () => {
  const u = { i: 1, o: 10, cr: 100, cc: 0 };

  it('새 행이 들어오면 바로 반영한다', () => {
    const now = Date.now();
    hook('hookonly', 'tool_call', now - 1000, 'msg_1', u);
    expect(getTokenUsageTotals(db, now - HOUR, now + HOUR).requests).toBe(1);
    hook('hookonly', 'tool_call', now - 500, 'msg_2', { ...u, cr: 200 });
    expect(getTokenUsageTotals(db, now - HOUR, now + HOUR).requests).toBe(2);
    proxy('proxied', now - 100, u);
    expect(getTokenUsageTotals(db, now - HOUR, now + HOUR).requests).toBe(3);
  });

  it('이웃한 기간의 합이 전체와 같다', () => {
    const now = Date.now();
    hook('hookonly', 'tool_call', now - 30 * HOUR, 'msg_old', u);
    hook('hookonly', 'tool_call', now - 2 * HOUR, 'msg_new', { ...u, cr: 300 });
    const today = getTokenUsageTotals(db, now - 24 * HOUR, now);
    const yesterday = getTokenUsageTotals(db, now - 48 * HOUR, now - 24 * HOUR);
    const all = getTokenUsageTotals(db);
    expect([today.requests, yesterday.requests, all.requests]).toEqual([1, 1, 2]);
    expect(today.tokens_total).toBe(311);
    expect(yesterday.tokens_total).toBe(111);
  });

  it('같은 질문은 직전에 무엇을 물었든 답이 같다', () => {
    const now = Date.now();
    // 닷새 전·40시간 전에는 프록시를 거쳤고 최근 24시간에는 훅 기록만 있다. 24시간 경계에 걸친 응답 하나는 처음 찍힌 어제에만 든다.
    proxy('proxied', now - 120 * HOUR, u);
    proxy('hookonly', now - 40 * HOUR, u);
    hook('proxied', 'tool_call', now - 2 * HOUR, 'msg_a', { ...u, cr: 200 });
    hook('hookonly', 'tool_call', now - 3 * HOUR, 'msg_b', { ...u, cr: 300 });
    createSession(db, { id: 'edge', project_name: 'hub', started_at: 1 });
    hook('edge', 'tool_call', now - 25 * HOUR, 'msg_c', { ...u, cr: 400 });
    hook('edge', 'tool_call', now - 23 * HOUR, 'msg_c', { ...u, cr: 400 });
    const ASK: Record<string, () => number> = {
      all: () => getTokenUsageTotals(db).tokens_total,
      until: () => getTokenUsageTotals(db, undefined, now - 30 * HOUR).tokens_total,
      week: () => getTokenUsageTotals(db, now - 168 * HOUR, now).tokens_total,
      day: () => getTokenUsageTotals(db, now - 24 * HOUR, now).tokens_total,
      yesterday: () => getTokenUsageTotals(db, now - 48 * HOUR, now - 24 * HOUR).tokens_total,
    };
    /** 쓰기 하나를 끼워 다시 묻는다. */
    const alone = (name: string) => { db.run("UPDATE sessions SET started_at = started_at WHERE id = 'edge'"); return ASK[name](); };
    const expected = Object.fromEntries(Object.keys(ASK).map((name) => [name, alone(name)]));
    expect(expected).toMatchObject({ day: 211 + 311, yesterday: 111 + 411 });
    for (const first of Object.keys(ASK)) {
      for (const then of Object.keys(ASK)) {
        alone(first);
        expect(`${first} → ${then}: ${ASK[then]()}`).toBe(`${first} → ${then}: ${expected[then]}`);
      }
    }
  });

  it('성능: 1만 2천 행에서 대시보드 4번 호출(요약·24시간 오늘·어제·캐시)이 원본을 읽지 않는다. 표를 채우기 전에는 한 번만 읽는다', () => {
    const now = Date.now();
    const insert = db.prepare(`INSERT INTO requests (id, session_id, timestamp, type, event_type, tool_name,
      api_request_id, tokens_input, tokens_output, tokens_total, cache_read_tokens, cache_creation_tokens, duration_ms)
      VALUES (?, 'hookonly', ?, 'tool_call', 'tool', 'Bash', ?, 1, 10, 11, ?, 0, 0)`);
    // 넣는 속도는 측정 대상이 아니다 — 세션 토큰 트리거(이주 076)가 행마다 세션을 다시 세면 1만 행 시딩이 제곱으로
    // 느려지므로 시딩 동안만 뺀다. 트리거 비용 상한은 session-total-tokens.test.ts 가 따로 본다.
    db.run('DROP TRIGGER IF EXISTS trg_session_tokens_after_request_insert');
    db.transaction(() => {
      for (let n = 0; n < 12_000; n++) insert.run(`perf-${n}`, now - (n % 47) * HOUR - n, n % 3 === 0 ? null : `msg_${n >> 1}`, n);
    })();
    // 스캔 횟수 — requests 를 올리는 쿼리를 센다(시간 비교는 병렬 실행 부하에 흔들려 결정적 단정을 쓴다).
    let scans = 0;
    const query = db.query.bind(db);
    (db as unknown as { query: typeof db.query }).query = ((sql: string) => {
      if (/FROM requests INDEXED BY \S+\s+WHERE event_type IN/.test(sql)) scans++;
      return query(sql);
    }) as typeof db.query;

    const ask = () => {
      scans = 0;
      const t0 = performance.now();
      const read = [
        getTokenUsageTotals(db, now - 24 * HOUR, now),             // 요약(기본 24시간)
        getTokenUsageHourly(db, now - 24 * HOUR, now + 5),         // 24시간 카드 오늘
        getTokenUsageHourly(db, now - 48 * HOUR, now - 24 * HOUR), // 24시간 카드 어제
        getCacheUsageHourly(db, now - 24 * HOUR, now + 9),         // 캐시 카드
      ];
      expect(performance.now() - t0).toBeLessThan(2_000); // 실측 수십 ms(단독). 부하에서도 넘지 않을 상한.
      return { scans, read };
    };
    setMetadata(db, API_CALLS_COVERED_KEY, String(Number.MAX_SAFE_INTEGER));
    const source = ask();
    expect(source.scans).toBe(1);
    while (!backfillApiCalls(db, 5_000)) { /* 끝까지 채운다 */ }
    db.run('DELETE FROM recount_queue');
    expect(ask()).toEqual({ scans: 0, read: source.read });
  }, 30_000); // 행 넣기(트리거·색인)가 1초 남짓 걸린다
});

describe('표를 채우기 전 — 원본에서 센다', () => {
  beforeEach(() => setMetadata(db, API_CALLS_COVERED_KEY, String(Number.MAX_SAFE_INTEGER)));

  it('훅은 덮는 색인으로 읽는다', () => {
    const query = db.query.bind(db);
    const plans: string[] = [];
    db.query = ((sql: string) => {
      if (sql.includes('FROM requests INDEXED')) plans.push(...(query(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((row) => row.detail));
      return query(sql);
    }) as typeof db.query;
    getTokenUsageTotals(db);
    expect(plans.join('\n')).toContain('COVERING INDEX idx_requests_session_usage');
  });

  it('같은 번호의 훅 행끼리 값이 다르면 토큰이 가장 큰 행을 쓴다 — 채운 뒤와 같다', () => {
    hook('hookonly', 'response', 2000, 'same', { i: 7, o: 0, cr: 0, cc: 0 });
    hook('hookonly', 'response', 1000, 'same', { i: 8, o: 0, cr: 0, cc: 0 });
    hook('hookonly', 'response', 3000, 'same', { i: 6, o: 0, cr: 0, cc: 0 });
    expect(getTokenUsageTotals(db).tokens_input).toBe(8);
    expect(getTokenUsageTotals(db, 0, 1000).tokens_input).toBe(8);
    while (!backfillApiCalls(db)) { /* 끝까지 채운다 */ }
    expect(getTokenUsageTotals(db, 0, 1000).tokens_input).toBe(8);
  });
});
