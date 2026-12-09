/**
 * 세션 '토큰'(sessions.total_tokens) — 토큰 단일 출처와 같은 정의 (ux-clarity 결정1·D-23).
 *
 * 예전 버그(server hook/session.ts updateSessionTotalTokens): 훅 행마다 입력+출력을 더해 갔다.
 *  - 캐시 쓰기·읽기(비용의 대부분)가 빠졌다.
 *  - 병렬 도구 행이 같은 응답 usage 를 각자 더했고, prompt 행(직전 턴 값)도 더했다.
 *  - 프록시 실측이 있어도 쓰지 않았다.
 * 고친 정의(token-usage.ts 와 같음): 프록시를 거친 세션은 proxy_requests 합(캐시 포함), 아니면 훅 도구·응답 행을
 *  응답 id(없으면 usage 4값)로 묶은 합. 트리거(076)가 행이 바뀔 때마다 그 세션을 다시 계산한다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { createProxyRequest } from '../queries/proxy';
import { getTokenUsageTotals } from '../queries/request/token-usage';

let db: Database;
let seq = 0;
const sql076 = (): string =>
  readFileSync(join(import.meta.dir, '..', '..', 'migrations', '076-session-total-tokens-single-source.sql'), 'utf8');
const total = (id: string): number =>
  (db.query('SELECT total_tokens AS t FROM sessions WHERE id = ?').get(id) as { t: number }).t;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
  for (const id of ['hook', 'px', 'other']) createSession(db, { id, project_name: 'hub', started_at: 1 });
});
afterEach(() => db.close());

function hook(session: string, type: 'prompt' | 'tool_call' | 'response' | 'pre_tool', msg: string | null,
  u: { i: number; o: number; cc: number; cr: number }, id = `r-${++seq}`): string {
  createRequest(db, {
    id, session_id: session, timestamp: 1000 + seq, type: (type === 'pre_tool' ? 'tool_call' : type) as never,
    event_type: type === 'prompt' ? 'prompt' : type === 'tool_call' ? 'tool' : type === 'pre_tool' ? 'pre_tool' : 'assistant_response',
    tool_name: type === 'tool_call' || type === 'pre_tool' ? 'Bash' : undefined, api_request_id: msg,
    tokens_input: u.i, tokens_output: u.o, tokens_total: u.i + u.o,
    cache_creation_tokens: u.cc, cache_read_tokens: u.cr, duration_ms: 0,
  });
  return id;
}
function proxy(session: string, u: { i: number; o: number; cc: number; cr: number }): void {
  createProxyRequest(db, {
    id: `p-${++seq}`, timestamp: 1000 + seq, method: 'POST', path: '/v1/messages', status_code: 200, model: 'm',
    tokens_input: u.i, tokens_output: u.o, cache_creation_tokens: u.cc, cache_read_tokens: u.cr,
    session_id: session, api_request_id: `msg_p${seq}`,
  });
}

const U = { i: 3, o: 120, cc: 400, cr: 9000 };
const ONE = 3 + 120 + 400 + 9000;

describe('sessions.total_tokens — 단일 출처 정의', () => {
  it('프록시 없는 세션: 같은 응답의 병렬 도구·응답 행은 한 번, 캐시 포함, prompt 행 제외', () => {
    hook('hook', 'prompt', null, { i: 1184, o: 25, cc: 0, cr: 0 });
    hook('hook', 'tool_call', 'msg_a', U);
    hook('hook', 'tool_call', 'msg_a', U);
    hook('hook', 'response', 'msg_a', U);
    expect(total('hook')).toBe(ONE);
  });

  it('id 없는 옛 행은 같은 usage 4값이면 한 번', () => {
    hook('hook', 'tool_call', null, U);
    hook('hook', 'tool_call', null, U);
    hook('hook', 'tool_call', null, { ...U, cr: 9100 });
    expect(total('hook')).toBe(ONE + ONE + 100);
  });

  it('pre_tool(토큰 0) 행이 도구 행으로 바뀌면 그때 더한다', () => {
    const id = hook('hook', 'pre_tool', null, { i: 0, o: 0, cc: 0, cr: 0 });
    expect(total('hook')).toBe(0);
    db.run(`UPDATE requests SET event_type='tool', tokens_input=3, tokens_output=120, cache_creation_tokens=400,
      cache_read_tokens=9000, api_request_id='msg_m' WHERE id = ?`, [id]);
    expect(total('hook')).toBe(ONE);
  });

  it('프록시 기록이 생기면 프록시 실측 합(캐시 포함)으로 바뀌고 훅 행은 세지 않는다', () => {
    hook('px', 'tool_call', 'msg_a', U);
    proxy('px', { i: 1, o: 2, cc: 3, cr: 4 });
    expect(total('px')).toBe(10);
    proxy('px', { i: 10, o: 0, cc: 0, cr: 0 });
    hook('px', 'tool_call', 'msg_b', U);
    expect(total('px')).toBe(20);
  });

  it('다른 세션에 영향 없음', () => {
    hook('hook', 'tool_call', 'msg_a', U);
    expect(total('other')).toBe(0);
  });

  it('세션 합계의 합 = 대시보드 토큰(getTokenUsageTotals) — 같은 정의', () => {
    hook('hook', 'tool_call', 'msg_a', U);
    hook('hook', 'response', 'msg_a', U);
    hook('hook', 'tool_call', null, { ...U, o: 7 });
    hook('px', 'tool_call', 'msg_x', U);
    proxy('px', { i: 5, o: 6, cc: 7, cr: 8 });
    const sum = total('hook') + total('px') + total('other');
    expect(sum).toBe(getTokenUsageTotals(db).tokens_total);
  });
});

describe('트리거 비용 — 쓰기 1건이 그 세션 전체를 다시 센다', () => {
  it('응답 id 가 있는 훅 전용 세션 3,000행에서도 쓰기 1건이 20ms 안(실측 약 1ms)', () => {
    db.run('DROP TRIGGER trg_session_tokens_after_request_insert');
    const ins = db.prepare(`INSERT INTO requests (id, session_id, timestamp, type, event_type, tool_name, api_request_id,
      tokens_input, tokens_output, tokens_total, cache_read_tokens, cache_creation_tokens, duration_ms)
      VALUES (?, 'hook', ?, 'tool_call', 'tool', 'Bash', ?, 1, ?, 3, ?, 5, 0)`);
    db.transaction(() => { for (let i = 0; i < 3000; i++) ins.run(`s${i}`, i, `m${i >> 1}`, i, i); })();
    db.exec(sql076()); // 트리거를 다시 만들고 백필
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) ins.run(`n${i}`, 1e9 + i, `mn${i}`, 7, 1e6 + i);
    expect((performance.now() - t0) / 20).toBeLessThan(20);
    expect(total('hook')).toBeGreaterThan(0);
  });
});

describe('076 이주 — 기존 값 다시 계산', () => {
  const sql = sql076();

  it('예전 방식으로 쌓인 값을 단일 출처 값으로 고친다', () => {
    hook('hook', 'tool_call', 'msg_a', U);
    hook('hook', 'tool_call', 'msg_a', U);
    db.run(`UPDATE sessions SET total_tokens = 246 WHERE id = 'hook'`); // 예전: 입력+출력 2행
    db.exec(sql);
    expect(total('hook')).toBe(ONE);
  });

  it('보관(archive)된 행이 있는 훅 전용 세션은 건드리지 않는다 — Hot 행만으로는 작게 나온다', () => {
    hook('hook', 'tool_call', 'msg_a', U);
    db.run(`UPDATE sessions SET total_tokens = 999999 WHERE id = 'hook'`);
    db.run(`INSERT INTO archive_index (src_table, row_id, session_id, timestamp, type, archive_file)
            VALUES ('requests', 'old-1', 'hook', 1, 'tool_call', 'f.jsonl')`);
    db.exec(sql);
    expect(total('hook')).toBe(999999);
  });
});
