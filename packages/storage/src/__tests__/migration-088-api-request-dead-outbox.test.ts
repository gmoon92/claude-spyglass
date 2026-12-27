/**
 * 088 — proxy_requests(api_request_id)·kuzu_outbox(dead = 1) 부분 색인.
 *
 * 격리 행이 하나도 없을 때 ANALYZE 를 돌리면 dead 색인 통계가 '0 0' 으로 남는다(087 이 지운 것과 같은 모양).
 * 플래너가 그 색인을 비었다고 보고 엉뚱한 조회에 고르지 않는지, 새 색인이 원래 조회의 계획을 빼앗지 않는지 고정한다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';

let db: Database;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  const proxy = db.prepare(`INSERT INTO proxy_requests (id, timestamp, method, path, session_id, api_request_id)
                            VALUES (?, ?, 'POST', '/v1/messages', ?, ?)`);
  const outbox = db.prepare(`INSERT INTO kuzu_outbox (source, event_id, op) VALUES ('requests', ?, 'insert')`);
  db.transaction(() => {
    for (let i = 0; i < 300; i++) {
      proxy.run(`p${i}`, i, `s${i % 10}`, `msg_${i}`);
      outbox.run(`e${i}`);
    }
  })();
});
afterEach(() => db.close());

const plan = (sql: string): string =>
  (db.query(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>).map((r) => r.detail).join(' | ');

const plans = () => ({
  outboxRead: plan('SELECT id, source, event_id, op, ts FROM kuzu_outbox WHERE id > 10 AND dead = 0 ORDER BY id ASC LIMIT 500'),
  deadCount: plan('SELECT COUNT(*) AS c FROM kuzu_outbox WHERE dead = 1'),
  latestProxy: plan("SELECT id FROM proxy_requests WHERE session_id = 's1' ORDER BY timestamp DESC LIMIT 1"),
  byApiRequest: plan("SELECT model FROM proxy_requests WHERE api_request_id = 'msg_7' LIMIT 1"),
});

function expectPlans(): void {
  const p = plans();
  expect(p.outboxRead).toMatch(/INTEGER PRIMARY KEY \(rowid>\?\)|idx_kuzu_outbox_live \(id>\?\)/);
  expect(p.outboxRead).not.toContain('TEMP B-TREE');
  expect(p.deadCount).toContain('idx_kuzu_outbox_dead');
  expect(p.latestProxy).toContain('idx_proxy_requests_session_id (session_id=?)');
  expect(p.latestProxy).not.toContain('TEMP B-TREE');
  expect(p.byApiRequest).toContain('idx_proxy_requests_api_request_id (api_request_id=?)');
}

describe('088 api_request_id·격리 행 색인', () => {
  it('통계가 없을 때 네 조회의 계획', () => {
    db.exec('DELETE FROM sqlite_stat1; ANALYZE sqlite_schema;');
    expectPlans();
  });

  it('격리 행 0건으로 ANALYZE 해 통계가 0 으로 남아도 계획이 같다', () => {
    db.exec('ANALYZE');
    expect(db.query("SELECT stat FROM sqlite_stat1 WHERE idx = 'idx_kuzu_outbox_dead'").get()).toEqual({ stat: '0 0' });
    expectPlans();
  });
});
