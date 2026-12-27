/**
 * 세션 '토큰'(sessions.total_tokens) — 토큰 단일 출처와 같은 정의 (ux-clarity 결정1·D-23).
 *
 * 예전 버그(server hook/session.ts updateSessionTotalTokens): 훅 행마다 입력+출력을 더해 갔다.
 *  - 캐시 쓰기·읽기(비용의 대부분)가 빠졌다.
 *  - 병렬 도구 행이 같은 응답 usage 를 각자 더했고, prompt 행(직전 턴 값)도 더했다.
 *  - 프록시 실측이 있어도 쓰지 않았다.
 * 고친 정의(token-usage.ts 와 같음): proxy_requests 합(캐시 포함) + 프록시 기록이 없는 훅 응답(응답 id, 없으면 usage 4값으로
 *  묶는다)의 합. 트리거(093)가 바뀐 행의 몫만 더하고 뺀다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { createProxyRequest } from '../queries/proxy';
import { getTokenUsageTotals, getTopUsageSessions } from '../queries/request/token-usage';
import { deleteOldData } from '../queries/session/retention';
import { archiveOldData } from '../archive/migrate-to-archive';

let db: Database;
let seq = 0;
const SQL_093 = readFileSync(join(import.meta.dir, '..', '..', 'migrations', '093-session-tokens-unproxied.sql'), 'utf8');
/** 093 끝의 「이미 있는 세션」 문장 — 모든 세션을 처음부터 다시 센다. */
const RECOUNT_ALL = SQL_093.slice(SQL_093.lastIndexOf('UPDATE sessions SET total_tokens'));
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
function proxy(session: string, u: { i: number; o: number; cc: number; cr: number }, msg?: string): void {
  createProxyRequest(db, {
    id: `p-${++seq}`, timestamp: 1000 + seq, method: 'POST', path: '/v1/messages', status_code: 200, model: 'm',
    tokens_input: u.i, tokens_output: u.o, cache_creation_tokens: u.cc, cache_read_tokens: u.cr,
    session_id: session, api_request_id: msg ?? `msg_p${seq}`,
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

  it('같은 응답의 프록시 기록이 생기면 훅 값이 프록시 실측(캐시 포함)으로 바뀌고, 거치지 않은 응답은 그대로 더한다', () => {
    hook('px', 'tool_call', 'msg_a', U);
    proxy('px', { i: 1, o: 2, cc: 3, cr: 4 }, 'msg_a');
    expect(total('px')).toBe(10);
    proxy('px', { i: 10, o: 0, cc: 0, cr: 0 });
    hook('px', 'tool_call', 'msg_a', U);
    expect(total('px')).toBe(20);
    hook('px', 'tool_call', 'msg_b', U);
    expect(total('px')).toBe(20 + ONE);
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

describe('093 — 바뀐 행의 몫만 더하고 뺀 값', () => {
  /** 같은 씨앗이면 같은 수열. */
  function random(seed: number): (n: number) => number {
    let x = seed;
    return (n) => { x = (x * 48271) % 2147483647; return x % n; };
  }
  const totals = (): unknown[] => db.query('SELECT id, total_tokens AS t FROM sessions ORDER BY id').all();
  /** 처음부터 다시 센 값. 표는 그대로 둔다. */
  function recounted(): unknown[] {
    db.run('SAVEPOINT r');
    db.exec(RECOUNT_ALL);
    const out = totals();
    db.run('ROLLBACK TO r');
    db.run('RELEASE r');
    return out;
  }
  const HOOK = `INSERT INTO requests (id, session_id, timestamp, type, event_type, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
    VALUES (?, ?, ?, 'tool_call', ?, ?, ?, ?, ?, ?)`;
  const PROXY = `INSERT INTO proxy_requests (id, timestamp, method, path, session_id, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
    VALUES (?, ?, 'POST', '/v1/messages', ?, ?, ?, ?, ?, ?)`;

  for (const seed of [1, 7, 2026]) {
    it(`넣고 고치고 지우고 세션이 늦게 생겨도 처음부터 다시 센 값과 같다 (씨앗 ${seed})`, () => {
      const next = random(seed);
      // 값의 범위를 좁혀 네 값이 자주 겹치게 한다. NULL 과 0 도 섞는다.
      const tokens = (): Array<number | null> => [0, 0, 0, 0].map(() => (next(6) === 0 ? null : next(3)));
      const msg = (s: string): string | null => (next(5) < 2 ? null : `${s}_${next(15)}`);
      const event = (): string => ['tool', 'tool', 'assistant_response', 'pre_tool', 'prompt'][next(5)];
      const ids = { requests: [] as string[], proxy_requests: [] as string[] };
      db.run('PRAGMA foreign_keys = OFF');
      for (let i = 0; i < 500; i++) {
        if (i === 100) createSession(db, { id: 'late', project_name: 'hub', started_at: 1 });
        const s = ['hook', 'px', 'late'][next(3)];
        const op = next(10);
        const table = next(2) === 0 ? 'requests' : 'proxy_requests';
        const one = ids[table][next(Math.max(1, ids[table].length))] ?? '';
        if (op < 4) { db.run(HOOK, [`r${i}`, s, 1000 + i, event(), msg(s), ...tokens()]); ids.requests.push(`r${i}`); }
        else if (op < 6 && s !== 'hook') { db.run(PROXY, [`p${i}`, 1000 + i, s, msg(s), ...tokens()]); ids.proxy_requests.push(`p${i}`); }
        else if (op < 8) {
          db.run(`UPDATE requests SET event_type = ?, api_request_id = ?, tokens_input = ?, tokens_output = ?, cache_creation_tokens = ?, cache_read_tokens = ? WHERE id = ?`,
            [event(), msg(s), ...tokens(), ids.requests[next(Math.max(1, ids.requests.length))] ?? '']);
        } else if (op === 8) {
          // 한 문장으로 여러 행을 고친다(server proxy/backfill.ts).
          if (next(2) === 0) db.run(`UPDATE requests SET tokens_input = ?, tokens_output = ?, api_request_id = COALESCE(api_request_id, ?) WHERE session_id = ? AND timestamp > ?`, [next(3), next(3), msg(s), s, 990 + i]);
          else db.run('UPDATE proxy_requests SET api_request_id = ?, tokens_input = ? WHERE id = ?', [msg(s), next(3), one]);
        } else db.run(`DELETE FROM ${table} WHERE id = ?`, [one]);
        expect(`${i}: ${JSON.stringify(totals())}`).toBe(`${i}: ${JSON.stringify(recounted())}`);
      }
      deleteOldData(db, 1250);
      expect(totals()).toEqual(recounted());
      expect(total('px')).toBeGreaterThan(0);
    });
  }

  it('프록시를 켜고 끄기를 되풀이해도 세션마다 대시보드와 같다', () => {
    const next = random(3);
    for (let i = 0; i < 400; i++) {
      const s = ['hook', 'px', 'other'][next(3)];
      const u = { i: 1 + (i % 50), o: 2 + (i % 50), cc: 0, cr: i % 50 };
      const id = `${s}_${i % 50}`;
      if (s !== 'hook' && next(2) === 0) proxy(s, { ...u, o: u.o + next(2) }, id);
      hook(s, next(2) === 0 ? 'tool_call' : 'response', next(4) === 0 ? null : id, u);
    }
    const dashboard = getTopUsageSessions(db, {}, 100).map((x) => [x.session_id, x.tokens]).sort();
    expect(['hook', 'other', 'px'].map((id) => [id, total(id)])).toEqual(dashboard as never);
    expect(getTokenUsageTotals(db).estimated_tokens).toBeGreaterThan(0);
  });

  it('행을 보관 파일로 옮겨도 합계가 줄지 않는다(대시보드는 보관된 행도 센다)', () => {
    hook('hook', 'tool_call', 'msg_a', U);
    proxy('px', { i: 1, o: 2, cc: 3, cr: 4 }, 'msg_b');
    hook('px', 'tool_call', 'msg_c', U);
    const store = { appendDay: () => {} } as unknown as Parameters<typeof archiveOldData>[1]['store'];
    archiveOldData(db, { safeArchiveTs: 1_000_000, store });
    expect((db.query('SELECT COUNT(*) AS n FROM requests').get() as { n: number }).n).toBe(0);
    expect([total('hook'), total('px')]).toEqual([ONE, 10 + ONE]);
  });

  it('이미 쌓인 옛 값을 고치고, 두 번 돌려도 그대로다', () => {
    hook('px', 'tool_call', 'msg_before', U);
    proxy('px', { i: 5, o: 6, cc: 7, cr: 8 });
    db.run(`UPDATE sessions SET total_tokens = 26 WHERE id = 'px'`); // 예전: 프록시만
    for (let i = 0; i < 2; i++) {
      db.exec(SQL_093);
      expect(total('px')).toBe(ONE + 26);
    }
  });
});

describe('트리거 비용', () => {
  it('훅 전용 세션 3,000행에서도 쓰기 1건이 20ms 안', () => {
    db.run('DROP TRIGGER trg_session_tokens_after_request_insert');
    const ins = db.prepare(`INSERT INTO requests (id, session_id, timestamp, type, event_type, tool_name, api_request_id,
      tokens_input, tokens_output, tokens_total, cache_read_tokens, cache_creation_tokens, duration_ms)
      VALUES (?, 'hook', ?, 'tool_call', 'tool', 'Bash', ?, 1, ?, 3, ?, 5, 0)`);
    db.transaction(() => { for (let i = 0; i < 3000; i++) ins.run(`s${i}`, i, `m${i >> 1}`, i, i); })();
    db.exec(SQL_093); // 트리거를 다시 만들고 백필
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
