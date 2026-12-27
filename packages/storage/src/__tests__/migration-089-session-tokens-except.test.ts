/**
 * 089 — 세션 토큰 합계 트리거의 LEFT JOIN 을 EXCEPT 로 바꾼 것.
 *
 * 세 가지를 고정한다.
 *  - 값: 076 의 트리거를 단 DB 와 089 의 트리거를 단 DB 에 같은 쓰기를 하면, 쓰기마다 세션 합계가 같다.
 *  - 비용: 합계 식이 색인 없이 도는 조인을 쓰지 않는다. 예전 식은 세션 행 수의 제곱으로 느려졌다.
 *  - 이주: 두 번 실행해도 트리거가 그대로고, 저장된 합계를 바꾸지 않는다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runMigrations } from '../migrator';

const TRIGGERS = ['trg_session_tokens_after_request_insert', 'trg_session_tokens_after_request_update'] as const;
const migration = (file: string): string => readFileSync(join(import.meta.dir, '..', '..', 'migrations', file), 'utf8');
const SQL_089 = migration('089-session-tokens-except.sql');
const SQL_076 = migration('076-session-total-tokens-single-source.sql');

/** 076 파일에서 트리거 하나의 CREATE 문만 꺼낸다(백필은 뺀다). */
function trigger076(name: string): string {
  const start = SQL_076.indexOf(`CREATE TRIGGER ${name}`);
  return SQL_076.slice(start, SQL_076.indexOf('\nEND;', start) + '\nEND;'.length);
}

function useOldTriggers(db: Database): void {
  for (const name of TRIGGERS) {
    db.run(`DROP TRIGGER ${name}`);
    db.run(trigger076(name));
  }
}

const triggerSql = (db: Database, name: string): string =>
  (db.query("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(name) as { sql: string }).sql;
const total = (db: Database, session: string): number =>
  (db.query('SELECT total_tokens AS t FROM sessions WHERE id = ?').get(session) as { t: number }).t;

function open(): Database {
  const db = new Database(':memory:');
  runMigrations(db);
  // 093 이 트리거를 새로 만들었다 — 089 까지의 것으로 되돌려 견준다.
  const later = db.query("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_session_tokens_%'").all() as Array<{ name: string }>;
  for (const { name } of later) db.run(`DROP TRIGGER ${name}`);
  db.exec(SQL_076);
  db.exec(SQL_089);
  return db;
}

let db: Database;
beforeEach(() => { db = open(); });
afterEach(() => db.close());

describe('089 값 — 076 의 식과 같다', () => {
  /** 씨앗이 같으면 같은 수열. 실패하면 씨앗으로 다시 돌릴 수 있다. */
  function random(seed: number): (n: number) => number {
    let x = seed;
    return (n) => { x = (x * 48271) % 2147483647; return x % n; };
  }

  for (const seed of [1, 7, 2026]) {
    it(`무작위 삽입·수정 600번마다 합계가 같다 (씨앗 ${seed})`, () => {
      const old = open();
      useOldTriggers(old);
      const both = [old, db];
      const write = (sql: string, params: Array<string | number | null>): void => {
        for (const d of both) d.run(sql, params);
      };
      try {
        const sessions = ['hook', 'late-proxy', 'archived'];
        for (const id of sessions) write('INSERT INTO sessions (id, project_name, started_at) VALUES (?, ?, 1)', [id, 'p']);
        const next = random(seed);
        // 값의 범위를 좁혀 응답 id 있는 행과 없는 행의 usage 가 자주 겹치게 한다. NULL 과 0 도 섞는다.
        const tokens = (): Array<number | null> => [0, 0, 0, 0].map(() => (next(6) === 0 ? null : next(3)));
        const responseId = (): string | null => (next(5) < 2 ? null : `msg_${next(40)}`);
        const eventType = (): string => ['tool', 'tool', 'assistant_response', 'pre_tool', 'prompt'][next(5)];
        const rows: Record<string, string[]> = { hook: [], 'late-proxy': [], archived: [] };
        const seen = new Set<number>();

        for (let i = 0; i < 600; i++) {
          const session = sessions[next(3)];
          if (i === 300) {
            write(`INSERT INTO archive_index (src_table, row_id, session_id, timestamp, type, archive_file)
                   VALUES ('requests', 'gone', 'archived', 1, 'tool_call', 'f.jsonl')`, []);
          }
          if (i > 400 && session === 'late-proxy' && next(4) === 0) {
            write(`INSERT INTO proxy_requests (id, timestamp, method, path, session_id, tokens_input, tokens_output)
                   VALUES (?, ?, 'POST', '/v1/messages', ?, ?, ?)`, [`p${i}`, i, session, next(9), next(9)]);
          } else if (rows[session].length > 0 && next(2) === 0) {
            const id = rows[session][next(rows[session].length)];
            write(`UPDATE requests SET event_type = ?, api_request_id = ?, tokens_input = ?, tokens_output = ?,
                   cache_creation_tokens = ?, cache_read_tokens = ? WHERE id = ?`, [eventType(), responseId(), ...tokens(), id]);
          } else {
            const id = `r${i}`;
            rows[session].push(id);
            write(`INSERT INTO requests (id, session_id, timestamp, type, event_type, api_request_id,
                   tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
                   VALUES (?, ?, ?, 'tool_call', ?, ?, ?, ?, ?, ?)`, [id, session, i, eventType(), responseId(), ...tokens()]);
          }
          const expected = sessions.map((s) => total(old, s));
          expect({ i, totals: sessions.map((s) => total(db, s)) }).toEqual({ i, totals: expected });
          seen.add(expected[0]);
        }
        expect(seen.size).toBeGreaterThan(50); // 합계가 실제로 계속 바뀌었는지
      } finally {
        old.close();
      }
    });
  }

  it('응답 id 없는 행끼리는 한 번만, id 있는 행과 usage 가 같으면 세지 않는다', () => {
    db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s', 'p', 1)");
    const add = (id: string, responseId: string | null, input: number): void => {
      db.run(`INSERT INTO requests (id, session_id, timestamp, type, event_type, api_request_id, tokens_input)
              VALUES (?, 's', 1, 'tool_call', 'tool', ?, ?)`, [id, responseId, input]);
    };
    add('a', 'msg_1', 100);
    add('b', null, 100);
    add('c', null, 30);
    add('d', null, 30);
    expect(total(db, 's')).toBe(130);
  });
});

describe('089 비용 — 색인 없는 조인이 없다', () => {
  /** 트리거의 합계 식을 떼어 실행 계획을 본다. EXPLAIN 은 트리거 안을 보여 주지 않는다. */
  function totalPlan(sql: string): string[] {
    const body = /SET total_tokens = (\([\s\S]*\))\s*WHERE id = NEW\.session_id/.exec(sql);
    if (!body) throw new Error('트리거에서 합계 식을 찾지 못했다');
    return (db.query(`EXPLAIN QUERY PLAN SELECT ${body[1].replaceAll('NEW.session_id', "'s1'")}`).all() as Array<{ detail: string }>)
      .map((r) => r.detail);
  }
  /** 테이블이나 중간 결과를 조인 안에서 통째로 훑는 줄. 맨 바깥의 부분 질의·상수 훑기는 한 번뿐이라 뺀다. */
  const badScans = (plan: string[]): string[] =>
    plan.filter((d) => /JOIN/.test(d) || (/^SCAN /.test(d) && !/^SCAN (CONSTANT ROW|\(subquery-\d+\))$/.test(d)));

  beforeEach(() => {
    db.transaction(() => {
      for (let s = 0; s < 10; s++) db.run("INSERT INTO sessions (id, project_name, started_at) VALUES (?, 'p', 1)", [`s${s}`]);
      const insert = db.prepare(`INSERT INTO requests (id, session_id, timestamp, type, event_type, api_request_id, tokens_input)
                                 VALUES (?, ?, ?, 'tool_call', 'tool', ?, ?)`);
      for (let i = 0; i < 400; i++) insert.run(`r${i}`, `s${i % 10}`, i, i % 3 ? `msg_${i}` : null, i);
    })();
  });

  for (const [name, stats] of [
    ['통계가 없을 때', 'DELETE FROM sqlite_stat1; ANALYZE sqlite_schema;'],
    ['ANALYZE 한 뒤', 'ANALYZE'],
  ] as const) {
    it(`${name} 두 트리거 모두 세션 색인만 쓴다`, () => {
      db.exec(stats);
      for (const trigger of TRIGGERS) {
        const plan = totalPlan(triggerSql(db, trigger));
        expect(badScans(plan)).toEqual([]);
        expect(plan.filter((d) => /^SEARCH r /.test(d)).length).toBe(3);
      }
    });
  }

  it('이 검사는 076 의 식을 잡아낸다', () => {
    db.exec('DELETE FROM sqlite_stat1; ANALYZE sqlite_schema;');
    expect(badScans(totalPlan(trigger076(TRIGGERS[0]))).length).toBeGreaterThan(0);
  });
});

describe('089 이주', () => {
  it('두 번 더 실행해도 트리거가 같고, 저장된 합계를 다시 계산하지 않는다', () => {
    db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s', 'p', 1)");
    db.run("INSERT INTO requests (id, session_id, timestamp, type, event_type, tokens_input) VALUES ('a', 's', 1, 'tool_call', 'tool', 5)");
    db.run("UPDATE sessions SET total_tokens = 777 WHERE id = 's'");
    const names = (): string[] => (db.query(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
    const before = { names: names(), sql: TRIGGERS.map((t) => triggerSql(db, t)) };
    db.exec(SQL_089);
    db.exec(SQL_089);
    expect({ names: names(), sql: TRIGGERS.map((t) => triggerSql(db, t)) }).toEqual(before);
    expect(total(db, 's')).toBe(777);
    db.run("UPDATE requests SET tokens_input = 6 WHERE id = 'a'");
    expect(total(db, 's')).toBe(6);
  });
});
