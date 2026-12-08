/**
 * turns API — tool_calls·responses 행의 캐시 토큰 필드 회귀 테스트 (ux-clarity A5).
 *
 * 재현한 버그:
 *  - getTurnsBySession 은 prompt 에만 cache_read/creation 을 실었고 tool_calls·responses 에서는 뺐다.
 *    세션 화면(도넛·세션 로그 CACHE 열)은 prompt 값만 합산하게 되어, 첫 턴만 있는 세션은 캐시를
 *    많이 썼는데도 0% 로 보였다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { getTurnsBySession } from '../queries/request/turn';

let db: Database;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 's1', project_name: 'hub', started_at: 1 });
  const base = { session_id: 's1', turn_id: 't1', tokens_confidence: 'high' };
  createRequest(db, {
    ...base, id: 'p', timestamp: 1000, type: 'prompt' as never, event_type: 'prompt',
    tokens_input: 1176, tokens_output: 19, tokens_total: 1195, duration_ms: 0,
  });
  createRequest(db, {
    ...base, id: 'tc', timestamp: 2000, type: 'tool_call' as never, event_type: 'tool', tool_name: 'Bash',
    tokens_input: 2, tokens_output: 498, tokens_total: 500, duration_ms: 30,
    cache_read_tokens: 56_772, cache_creation_tokens: 1155,
  });
  createRequest(db, {
    ...base, id: 'rs', timestamp: 3000, type: 'response' as never, event_type: 'assistant_response',
    tokens_input: 2, tokens_output: 454, tokens_total: 456, duration_ms: 0,
    cache_read_tokens: 57_927, cache_creation_tokens: 400,
  });
});
afterEach(() => db.close());

describe('getTurnsBySession — 캐시 필드', () => {
  it('tool_calls 행에 cache_read/creation 을 싣는다', () => {
    const tc = getTurnsBySession(db, 's1')[0].tool_calls[0];
    expect(tc.cache_read_tokens).toBe(56_772);
    expect(tc.cache_creation_tokens).toBe(1155);
  });

  it('responses 행에 cache_read/creation 을 싣는다', () => {
    const rs = getTurnsBySession(db, 's1')[0].responses[0];
    expect(rs.cache_read_tokens).toBe(57_927);
    expect(rs.cache_creation_tokens).toBe(400);
  });
});
