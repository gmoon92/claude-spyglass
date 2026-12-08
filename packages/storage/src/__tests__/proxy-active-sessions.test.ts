/**
 * proxy-active-sessions — "지금 프록시를 쓰는 활성 Claude 세션" 집계(queries/proxy-active-sessions.ts) 계약.
 *
 * 쓰임: spyglass(데스크톱 앱 포함)를 끄기 전에 "프록시를 쓰는 활성 세션 N개가 끊깁니다" 경고.
 *
 * 단정:
 *  - 창(LIVE_STALE_THRESHOLD_MS) 안에 프록시 요청이 있고 SessionEnd 를 받지 않은 세션만 센다.
 *  - SessionEnd(ended_at)를 받은 세션, 창 밖 세션, 세션 id 없는 프록시 요청은 빠진다.
 *  - 훅 없이 프록시만 지나간 세션(sessions 행 없음)도 센다 — 서버를 끄면 똑같이 끊긴다.
 *  - 세션당 1건, 마지막 프록시 요청 시각 내림차순. 프로젝트 이름은 별칭이면 대표 이름.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { LIVE_STALE_THRESHOLD_MS } from '../queries/session';
import { getActiveProxySessions } from '../queries/proxy-active-sessions';

const NOW = 1_800_000_000_000;
let db: Database;
let seq = 0;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
});
afterEach(() => db.close());

function proxyReq(sessionId: string | null, ts: number): void {
  db.query('INSERT INTO proxy_requests (id, timestamp, method, path, session_id) VALUES (?, ?, ?, ?, ?)')
    .run(`p-${++seq}`, ts, 'POST', '/v1/messages', sessionId);
}
function session(id: string, project: string, endedAt: number | null = null): void {
  db.query('INSERT INTO sessions (id, project_name, started_at, ended_at) VALUES (?, ?, ?, ?)')
    .run(id, project, NOW - 3_600_000, endedAt);
}

describe('getActiveProxySessions', () => {
  it('창 안에 프록시 요청이 있고 끝나지 않은 세션만 센다', () => {
    session('live', 'hub');
    session('ended', 'hub', NOW - 60_000);
    session('old', 'hub');
    proxyReq('live', NOW - 5_000);
    proxyReq('live', NOW - 120_000);
    proxyReq('ended', NOW - 90_000);
    proxyReq('old', NOW - LIVE_STALE_THRESHOLD_MS - 1);
    proxyReq(null, NOW - 1_000);

    const r = getActiveProxySessions(db, NOW);
    expect(r.windowSeconds).toBe(LIVE_STALE_THRESHOLD_MS / 1000);
    expect(r.sessions).toEqual([{ session_id: 'live', project: 'hub', last_request_at: NOW - 5_000 }]);
  });

  it('훅 없이 프록시만 지나간 세션도 센다(project 는 null)', () => {
    proxyReq('proxy-only', NOW - 1_000);
    expect(getActiveProxySessions(db, NOW).sessions).toEqual([
      { session_id: 'proxy-only', project: null, last_request_at: NOW - 1_000 },
    ]);
  });

  it('마지막 요청 시각 내림차순, 세션당 1건', () => {
    session('a', 'p1');
    session('b', 'p2');
    proxyReq('a', NOW - 50_000);
    proxyReq('b', NOW - 10_000);
    proxyReq('a', NOW - 40_000);
    const ids = getActiveProxySessions(db, NOW).sessions.map((s: { session_id: string }) => s.session_id);
    expect(ids).toEqual(['b', 'a']);
  });

  it('프로젝트 별칭은 대표 이름으로 보인다', () => {
    session('w', 'hub-worktree');
    db.query('INSERT INTO project_aliases (alias, project_name, created_at) VALUES (?, ?, ?)').run('hub-worktree', 'hub', NOW);
    proxyReq('w', NOW - 1_000);
    expect(getActiveProxySessions(db, NOW).sessions[0].project).toBe('hub');
  });

  it('없으면 빈 목록', () => {
    expect(getActiveProxySessions(db, NOW).sessions).toEqual([]);
  });
});
