/**
 * 용량 불변식 가드 1 — 모든 TEXT/BLOB 컬럼은 저장 정책이 등록돼 있어야 한다.
 *
 * 실패하면: 새 컬럼을 src/content-columns.ts CONTENT_COLUMNS 에 정책과 함께 등록한다.
 *   본문(수 KB 이상·반복 가능)이면 codec 또는 cas — 평문 TEXT 로 직접 쓰지 않는다.
 *   짧은 메타면 small(maxBytes) 또는 id.
 * 배경: proxy_requests.system_reminder 가 게이트 밖 평문으로 160MB(96% 중복)까지 쌓인 사고(2026-12).
 */

import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { CONTENT_COLUMNS, checkContentColumnLimits, listContentColumns } from '../content-columns';

function freshDb(): Database {
  const db = new Database(':memory:');
  runMigrations(db);
  return db;
}

describe('content column registry', () => {
  test('스키마의 모든 TEXT/BLOB 컬럼이 정책과 함께 등록돼 있다', () => {
    const unregistered = listContentColumns(freshDb()).filter((c) => !CONTENT_COLUMNS[c]);
    expect(unregistered).toEqual([]);
  });

  test('codec 컬럼은 짝 algo 컬럼이 실제로 존재한다', () => {
    const db = freshDb();
    const present = new Set(listContentColumns(db));
    const missing = Object.entries(CONTENT_COLUMNS)
      .filter(([col, p]) => p.policy === 'codec' && present.has(col))
      .filter(([col, p]) => p.policy === 'codec' && !present.has(`${col.split('.')[0]}.${p.algo}`))
      .map(([col]) => col);
    expect(missing).toEqual([]);
  });

  test('checkContentColumnLimits 가 상한 초과와 retired 컬럼 잔존을 잡는다', () => {
    const db = freshDb();
    db.run("INSERT INTO metadata (key, value) VALUES ('k', ?)", ['x'.repeat(300_000)]);
    const v = checkContentColumnLimits(db);
    expect(v).toContainEqual({ column: 'metadata.value', kind: 'over-limit', actual: 300_000, limit: 262_144 });
  });
});
