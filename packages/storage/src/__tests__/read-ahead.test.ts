/** 미리 읽기 — 표와 색인이 바뀌어도 만든 문장이 모두 돌고, 아무것도 바꾸지 않는다. */
import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createRequest, createSession } from '../index';
import { readRowsBefore } from '../queries/session/retention';

test('지금 스키마의 모든 색인으로 읽고, 값은 그대로다', () => {
  const db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 's', project_name: 'p', started_at: 1 });
  createRequest(db, { id: 'r', session_id: 's', timestamp: 1, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_use_id: 'u', payload: '{}', tokens_input: 1, tokens_output: 1, tokens_total: 2 });
  db.run('PRAGMA query_only = ON'); // 쓰면 던진다
  readRowsBefore(db, 2);
  expect(db.query('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n: 1 });
});
