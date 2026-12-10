/**
 * getProxyRequestsBySession — 상한을 넘는 세션에서도 가장 최근 요청이 빠지지 않는다 (버그 H1)
 *
 * 세션 상세 [대화] 탭은 limit=500 으로 이 목록을 받는다. 오름차순으로 앞에서 500건을 자르면
 * 643건인 세션은 마지막 143건(가장 최근 대화)이 통째로 빠졌다. 상한이 걸리면 오래된 쪽을 버리고,
 * 돌려주는 순서는 그대로 오름차순이다(선택기 번호·최신 선택이 이 순서에 기댄다).
 */

import { describe, it, expect, beforeEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { getProxyRequestsBySession, countProxyRequestsBySession } from '@spyglass/storage';

function newDb(): Database {
  const db = new Database(':memory:');
  db.run(`
    CREATE TABLE proxy_requests (
      id TEXT PRIMARY KEY,
      session_id TEXT,
      timestamp INTEGER NOT NULL,
      model TEXT,
      tokens_input INTEGER DEFAULT 0,
      tokens_output INTEGER DEFAULT 0,
      cache_creation_tokens INTEGER DEFAULT 0,
      cache_read_tokens INTEGER DEFAULT 0,
      system_hash TEXT,
      system_byte_size INTEGER,
      stop_reason TEXT,
      api_request_id TEXT,
      payload BLOB,
      payload_manifest_algo TEXT,
      payload_manifest TEXT
    );
    -- 목록이 원본 읽기 가능 여부(payload_readable, 5.0.0 S4)를 보관 색인으로 판단한다(067 archive_index).
    CREATE TABLE archive_index (
      src_table TEXT NOT NULL, row_id TEXT NOT NULL, session_id TEXT, timestamp INTEGER NOT NULL,
      type TEXT, archive_file TEXT NOT NULL, PRIMARY KEY (src_table, row_id)
    );
  `);
  return db;
}

describe('getProxyRequestsBySession — 상한을 넘는 세션', () => {
  let db: Database;
  const base = 1_700_000_000_000;

  beforeEach(() => {
    db = newDb();
    const ins = db.prepare('INSERT INTO proxy_requests (id, session_id, timestamp) VALUES (?, ?, ?)');
    // 운영 조건 그대로: 한 세션 643건, 상한 500.
    for (let i = 1; i <= 643; i += 1) ins.run(`p${i}`, 's1', base + i * 1000);
    // 다른 세션 행은 섞이지 않는다.
    ins.run('other', 's2', base + 999_999);
  });

  it('가장 최근 요청이 목록에 들어 있다', () => {
    const rows = getProxyRequestsBySession(db, 's1', 500);
    expect(rows).toHaveLength(500);
    expect(rows.map((r) => r.id)).toContain('p643');
  });

  it('상한이 걸리면 오래된 쪽을 버리고 오름차순은 유지한다', () => {
    const rows = getProxyRequestsBySession(db, 's1', 500);
    expect(rows[0].id).toBe('p144');
    expect(rows[rows.length - 1].id).toBe('p643');
    for (let i = 1; i < rows.length; i += 1) {
      expect(rows[i].timestamp).toBeGreaterThan(rows[i - 1].timestamp);
    }
  });

  it('같은 시각 행은 id 순서로 일정하게 자른다', () => {
    const ins = db.prepare('INSERT INTO proxy_requests (id, session_id, timestamp) VALUES (?, ?, ?)');
    ins.run('q-b', 's3', base);
    ins.run('q-a', 's3', base);
    ins.run('q-c', 's3', base);
    expect(getProxyRequestsBySession(db, 's3', 2).map((r) => r.id)).toEqual(['q-b', 'q-c']);
  });

  it('상한 안이면 전부, 세션 전체 건수는 따로 센다', () => {
    expect(getProxyRequestsBySession(db, 's2', 500).map((r) => r.id)).toEqual(['other']);
    expect(countProxyRequestsBySession(db, 's1')).toBe(643);
    expect(countProxyRequestsBySession(db, 'none')).toBe(0);
  });
});
