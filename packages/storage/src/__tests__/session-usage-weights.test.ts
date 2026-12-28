/**
 * getSessionUsageWeights — 넘긴 세션만 읽어도 기록 전체를 훑은 값(getTopUsageSessions)과 같다. 091 덮는 색인을 쓴다.
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrations } from '../migrator';
import { FileArchiveStore, getArchiveDir } from '../archive';
import { archiveOldData } from '../archive/migrate-to-archive';
import { createProxyRequest } from '../queries/proxy';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { setMetadata } from '../queries/metadata';
import { API_CALLS_COVERED_KEY } from '../queries/usage/api-calls';
import { getSessionUsageWeights, getTopUsageSessions } from '../queries/request/token-usage';

type Usage = [input: number, output: number, cacheCreation: number, cacheRead: number];
let dir: string;
let db: Database;
let seq = 0;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-weights-'));
  db = new Database(join(dir, 'test.db'));
  runMigrations(db);
  seq = 0;
  for (const id of ['proxy', 'hook', 'both', 'none', 'other']) createSession(db, { id, project_name: 'hub', started_at: 1 });
  proxy('proxy', 1000, [10, 2, 4, 15]);
  proxy('proxy', 1100, [3, 1, 0, 7]);
  // 같은 응답이 두 행에 찍히면 토큰이 가장 큰 행만, id 없는 옛 행은 같은 usage 를 한 번만 센다. 프롬프트·진행 중 행은 뺀다.
  hook('hook', 2000, 'tool', 'msg_1', [7, 0, 0, 0]);
  hook('hook', 1500, 'assistant_response', 'msg_1', [80, 0, 0, 0]);
  hook('hook', 2100, 'tool', null, [5, 5, 1, 1]);
  hook('hook', 2200, 'tool', null, [5, 5, 1, 1]);
  hook('hook', 2300, 'prompt', null, [900, 0, 0, 0]);
  hook('hook', 2400, 'pre_tool', null, [900, 0, 0, 0]);
  // 프록시를 켜기 전의 호출(msg_2)이 있는 세션.
  proxy('both', 3000, [20, 0, 0, 0]);
  hook('both', 3001, 'tool', 'msg_2', [500, 0, 0, 0]);
  hook('none', 4000, 'prompt', null, [900, 0, 0, 0]);
  hook('other', 5000, 'tool', 'msg_1', [11, 0, 0, 0]);
  proxy(null, 6000, [700, 0, 0, 0]);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function hook(session: string, ts: number, event: string, msg: string | null, [i, o, cc, cr]: Usage): void {
  createRequest(db, {
    id: `r${++seq}`, session_id: session, timestamp: ts, type: event === 'prompt' ? 'prompt' : 'tool_call', event_type: event,
    api_request_id: msg, tokens_input: i, tokens_output: o, tokens_total: i + o,
    cache_creation_tokens: cc, cache_read_tokens: cr, duration_ms: 0,
  });
}
function proxy(session: string | null, ts: number, [i, o, cc, cr]: Usage): void {
  createProxyRequest(db, {
    id: `p${++seq}`, timestamp: ts, method: 'POST', path: '/v1/messages', status_code: 200, model: 'claude-opus-5-5',
    tokens_input: i, tokens_output: o, cache_creation_tokens: cc, cache_read_tokens: cr, session_id: session,
  });
}

/** 표를 채우기 전으로 — 원본에서 센다(source-calls.ts). */
const fromSource = (): void => setMetadata(db, API_CALLS_COVERED_KEY, String(Number.MAX_SAFE_INTEGER));
const IDS = ['proxy', 'hook', 'both', 'none'];
/** 기록 전체를 한 번 훑는 쪽의 값 — 홈 「비싼 세션」. 무게가 0 인 세션은 거기에 없다. */
const fromFullScan = (): Map<string, number> => {
  const all = new Map(getTopUsageSessions(db, {}, 100).map((s) => [s.session_id, s.weight]));
  return new Map(IDS.map((id) => [id, all.get(id) ?? 0]));
};

describe('getSessionUsageWeights', () => {
  it('프록시만·훅만·둘 다·둘 다 없는 세션의 값이 전체를 훑은 값과 같다', () => {
    const weights = getSessionUsageWeights(db, IDS);
    expect(weights).toEqual(fromFullScan());
    expect(weights.get('hook')).toBe(111.4); // 80 + (5 + 5×5 + 1.25 + 0.1) — 겹친 7 과 두 번째 옛 행은 세지 않는다
    expect(weights.get('both')).toBe(520);
    expect(weights.get('none')).toBe(0);
  });

  it('한 세션씩 물어도 같고, 모르는 세션은 0, 빈 목록은 빈 값이다', () => {
    const all = fromFullScan();
    for (const id of IDS) expect(getSessionUsageWeights(db, [id])).toEqual(new Map([[id, all.get(id)!]]));
    expect(getSessionUsageWeights(db, ['없는 세션'])).toEqual(new Map([['없는 세션', 0]]));
    expect(getSessionUsageWeights(db, [])).toEqual(new Map());
  });

  it('훅 행이 보관 파일로 옮겨져도 전체를 훑은 값과 같다', () => {
    archiveOldData(db, { safeArchiveTs: 86_400_000, store: new FileArchiveStore(getArchiveDir(db)) });
    expect(db.query("SELECT COUNT(*) AS n FROM requests WHERE session_id = 'hook'").get()).toEqual({ n: 0 });
    expect(getSessionUsageWeights(db, IDS)).toEqual(fromFullScan());
    expect(getSessionUsageWeights(db, ['hook']).get('hook')).toBeGreaterThan(0);
  });

  it('여러 세션의 행이 한 보관 파일에 있어도 파일은 한 번만 풀고, 넘기지 않은 세션만 있는 파일은 열지 않는다', () => {
    hook('other', 86_400_000 + 1, 'tool', 'msg_3', [1, 0, 0, 0]);
    archiveOldData(db, { safeArchiveTs: 2 * 86_400_000, store: new FileArchiveStore(getArchiveDir(db)) });
    fromSource();
    const reads = spyOn(FileArchiveStore.prototype, 'readDay');
    try {
      getSessionUsageWeights(db, ['hook', 'none']);
      expect(reads.mock.calls.map(([file]) => file)).toEqual(['1970-01-01.requests.jsonl.zst']);
    } finally {
      reads.mockRestore();
    }
  });

  it('넘기지 않은 세션의 행은 읽지 않는다', () => {
    fromSource();
    const read: string[] = [];
    const query = db.query.bind(db);
    db.query = ((sql: string) => {
      const st = query(sql);
      if (!sql.includes('tokens_input')) return st;
      return { all: (...args: never[]) => { const rows = st.all(...args) as Array<{ session_id: string }>; read.push(...rows.map((r) => `${sql.includes('FROM requests') ? '훅' : '프록시'} ${r.session_id}`)); return rows; } };
    }) as typeof db.query;
    getSessionUsageWeights(db, ['hook', 'proxy', 'both']);
    expect([...new Set(read)].sort()).toEqual(['프록시 both', '프록시 proxy', '훅 both', '훅 hook'].sort());
  });
});

describe('091 덮는 색인', () => {
  beforeEach(fromSource);

  /** 실제로 부른 쿼리와 인자 그대로 계획을 본다. */
  function plans(): string {
    const seen: string[] = [];
    const query = db.query.bind(db);
    db.query = ((sql: string) => {
      const st = query(sql);
      if (!sql.includes('tokens_input')) return st;
      return { all: (...args: never[]) => {
        seen.push(...(db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as Array<{ detail: string }>).map((r) => r.detail));
        return st.all(...args);
      } };
    }) as typeof db.query;
    getSessionUsageWeights(db, IDS);
    db.query = query;
    return seen.join('\n');
  }
  const expectCovering = (plan: string): void => {
    expect(plan).toMatch(/COVERING INDEX idx_proxy_requests_session_usage \(session_id=\?\)/);
    expect(plan).toMatch(/COVERING INDEX idx_requests_session_usage \(session_id=\?\)/);
  };

  it('통계가 없을 때도, ANALYZE 뒤에도 표를 읽지 않고 색인만으로 답한다', () => {
    expectCovering(plans());
    db.exec('ANALYZE');
    expectCovering(plans());
  });

  it('색인이 없어도 값은 같다', () => {
    const before = getSessionUsageWeights(db, IDS);
    db.exec('DROP INDEX idx_requests_session_usage; DROP INDEX idx_proxy_requests_session_usage;');
    expect(getSessionUsageWeights(db, IDS)).toEqual(before);
  });

  it('재시작 전에 SQL 파일로 색인을 미리 만들어도, 그 DB 에 091 이 그대로 들어간다', () => {
    // 실행기는 「already exists」 를 넘어가므로 파일을 직접 실행해 IF NOT EXISTS 를 확인한다.
    const sql = readFileSync(join(import.meta.dir, '../../migrations/091-session-usage-weight-indexes.sql'), 'utf8');
    expect(() => db.exec(sql)).not.toThrow();
    db.exec('DELETE FROM _migrations WHERE version = 91');
    expect(() => runMigrations(db)).not.toThrow();
    expect(db.query('SELECT COUNT(*) AS n FROM _migrations WHERE version = 91').get()).toEqual({ n: 1 });
  });
});
