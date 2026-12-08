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
import { createProxyRequest } from '../queries/proxy';
import { getTokenUsageHourly, getTokenUsageTotals } from '../queries/request/token-usage';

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
function proxy(session: string | null, ts: number, u: { i: number; o: number; cr: number; cc: number }): void {
  createProxyRequest(db, {
    id: `p-${++seq}`, timestamp: ts, method: 'POST', path: '/v1/messages', status_code: 200,
    model: 'claude-opus-5-5', tokens_input: u.i, tokens_output: u.o, cache_read_tokens: u.cr,
    cache_creation_tokens: u.cc, session_id: session, api_request_id: `msg_p${seq}`,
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
  it('프록시 행이 있는 세션은 훅 행을 무시하고 프록시 값을 쓴다', () => {
    hook('proxied', 'tool_call', 1000, 'msg_x', { i: 9, o: 9, cr: 9, cc: 9 });
    proxy('proxied', 1000, { i: 10, o: 20, cr: 300, cc: 40 });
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
