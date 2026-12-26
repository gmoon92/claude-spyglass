/**
 * 087 — 빈 테이블에서 만든 플래너 통계('0 0')가 남지 않는다.
 *
 * 남으면 세션 하나의 토큰을 다시 셀 때 세션 색인 대신 idx_requests_api_request_id 로 모든 세션 행을 읽는다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runMigrations } from '../migrator';

let db: Database;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

const emptyStats = (): number =>
  (db.query("SELECT COUNT(*) AS c FROM sqlite_stat1 WHERE stat LIKE '0 %'").get() as { c: number }).c;

/** 세션 토큰 트리거(076)가 이벤트마다 돌리는 조건의 실행 계획. */
const sessionTokenPlan = (): string =>
  (db.query(`EXPLAIN QUERY PLAN
    SELECT MAX(COALESCE(r.tokens_input,0)) FROM requests r
     WHERE r.session_id = 's' AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
     GROUP BY r.api_request_id`).all() as Array<{ detail: string }>).map((x) => x.detail).join(' | ');

function applyFile(): void {
  db.exec(readFileSync(join(import.meta.dir, '..', '..', 'migrations', '087-drop-empty-planner-stats.sql'), 'utf8'));
}

describe('087 빈 플래너 통계 제거', () => {
  it('새 설치: 마이그레이션이 끝나면 빈 통계가 없고 세션 색인으로 찾는다', () => {
    expect(emptyStats()).toBe(0);
    expect(sessionTokenPlan()).toContain('session_id=?');
  });

  it('이미 빈 통계로 굳은 DB: 적용하면 같은 연결에서 바로 세션 색인으로 바뀐다', () => {
    db.exec("INSERT INTO sqlite_stat1(tbl, idx, stat) VALUES ('requests', 'idx_requests_api_request_id', '0 0'); ANALYZE sqlite_schema;");
    expect(sessionTokenPlan()).toContain('idx_requests_api_request_id');

    applyFile();

    expect(emptyStats()).toBe(0);
    expect(sessionTokenPlan()).toContain('session_id=?');
  });

  it('행이 있을 때 만든 통계는 지우지 않는다', () => {
    db.exec("INSERT INTO sqlite_stat1(tbl, idx, stat) VALUES ('requests', 'idx_requests_session', '1000 50 1')");
    applyFile();
    expect(db.query("SELECT stat FROM sqlite_stat1 WHERE idx = 'idx_requests_session'").get()).toEqual({ stat: '1000 50 1' });
  });

  it('통계 표가 없는 DB 에서도 실패하지 않는다', () => {
    db.exec('DROP TABLE sqlite_stat1');
    expect(applyFile).not.toThrow();
    expect(emptyStats()).toBe(0);
  });
});
