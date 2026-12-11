/**
 * Migration 084 — 모델별 관측 최대 컨텍스트 식 색인 (5.1 C7 첫 로드)
 *
 * @description
 *   getObservedMaxContextForModel 이 실제로 내는 SQL 을 가로채 EXPLAIN QUERY PLAN 으로 본다.
 *   색인이 없으면 idx_proxy_requests_model 로 행마다 테이블을 다시 읽어(운영 사본 opus 2.2만 행 1.4초, 메인 스레드)
 *   덮는 색인(COVERING INDEX)이 아니다. 084 뒤에는 식 색인 하나로 끝나야 한다.
 *
 * @see packages/storage/migrations/084-model-context-index.sql
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getObservedMaxContextForModel } from '../queries/model-limits';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

/** 함수가 db.query 로 넘기는 SQL 을 그대로 잡는다(테스트가 SQL 을 따로 들고 있지 않게). */
function capturedSql(run: (d: Database) => void): string {
  const seen: string[] = [];
  const original = db.query.bind(db);
  const spy = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'query') return (sql: string) => (seen.push(sql), original(sql));
      return Reflect.get(target, prop, receiver);
    },
  });
  run(spy);
  expect(seen.length).toBe(1);
  return seen[0];
}

describe('migration 084 — 관측 최대 컨텍스트 식 색인', () => {
  it('색인이 생기고 재실행해도 하나다', () => {
    runMigrations(db);
    const rows = db.query(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_proxy_requests_model_context'`).all();
    expect(rows.length).toBe(1);
  });

  it('getObservedMaxContextForModel 쿼리가 식 색인만 읽는다(테이블을 다시 읽지 않음)', () => {
    const sql = capturedSql((d) => getObservedMaxContextForModel(d, 'claude-opus-5-5'));
    const plan = (db.query(`EXPLAIN QUERY PLAN ${sql}`).all('claude-opus-5-5') as Array<{ detail: string }>).map((r) => r.detail).join(' | ');
    expect(plan).toContain('COVERING INDEX idx_proxy_requests_model_context');
  });

  it('색인을 타도 값은 그 모델 요청의 최대 (입력 + 캐시 생성 + 캐시 읽기) 그대로다', () => {
    const ins = db.prepare(
      `INSERT INTO proxy_requests (id, timestamp, method, path, model, tokens_input, cache_creation_tokens, cache_read_tokens)
       VALUES (?, ?, 'POST', '/v1/messages', ?, ?, ?, ?)`,
    );
    ins.run('a', 1, 'claude-opus-5-5', 1000, null, 200_000);
    ins.run('b', 2, 'claude-opus-5-5', 10, 5, 300_000);
    ins.run('c', 3, 'claude-sonnet-5-5', 900_000, 0, 0);
    ins.run('d', 4, null, 999_999, 0, 0);
    expect(getObservedMaxContextForModel(db, 'claude-opus-5-5')).toBe(300_015);
    expect(getObservedMaxContextForModel(db, 'claude-sonnet-5-5')).toBe(900_000);
    expect(getObservedMaxContextForModel(db, 'unknown')).toBe(0);
  });
});
