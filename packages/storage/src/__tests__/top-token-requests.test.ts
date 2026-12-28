/** 토큰 큰 요청 — 색인 순서로 훑는 길과 기간 색인으로 읽는 길이 같은 답을 준다. */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrations } from '../migrator';
import { getTopTokenRequests } from '../queries/request';
import { resolveProjectScope } from '../queries/project-scope';

let db: Database;
let sqls: string[];
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'p', 1), ('s2', 'q', 1)`);
  const ins = db.prepare(`INSERT INTO requests (id, session_id, timestamp, type, tokens_total) VALUES (?, ?, ?, 'tool_call', ?)`);
  // 옛 행일수록 토큰이 크다 — 최근 기간의 답은 색인 순서로 한참 뒤에 있다. 같은 토큰이 넷씩 있다.
  db.transaction(() => { for (let i = 0; i < 5_000; i++) ins.run(`r${i}`, i % 2 ? 's1' : 's2', i, 10_000 - Math.floor(i / 4)); })();
  sqls = [];
  let inside = false; // Bun 1.3 의 query 는 안에서 prepare 를 부른다 — 한 번만 센다
  for (const name of ['query', 'prepare'] as const) {
    const real = db[name].bind(db) as (sql: string) => unknown;
    db[name] = ((sql: string) => {
      if (!inside && sql.includes('tokens_total DESC')) sqls.push(sql);
      const outer = inside;
      inside = true;
      try { return real(sql); } finally { inside = outer; }
    }) as never;
  }
});
afterEach(() => db.close());

const ids = (...args: [number, string?, { fromTs?: number; toTs?: number }?, ReturnType<typeof resolveProjectScope>?]): string[] =>
  getTopTokenRequests(db, ...args).map((r) => r.id);
/** 정렬 규칙(토큰 큰 순, 같으면 최근 순)대로 원본에서 고른 답. */
const expected = (limit: number, keep: (i: number) => boolean): string[] =>
  Array.from({ length: 5_000 }, (_, i) => i).filter(keep)
    .sort((a, b) => Math.floor(a / 4) - Math.floor(b / 4) || b - a).slice(0, limit).map((i) => `r${i}`);

describe('getTopTokenRequests', () => {
  it('기간이 없거나 토큰 큰 행이 기간에 들면 토큰 색인만 훑는다', () => {
    expect(ids(3)).toEqual(expected(3, () => true));
    expect(ids(6, undefined, { fromTs: 1_001, toTs: 1_500 })).toEqual(expected(6, (i) => i >= 1_001 && i <= 1_500));
    expect(ids(3, undefined, { fromTs: 1_001 }, resolveProjectScope(db, 'p'))).toEqual(expected(3, (i) => i >= 1_001 && i % 2 === 1));
    expect(sqls.every((s) => s.includes('INDEXED BY idx_requests_tokens'))).toBe(true);
  });

  it('훑은 범위에 답이 없으면 기간 색인으로 읽는다. 범위 끝에 걸친 답도 온전하다', () => {
    expect(ids(3, undefined, { fromTs: 4_001 })).toEqual(expected(3, (i) => i >= 4_001));
    expect(ids(5, undefined, { fromTs: 1_997 })).toEqual(expected(5, (i) => i >= 1_997));
    expect(sqls.filter((s) => !s.includes('INDEXED BY'))).toHaveLength(2);
  });

  it('세션 하나는 그 세션의 행만 읽는다', () => {
    expect(ids(3, 's1')).toEqual(expected(3, (i) => i % 2 === 1));
    expect(sqls).toHaveLength(1);
    expect(sqls[0]).toContain('session_id = ?');
  });

  it('도중에 멈춘 뒤에도 그 연결이 다른 연결의 새 기록을 보고, WAL 도 비울 수 있다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'top-token-'));
    const path = join(dir, 'a.db');
    const writer = new Database(path);
    writer.run('PRAGMA journal_mode = WAL');
    runMigrations(writer);
    writer.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'p', 1)`);
    const add = (i: number) => writer.run(`INSERT INTO requests (id, session_id, timestamp, type, tokens_total) VALUES (?, 's1', ?, 'tool_call', ?)`, [`r${i}`, i, i]);
    for (let i = 1; i <= 50; i++) add(i);
    const reader = new Database(path, { readonly: true });
    try {
      expect(getTopTokenRequests(reader, 1).map((r) => r.id)).toEqual(['r50']);
      add(51);
      expect(reader.query('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n: 51 });
      expect(writer.query('PRAGMA wal_checkpoint(TRUNCATE)').get()).toMatchObject({ busy: 0 });
      expect(getTopTokenRequests(reader, 1).map((r) => r.id)).toEqual(['r51']);
    } finally {
      reader.close();
      writer.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('행이 limit 보다 적으면 있는 만큼 준다', () => {
    db.run('DELETE FROM requests WHERE timestamp >= 2');
    expect(ids(3)).toEqual(['r1', 'r0']);
    expect(sqls).toHaveLength(1);
  });
});
