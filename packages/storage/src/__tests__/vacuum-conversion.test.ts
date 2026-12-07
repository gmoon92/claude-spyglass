/**
 * VACUUM 전략 회귀 가드 — auto_vacuum NONE DB 가 실제로 INCREMENTAL 로 전환되는가.
 *
 * 배경(2026-12-07): 운영 DB 가 마이그레이션 065 이후에도 계속 auto_vacuum=0(NONE)이었다.
 *  1) `PRAGMA auto_vacuum = INCREMENTAL` 은 같은 연결에서 VACUUM 직전에 해야 파일에 반영되는데,
 *     065 는 다른 연결에서 설정만 했다.
 *  2) NONE DB 는 freelist 가 임계(256MB) 미만이면 noop 이라 전환 VACUUM 이 영영 돌지 않았다.
 */

import { afterEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runVacuumMaintenance } from '../runtime/vacuum';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function fileDb(): { db: Database; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'spyglass-vacuum-'));
  dirs.push(dir);
  const path = join(dir, 'v.db');
  const db = new Database(path);
  db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, body TEXT)');
  const ins = db.query('INSERT INTO t (body) VALUES (?)');
  db.transaction(() => { for (let i = 0; i < 2000; i++) ins.run('x'.repeat(2000)); })();
  return { db, path };
}
const autoVacuum = (db: Database) => (db.query('PRAGMA auto_vacuum').get() as { auto_vacuum: number }).auto_vacuum;
const freelist = (db: Database) => (db.query('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count;

describe('runVacuumMaintenance', () => {
  test('다른 연결에서 PRAGMA 만 설정하면 전환되지 않는다(065 가 효과 없던 원인 고정)', () => {
    const { db, path } = fileDb();
    db.run('PRAGMA auto_vacuum = INCREMENTAL');
    db.close();
    const db2 = new Database(path);
    db2.run('VACUUM');
    expect(autoVacuum(db2)).toBe(0);
    db2.close();
  });

  test('NONE DB 는 freelist 가 작아도 1회 convert → INCREMENTAL', () => {
    const { db, path } = fileDb();
    expect(autoVacuum(db)).toBe(0);
    const r = runVacuumMaintenance(db, path);
    expect(r.action).toBe('convert');
    expect(autoVacuum(db)).toBe(2);
    db.close();
  });

  test('전환 뒤에는 incremental 로 삭제분을 돌려준다', () => {
    const { db, path } = fileDb();
    runVacuumMaintenance(db, path);
    db.run('DELETE FROM t WHERE id <= 1500'); // 연속 범위 — 페이지가 통째로 비어야 freelist 로 간다
    expect(freelist(db)).toBeGreaterThan(0);
    const r = runVacuumMaintenance(db, path);
    expect(r.action).toBe('incremental');
    expect(r.reclaimedBytes).toBeGreaterThan(0);
    expect(freelist(db)).toBe(0);
    db.close();
  });
});
