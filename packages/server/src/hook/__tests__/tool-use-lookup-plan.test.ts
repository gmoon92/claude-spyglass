/**
 * 도구 호출 1건을 찾는 조회가 세션 전체를 읽지 않는지 본다.
 *
 * 배경: `session_id = ? AND tool_use_id = ?` 조회가 통계 없는 DB 에서 세션 색인을 골라, 훅마다 그 세션의 행을 모두
 *   읽었다(1만 행 세션에서 8ms, 여러 세션이 겹치면 1초 넘게).
 * 방법: 저장 함수가 실제로 내는 SQL 을 받아 EXPLAIN QUERY PLAN 으로 확인한다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { markToolUsesInterrupted, runMigrations } from '@spyglass/storage';
import { saveRequest } from '../persist';
import type { NormalizedHookPayload } from '../types';

const SESSION = 'session-plan';

describe('도구 호출 조회의 실행 계획', () => {
  let db: Database;

  beforeEach(() => {
    db = new Database(':memory:');
    runMigrations(db);
    db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES (?, 'p', 1)`, [SESSION]);
    const insert = db.prepare(`INSERT INTO requests (id, session_id, timestamp, type, event_type, tool_name, tool_use_id)
      VALUES (?, ?, ?, 'tool_call', ?, 'Skill', ?)`);
    db.transaction(() => {
      for (let i = 0; i < 500; i++) insert.run(`r${i}`, SESSION, i, i === 499 ? 'pre_tool' : 'tool', `tu_${i}`);
    })();
  });
  afterEach(() => db.close());

  /** run 이 내는 SQL 중 tool_use_id 로 requests 행을 찾는 것의 실행 계획 */
  function plansOf(run: () => void): string[] {
    const statements = new Set<string>();
    const { query, prepare } = db;
    const record = (sql: string) => { if (/session_id = \?\s+AND tool_use_id/.test(sql)) statements.add(sql); };
    db.query = ((sql: string) => { record(sql); return query.call(db, sql); }) as typeof db.query;
    db.prepare = ((sql: string) => { record(sql); return prepare.call(db, sql); }) as typeof db.prepare;
    try {
      run();
    } finally {
      db.query = query;
      db.prepare = prepare;
    }
    return [...statements].map((sql) => {
      const statement = db.query(`EXPLAIN QUERY PLAN ${sql}`);
      const params = new Array(statement.paramsCount).fill('x') as string[];
      return (statement.all(...params) as Array<{ detail: string }>).map((r) => r.detail).join('\n');
    });
  }

  function toolHook(eventType: 'pre_tool' | 'tool', toolUseId: string): NormalizedHookPayload {
    return {
      id: `new-${eventType}`, session_id: SESSION, project_name: 'p', timestamp: 1000, event_type: eventType,
      request_type: 'tool_call', tool_name: 'Skill', tokens_input: 0, tokens_output: 0, tokens_total: 0,
      source: 'claude-code-hook', payload: JSON.stringify({ tool_use_id: toolUseId }),
    };
  }

  for (const [name, prepareStats] of [
    ['통계가 없을 때', () => {}],
    ['ANALYZE 뒤', () => db.run('ANALYZE')],
  ] as const) {
    it(`${name} tool_use_id 색인으로 찾는다`, () => {
      prepareStats();
      const plans = [
        ...plansOf(() => saveRequest(db, toolHook('tool', 'tu_new'))), // pre_tool 찾기 + 이미 끝난 행 찾기
        ...plansOf(() => markToolUsesInterrupted(db, SESSION, ['tu_1', 'tu_2'])),
      ];
      expect(plans).toHaveLength(3);
      for (const plan of plans) expect(plan).toBe('SEARCH requests USING INDEX idx_requests_tool_use_id (tool_use_id=?)');
    });
  }

  it('같은 tool_use_id 라도 다른 세션의 행은 고르지 않는다', () => {
    db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('other', 'p', 1)`);
    expect(markToolUsesInterrupted(db, 'other', ['tu_1'])).toBe(0);
    expect(saveRequest(db, { ...toolHook('tool', 'tu_499'), session_id: 'other' })).toMatchObject({ saved: true, wasUpsert: false });
    expect(saveRequest(db, { ...toolHook('tool', 'tu_499'), id: 'same' })).toMatchObject({ wasUpsert: true, savedId: 'r499' });
  });
});
