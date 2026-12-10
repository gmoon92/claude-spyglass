/**
 * collection-signals — 상태 API 의 수집 신호(queries/collection-signals.ts) 계약.
 *
 * 단정:
 *  - lastEventAt: 마지막 훅 이벤트(claude_events) 수신 시각. 없으면 null. (B1)
 *  - lastProxyRequestAt: 마지막 프록시 요청 시각. 없으면 null.
 *  - bypassedSessions: 창 안에 실제로 일한 훅 세션(UserPromptSubmit·Stop) 중 프록시 요청이 0건인 세션 수. (B2)
 *    SessionStart·SessionEnd 만 있는 빈 세션은 API 를 부르지 않았으므로 세지 않는다(운영 DB 실측: 오탐 3건이 모두 이 경우).
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getCollectionSignals, BYPASS_WINDOW_MS } from '../queries/collection-signals';

const NOW = 1_800_000_000_000;
let db: Database;
let seq = 0;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
});
afterEach(() => db.close());

function hook(sessionId: string, type: string, ts: number): void {
  db.query('INSERT INTO claude_events (event_id, event_type, session_id, timestamp) VALUES (?, ?, ?, ?)')
    .run(`e-${++seq}`, type, sessionId, ts);
}
function proxyReq(sessionId: string | null, ts: number): void {
  db.query('INSERT INTO proxy_requests (id, timestamp, method, path, session_id) VALUES (?, ?, ?, ?, ?)')
    .run(`p-${++seq}`, ts, 'POST', '/v1/messages', sessionId);
}

function request(ts: number): void {
  db.query("INSERT INTO requests (id, session_id, timestamp, type) VALUES (?, 's1', ?, 'tool_call')").run(`r-${++seq}`, ts);
}

describe('getCollectionSignals', () => {
  it('빈 DB 면 시각은 null, 미경유 0', () => {
    expect(getCollectionSignals(db, NOW)).toEqual({
      lastEventAt: null, lastProxyRequestAt: null, bypassedSessions: 0, windowSeconds: BYPASS_WINDOW_MS / 1000,
    });
  });

  it('마지막 훅 이벤트·프록시 요청 시각', () => {
    hook('a', 'SessionStart', NOW - 50_000);
    hook('a', 'UserPromptSubmit', NOW - 10_000);
    proxyReq('a', NOW - 9_000);
    proxyReq(null, NOW - 4_000);
    const r = getCollectionSignals(db, NOW);
    expect(r.lastEventAt).toBe(NOW - 10_000);
    expect(r.lastProxyRequestAt).toBe(NOW - 4_000);
  });

  // 재현(중간 대장 F07): Claude 세션이 이미 열린 채로 spyglass 를 켜면 첫 기록이 /collect(requests)로만 와서
  //   claude_events 가 비어 있다 — 첫 Stop 전까지 상단 줄이 '첫 기록 대기' 로 남았다. 수신은 두 표 중 늦은 쪽.
  it('claude_events 가 비고 requests 만 있어도 lastEventAt 은 requests 의 마지막 시각', () => {
    request(NOW - 20_000);
    request(NOW - 3_000);
    expect(getCollectionSignals(db, NOW).lastEventAt).toBe(NOW - 3_000);
  });

  it('둘 다 있으면 더 늦은 쪽', () => {
    hook('a', 'UserPromptSubmit', NOW - 10_000);
    request(NOW - 2_000);
    expect(getCollectionSignals(db, NOW).lastEventAt).toBe(NOW - 2_000);
    hook('a', 'Stop', NOW - 1_000);
    expect(getCollectionSignals(db, NOW).lastEventAt).toBe(NOW - 1_000);
  });

  it('일한 훅 세션 중 프록시 요청이 없는 세션만 센다', () => {
    hook('via-proxy', 'UserPromptSubmit', NOW - 60_000);
    proxyReq('via-proxy', NOW - 59_000);
    hook('bypass-1', 'UserPromptSubmit', NOW - 60_000);
    hook('bypass-1', 'Stop', NOW - 30_000);
    hook('bypass-2', 'Stop', NOW - 20_000);
    expect(getCollectionSignals(db, NOW).bypassedSessions).toBe(2);
  });

  it('빈 세션(SessionStart·SessionEnd 만)은 세지 않는다', () => {
    hook('empty', 'SessionStart', NOW - 60_000);
    hook('empty', 'SessionEnd', NOW - 30_000);
    expect(getCollectionSignals(db, NOW).bypassedSessions).toBe(0);
  });

  it('창 밖 세션은 세지 않는다', () => {
    hook('old', 'UserPromptSubmit', NOW - BYPASS_WINDOW_MS - 1);
    expect(getCollectionSignals(db, NOW).bypassedSessions).toBe(0);
  });

  it('창 기준은 24시간', () => {
    expect(BYPASS_WINDOW_MS).toBe(24 * 60 * 60 * 1000);
  });
});
