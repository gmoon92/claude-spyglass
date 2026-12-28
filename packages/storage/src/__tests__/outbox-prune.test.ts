/**
 * pruneFlushedOutbox — 그래프 반영이 끝났고 보존 기간 밖인 outbox 행만 지운다.
 */

import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { pruneFlushedOutbox } from '../queries/outbox-prune';

function seed(): Database {
  const db = new Database(':memory:');
  runMigrations(db);
  db.run('DELETE FROM kuzu_outbox'); // 마이그레이션 시드 트리거 영향 제거
  const ins = db.query("INSERT INTO kuzu_outbox (id, source, event_id, op, ts, attempts, dead) VALUES (?, 'requests', ?, 'insert', ?, 0, ?)");
  ins.run(1, 'e1', 1000, 0); // 반영됨 + 오래됨 → 삭제
  ins.run(2, 'e2', 1000, 1); // 반영됨 + 오래됨 + dead → 유지
  ins.run(3, 'e3', 9000, 0); // 반영됨 + 최근 → 유지
  ins.run(4, 'e4', 1000, 0); // 미반영(cursor 밖) + 오래됨 → 유지
  return db;
}
const ids = (db: Database) => (db.query('SELECT id FROM kuzu_outbox ORDER BY id').all() as Array<{ id: number }>).map((r) => r.id);

describe('pruneFlushedOutbox', () => {
  test('cursor 이하 + cutoff 이전 + dead 아님만 지운다', () => {
    const db = seed();
    expect(pruneFlushedOutbox(db, 3, 5000, 100)).toBe(1);
    expect(ids(db)).toEqual([2, 3, 4]);
  });

  test('cursor 를 모르면(0) 아무것도 지우지 않는다', () => {
    const db = seed();
    expect(pruneFlushedOutbox(db, 0, 5000, 100)).toBe(0);
    expect(ids(db)).toEqual([1, 2, 3, 4]);
  });
});

test('limit 개씩 오래된 것부터 지운다', () => {
  const db = new Database(':memory:');
  runMigrations(db);
  db.run('DELETE FROM kuzu_outbox');
  const ins = db.query("INSERT INTO kuzu_outbox (id, source, event_id, op, ts, attempts, dead) VALUES (?, 'requests', ?, 'insert', ?, 0, 0)");
  for (let i = 1; i <= 5; i++) ins.run(i, `e${i}`, i < 5 ? 1000 : 9000);
  expect(pruneFlushedOutbox(db, 5, 5000, 3)).toBe(3);
  expect(ids(db)).toEqual([4, 5]);
  expect(pruneFlushedOutbox(db, 5, 5000, 3)).toBe(1);
  expect(ids(db)).toEqual([5]);
});
