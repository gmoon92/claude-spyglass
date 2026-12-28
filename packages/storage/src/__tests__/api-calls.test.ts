/**
 * 모델 호출 사실 표(api_calls)와 세션·시간 합계(Migration 094) — 원본을 어떤 순서로 넣고 고치고 지워도 원본에서 센 값과 같은가.
 * 기댓값은 코드와 따로, 원본 전체를 한 번에 보고 정한다(expected).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { drainRecountQueue, type RecountKind } from '../queries/usage/recount-queue';
import { API_CALLS_COVERED_KEY, backfillApiCalls, keepTrimmedSums, USAGE_KEPT_FROM_KEY, USAGE_RECOUNT } from '../queries/usage/api-calls';
import { sessionUsageRows, usageRows, type UsageRow } from '../queries/usage/usage-rows';
import { setMetadata } from '../queries/metadata';
import { getProxyHourlyStats } from '../queries/proxy-stats';
import { getSessionUsageWeights, getTokenUsageByModel, getTokenUsageHourly, getTokenUsageTotals, getTopUsageSessions } from '../queries/request/token-usage';
import { getSessionDailyStats } from '../queries/stats/session-daily';
import { getModelUsageStats } from '../queries/metrics/usage';
import { deleteOldData, pruneSummaryTables } from '../queries/session/retention';

const HOUR = 3_600_000;
/** 정각 2초 앞 — 응답이 정각을 넘긴다. 하루 넘은 행의 삭제는 정리로 보므로 하루 안에 둔다. */
const T0 = Math.floor(Date.now() / HOUR) * HOUR - 20 * HOUR - 2000;
let db: Database;

type Tokens = [number, number, number, number];
interface Hook { id: string; s: string; ts: number; key: string | null; t: Tokens; model?: string | null; agent?: string | null; event?: string }
interface Proxy { id: string; s: string | null; ts: number; key: string | null; t: Tokens; model?: string | null }

const hook = (r: Hook) => db.run(
  `INSERT INTO requests (id, session_id, timestamp, type, event_type, model, agent_id, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
   VALUES (?, ?, ?, 'tool_call', ?, ?, ?, ?, ?, ?, ?, ?)`,
  [r.id, r.s, r.ts, r.event ?? 'tool', r.model ?? 'opus', r.agent ?? null, r.key, ...r.t],
);
const proxy = (r: Proxy) => db.run(
  `INSERT INTO proxy_requests (id, session_id, timestamp, method, path, model, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
   VALUES (?, ?, ?, 'POST', '/v1/messages', ?, ?, ?, ?, ?, ?)`,
  [r.id, r.s, r.ts, r.model ?? 'opus', r.key, ...r.t],
);
const queued = () => (db.query("SELECT COUNT(*) AS n FROM recount_queue WHERE kind = 'usage'").get() as { n: number }).n;
const drain = (limit?: number) => { while (queued() > 0) if (drainRecountQueue(db, [USAGE_RECOUNT], limit) === 0) throw new Error('대기열이 줄지 않는다'); };
const calls = () => db.query('SELECT session_id, call_key, ts, estimated, tokens_input + tokens_output + cache_creation_tokens + cache_read_tokens AS tokens FROM api_calls ORDER BY session_id, call_key').all();
const hours = () => db.query(`SELECT hour, session_id, SUM(calls) AS calls, SUM(tokens_input + tokens_output + cache_creation_tokens + cache_read_tokens) AS tokens,
  SUM(calls * estimated) AS estimated FROM usage_by_session_hour GROUP BY hour, session_id ORDER BY hour, session_id`).all() as Array<{ hour: number; session_id: string; calls: number; tokens: number; estimated: number }>;

interface Row { id: string; s: string; ts: number; key: string; t: string; tokens: number }
/** 원본 전체를 보고 정한 호출 목록. */
function expected(): Array<{ session_id: string; call_key: string; ts: number; estimated: number; tokens: number }> {
  const load = (sql: string): Row[] => (db.query(sql).all() as Array<Omit<Row, 't' | 'tokens'> & { i: number; o: number; c: number; r: number }>)
    .map((x) => ({ id: x.id, s: x.s, ts: x.ts, key: x.key, t: `${x.i}|${x.o}|${x.c}|${x.r}`, tokens: x.i + x.o + x.c + x.r }));
  const cols = `id, COALESCE(session_id, '') AS s, timestamp AS ts, COALESCE(api_request_id, '') AS key,
    COALESCE(tokens_input, 0) AS i, COALESCE(tokens_output, 0) AS o, COALESCE(cache_creation_tokens, 0) AS c, COALESCE(cache_read_tokens, 0) AS r`;
  const proxies = load(`SELECT ${cols} FROM proxy_requests ORDER BY timestamp, id`);
  const hooks = load(`SELECT ${cols} FROM requests WHERE event_type IN ('tool', 'assistant_response') ORDER BY timestamp, id`);
  const out = new Map<string, Row & { estimated: number }>();
  const add = (key: string, r: Row, estimated: number) => {
    const at = `${r.s} ${key}`;
    const was = out.get(at);
    if (!was) out.set(at, { ...r, key, estimated });
    else if (r.tokens > was.tokens) out.set(at, { ...was, t: r.t, tokens: r.tokens });
  };
  for (const p of proxies) add(`p|${p.id}`, p, 0);
  for (const h of hooks) if (h.key && !proxies.some((p) => p.key === h.key)) add(h.key, h, 1);
  const covers = (r: Row, h: Row) => r.s === h.s && r.t === h.t;
  for (const h of hooks) if (!h.key && !proxies.some((p) => covers(p, h)) && !hooks.some((n) => n.key && covers(n, h))) add(`u|${h.t}`, h, 1);
  for (const [at, c] of out) if (c.estimated === 1 && c.tokens === 0) out.delete(at);
  return [...out.values()].map((r) => ({ session_id: r.s, call_key: r.key, ts: r.ts, estimated: r.estimated, tokens: r.tokens }))
    .sort((a, b) => (a.session_id < b.session_id ? -1 : a.session_id > b.session_id ? 1 : a.call_key < b.call_key ? -1 : 1));
}
const expectedHours = () => {
  const out = new Map<string, { hour: number; session_id: string; calls: number; tokens: number; estimated: number }>();
  for (const c of expected()) {
    const hour = Math.floor(c.ts / HOUR) * HOUR;
    const e = out.get(`${hour}|${c.session_id}`) ?? { hour, session_id: c.session_id, calls: 0, tokens: 0, estimated: 0 };
    e.calls++; e.tokens += c.tokens; e.estimated += c.estimated;
    out.set(`${hour}|${c.session_id}`, e);
  }
  return [...out.values()].sort((a, b) => a.hour - b.hour || (a.session_id < b.session_id ? -1 : 1));
};
const same = () => { expect(calls()).toEqual(expected()); expect(hours()).toEqual(expectedHours()); };

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  for (const s of ['a', 'b']) db.run('INSERT INTO sessions (id, project_name, started_at) VALUES (?, ?, ?)', [s, `p-${s}`, T0]);
});
afterEach(() => db.close());

describe('호출 하나에 한 행', () => {
  it('훅이 먼저 와도 프록시 기록이 오면 그 값과 시각으로 바뀐다 — 정각을 넘어도 한 칸에만 든다', () => {
    hook({ id: 'h1', s: 'a', ts: T0, key: 'msg_1', t: [1, 5, 0, 10], agent: 'ag' });
    drain();
    expect(calls()).toEqual([{ session_id: 'a', call_key: 'msg_1', ts: T0, estimated: 1, tokens: 16 }]);
    proxy({ id: 'p1', s: 'a', ts: T0 + 3000, key: 'msg_1', t: [1, 9, 0, 10] });
    drain();
    expect(calls()).toEqual([{ session_id: 'a', call_key: 'p|p1', ts: T0 + 3000, estimated: 0, tokens: 20 }]);
    expect(hours()).toEqual([{ hour: T0 + 2000, session_id: 'a', calls: 1, tokens: 20, estimated: 0 }]);
    expect(db.query('SELECT agent_id FROM api_calls').get()).toEqual({ agent_id: 'ag' });
    same();
  });

  it('번호 없이 잡힌 행은, 네 값이 같고 번호가 있는 행이 오면 빠진다. 그 행이 지워지면 다시 센다', () => {
    hook({ id: 'h1', s: 'a', ts: T0, key: null, t: [1, 5, 0, 10] });
    hook({ id: 'h2', s: 'b', ts: T0, key: null, t: [1, 5, 0, 10] });
    drain();
    expect(calls()).toHaveLength(2);
    proxy({ id: 'p1', s: 'a', ts: T0, key: 'msg_1', t: [1, 5, 0, 10] });
    drain();
    expect(calls()).toMatchObject([{ session_id: 'a', call_key: 'p|p1' }, { session_id: 'b', call_key: 'u|1|5|0|10' }]);
    same();
    db.run("DELETE FROM proxy_requests WHERE id = 'p1'");
    drain();
    expect(calls()).toHaveLength(2);
    same();
  });

  it('번호 없는 행의 짝은 훅에서도 찾는다 — 같은 응답의 프록시 값이 훅과 다를 때', () => {
    hook({ id: 'h1', s: 'a', ts: T0, key: null, t: [1, 5, 0, 10] });
    hook({ id: 'h2', s: 'a', ts: T0, key: 'msg_1', t: [1, 5, 0, 10] });
    proxy({ id: 'p1', s: 'a', ts: T0, key: 'msg_1', t: [1, 9, 0, 10] });
    drain();
    expect(calls()).toEqual([{ session_id: 'a', call_key: 'p|p1', ts: T0, estimated: 0, tokens: 20 }]);
    db.run("DELETE FROM requests WHERE id = 'h2'"); // 짝이 없어지면 다시 드러난다
    drain();
    expect(calls()).toHaveLength(2);
    same();
  });

  it('도중에 프록시를 켠 세션은 응답마다 정한다 — 프록시에 없는 응답은 훅으로 센다', () => {
    hook({ id: 'h1', s: 'a', ts: T0, key: 'msg_1', t: [1, 1, 0, 0] });
    hook({ id: 'h2', s: 'a', ts: T0 + 9000, key: 'msg_2', t: [2, 2, 0, 0] });
    proxy({ id: 'p2', s: 'a', ts: T0 + 9000, key: 'msg_2', t: [2, 2, 0, 0] });
    drain();
    expect(calls()).toMatchObject([{ call_key: 'msg_1', estimated: 1 }, { call_key: 'p|p2', estimated: 0 }]);
    same();
  });

  it('토큰이 모두 0 인 훅 행은 세지 않는다. 프록시 행은 0 이어도 호출이다(오류 응답)', () => {
    hook({ id: 'h1', s: 'a', ts: T0, key: null, t: [0, 0, 0, 0] });
    hook({ id: 'h2', s: 'a', ts: T0, key: 'msg_0', t: [0, 0, 0, 0] });
    proxy({ id: 'p1', s: 'a', ts: T0, key: 'req_1', t: [0, 0, 0, 0] });
    drain();
    expect(calls()).toMatchObject([{ call_key: 'p|p1', estimated: 0, tokens: 0 }]);
    same();
  });

  it('비우기 전에 프록시 값이 바뀌어도, 옛 값에 가려졌던 번호 없는 행이 드러난다', () => {
    proxy({ id: 'p1', s: 'a', ts: T0, key: 'msg_1', t: [1, 5, 0, 10] });
    hook({ id: 'h1', s: 'a', ts: T0, key: null, t: [1, 5, 0, 10] });
    drainRecountQueue(db, [{ ...USAGE_RECOUNT, pick: (d) => d.query("SELECT session_id, item FROM recount_queue WHERE item LIKE 'u|%'").all() as never }]);
    expect(calls()).toEqual([]);
    db.run("UPDATE proxy_requests SET tokens_output = 9 WHERE id = 'p1'");
    drain();
    expect(calls()).toHaveLength(2);
    same();
  });

  it('한 응답에 Skill·Agent 행이 있어도 그 응답의 모델은 부른 쪽의 것이다 — 채우기 전에도', () => {
    // Skill·Agent 행에는 불러낸 쪽의 모델이 적힌다.
    for (const [n, key] of ['msg_1', null].entries()) {
      hook({ id: `s${n}`, s: 'a', ts: T0, key, t: [n + 1, 9, 0, 0], model: 'haiku' });
      hook({ id: `b${n}`, s: 'a', ts: T0 + 1, key, t: [n + 1, 9, 0, 0], model: 'opus' });
    }
    hook({ id: 'only', s: 'a', ts: T0, key: 'msg_2', t: [5, 9, 0, 0], model: 'sonnet' });
    db.run("UPDATE requests SET tool_name = CASE WHEN id = 'only' THEN 'Skill' WHEN id LIKE 's%' THEN 'Agent' ELSE 'Bash' END");
    const byModel = () => getTokenUsageByModel(db).map((r) => [r.model, r.requests]).sort();
    drain();
    expect(byModel()).toEqual([['opus', 2], ['sonnet', 1]]);
    unfilled();
    expect(byModel()).toEqual([['opus', 2], ['sonnet', 1]]);
  });

  it('프롬프트 행과 진행 중인 도구 행은 세지 않고, 끝나면 센다', () => {
    hook({ id: 'h1', s: 'a', ts: T0, key: null, t: [0, 0, 0, 0], event: 'pre_tool' });
    drain();
    expect(calls()).toEqual([]);
    db.run("UPDATE requests SET event_type = 'tool', api_request_id = 'msg_1', tokens_input = 7 WHERE id = 'h1'");
    drain();
    expect(calls()).toMatchObject([{ call_key: 'msg_1', tokens: 7 }]);
  });
});

/** 씨앗이 같으면 같은 순서 — 실패를 다시 볼 수 있게. */
function random(seed: number): (n: number) => number {
  let x = seed;
  return (n) => { x = (x * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((x / 2_147_483_648) * n); };
}

it('아무 순서로 넣고 고치고 지우며 중간중간 비워도, 원본에서 한 번에 센 것과 같다', () => {
  for (let seed = 1; seed <= 60; seed++) {
    db.run('DELETE FROM requests'); db.run('DELETE FROM proxy_requests');
    drain();
    const pick = random(seed);
    // 값의 가짓수를 줄여 번호·네 값이 자주 겹치게 한다.
    const tokens = (): Tokens => [pick(2), pick(3), 0, pick(2)];
    const key = () => [null, 'msg_1', 'msg_2', 'msg_3', 'req_9'][pick(5)];
    const ts = () => T0 + pick(4) * 1000;
    for (let n = 0; n < 40; n++) {
      const id = `x${pick(12)}`;
      const s = ['a', 'b'][pick(8) === 0 ? 1 : 0];
      const table = pick(2) ? 'requests' : 'proxy_requests';
      const exists = db.query(`SELECT 1 FROM ${table} WHERE id = ?`).get(id);
      if (!exists && table === 'requests') hook({ id, s, ts: ts(), key: key(), t: tokens(), event: ['tool', 'assistant_response', 'prompt'][pick(3)] });
      else if (!exists) proxy({ id, s, ts: ts(), key: key(), t: tokens() });
      else if (pick(3) === 0) db.run(`DELETE FROM ${table} WHERE id = ?`, [id]);
      else {
        const t = tokens();
        db.run(`UPDATE ${table} SET api_request_id = ?, timestamp = ?, tokens_input = ?, tokens_output = ?, cache_read_tokens = ? WHERE id = ?`, [key(), ts(), t[0], t[1], t[3], id]);
      }
      if (pick(3) === 0) drain(1 + pick(3));
    }
    drain(1 + pick(5));
    try { same(); } catch (err) { throw new Error(`씨앗 ${seed}`, { cause: err }); }
  }
});

describe('보존 기간과 대기열', () => {
  it('보존 기간이 지나 원본을 지워도 합계와 프로젝트 이름은 남는다', () => {
    hook({ id: 'h1', s: 'a', ts: T0, key: 'msg_1', t: [1, 5, 0, 10] });
    drain();
    const before = hours();
    deleteOldData(db, T0 + 24 * HOUR);
    db.run("DELETE FROM sessions WHERE id = 'a'");
    expect(db.query('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n: 0 });
    expect(queued()).toBe(0);
    expect(calls()).toEqual([]);
    expect(hours()).toEqual(before);
    expect(db.query('SELECT project_name FROM usage_by_session_hour').get()).toEqual({ project_name: 'p-a' });
    // 합계는 요약 보존 기간까지만 둔다.
    expect(pruneSummaryTables(db, T0 + 300 * 24 * HOUR, 365).usage_by_session_hour).toBe(0);
    expect(pruneSummaryTables(db, T0 + 366 * 24 * HOUR, 365).usage_by_session_hour).toBe(1);
  });

  it('한 시간의 가운데서 잘라도 그 시간의 합계는 줄지 않고, 뒤의 기록은 원본에서 센 것과 같다', () => {
    hook({ id: 'h1', s: 'a', ts: T0 + 2000 + 60_000, key: 'msg_1', t: [1, 5, 0, 10] });
    hook({ id: 'h2', s: 'a', ts: T0 + 2000 + 120_000, key: 'msg_2', t: [2, 5, 0, 10] });
    drain();
    const before = hours();
    const cutoff = T0 + 2000 + 90_000;
    deleteOldData(db, cutoff);
    db.run("UPDATE requests SET tokens_output = 6 WHERE id = 'h2'"); // 남은 행이 바뀌어도 잘린 시간은 다시 세지 않는다
    drain();
    expect(hours()).toEqual(before);
    expect(calls()).toEqual(expected());
    expect(usageRows(db, cutoff).map((c) => c.output)).toEqual([6]);
  });

  it('홈 「전체」(모델별 사용량·비싼 세션)는 지운 날의 합계까지 세고, 다른 「전체」 는 원본이 남은 기간만 센다', () => {
    const DAY = 24 * HOUR;
    const now = Date.now();
    const cutoff = Math.floor(now / HOUR) * HOUR - 15 * DAY + 90_000; // 시간의 가운데
    db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('gone', 'p-gone', ?)", [cutoff - 5 * DAY]);
    proxy({ id: 'g1', s: 'gone', ts: cutoff - 5 * DAY, key: 'msg_g1', t: [1000, 0, 0, 0], model: 'haiku' });
    hook({ id: 'g2', s: 'gone', ts: cutoff - 4 * DAY, key: 'msg_g2', t: [500, 0, 0, 0], model: 'haiku' });
    proxy({ id: 'cut1', s: 'a', ts: cutoff - 30_000, key: 'msg_cut1', t: [40, 0, 0, 0] }); // 잘리는 시간의 앞
    proxy({ id: 'cut2', s: 'a', ts: cutoff + 30_000, key: 'msg_cut2', t: [2, 0, 0, 0] }); // 같은 시간의 뒤
    proxy({ id: 'new', s: 'b', ts: now - DAY, key: 'msg_new', t: [7, 0, 0, 0] });
    drain();
    const home = () => ({ models: getModelUsageStats(db), top: getTopUsageSessions(db, {}, 9).map(({ session_id, weight, tokens }) => ({ session_id, weight, tokens })) });
    const list = () => Object.fromEntries(getSessionUsageWeights(db, ['gone', 'a', 'b'])); // 세션 목록·상세의 「사용량」
    const same = () => expect(list()).toEqual(Object.fromEntries(home().top.map((s) => [s.session_id, s.weight])));
    const week = () => ({ models: getModelUsageStats(db, now - 7 * DAY, now), top: getTopUsageSessions(db, { fromTs: now - 7 * DAY, toTs: now }) });
    const [all, seven] = [home(), week()];
    expect(all.top.map((s) => [s.session_id, s.tokens])).toEqual([['gone', 1500], ['a', 42], ['b', 7]]);
    same();

    deleteOldData(db, cutoff);
    drain();

    expect(home()).toEqual(all);
    same();
    expect(week()).toEqual(seven);
    // 다른 화면의 「전체」 는 그대로 — 남은 원본만.
    expect(getTokenUsageTotals(db).tokens_total).toBe(9);
    expect(getTokenUsageByModel(db).map((m) => m.model)).toEqual(['opus']);
    // 세션 행이 지워진 세션만 요약에 복사해 둔 프로젝트 이름이 붙는다.
    expect(db.query("SELECT 1 FROM sessions WHERE id = 'gone'").get()).toBeNull();
    expect(getTopUsageSessions(db, {}, 9).map((s) => s.project_name)).toEqual(['p-gone', undefined, undefined]);
    // 지운 날에 뒤늦게 온 기록은 비우기 전에도 뒤에도 더하지 않는다.
    hook({ id: 'late', s: 'gone', ts: cutoff - 4 * DAY, key: 'msg_late', t: [9999, 0, 0, 0], model: 'haiku' });
    expect(home()).toEqual(all);
    same();
    drain();
    expect(home()).toEqual(all);
  });

  it('지우는 경계는 앞으로 돌아가지 않는다', () => {
    deleteOldData(db, T0);
    deleteOldData(db, T0 - HOUR);
    expect(db.query('SELECT value FROM metadata WHERE key = ?').get(USAGE_KEPT_FROM_KEY)).toEqual({ value: String(T0) });
  });

  it('한 종류가 실패하면 그 묶음만 되돌리고 표시를 남긴다. 다른 종류는 계속한다', () => {
    hook({ id: 'h1', s: 'a', ts: T0, key: 'msg_1', t: [1, 5, 0, 10] });
    db.run("INSERT INTO recount_queue VALUES ('other', '', 'x')");
    const broken: RecountKind = { kind: 'other', recount: (d) => { d.run("DELETE FROM sessions WHERE id = 'b'"); throw new Error('boom'); } };
    expect(drainRecountQueue(db, [broken, USAGE_RECOUNT])).toBe(1);
    expect(db.query("SELECT kind FROM recount_queue WHERE kind IN ('other', 'usage')").all()).toEqual([{ kind: 'other' }]);
    expect(db.query("SELECT 1 AS ok FROM sessions WHERE id = 'b'").get()).toEqual({ ok: 1 });
    expect(calls()).toHaveLength(1);
  });
});

/** 자료 하나 — 번호·네 값이 겹치고 여러 시간에 걸친다. */
function fill(seed: number, rows: number): void {
  const pick = random(seed);
  for (let n = 0; n < rows; n++) {
    const t: Tokens = [pick(3), pick(5), pick(2), pick(4)];
    const key = pick(3) === 0 ? null : `msg_${pick(rows)}`;
    const ts = T0 + pick(6 * HOUR);
    if (pick(2)) hook({ id: `h${n}`, s: ['a', 'b'][pick(2)], ts, key, t });
    else proxy({ id: `p${n}`, s: [null, 'a', 'b'][pick(3)], ts, key, t });
  }
}

describe('채우기', () => {
  it('트리거로 센 것과 같다 — 최신부터 조금씩, 다 채우면 0', () => {
    fill(7, 300);
    drain();
    const byTrigger = [calls(), hours()];
    db.exec(`DELETE FROM api_calls; DELETE FROM usage_by_session_hour; DELETE FROM recount_queue; DELETE FROM metadata WHERE key = '${API_CALLS_COVERED_KEY}'`);
    let steps = 1;
    while (!backfillApiCalls(db, 40)) steps++;
    expect(steps).toBeGreaterThan(3);
    expect([calls(), hours()]).toEqual(byTrigger);
    same();
  });
});

/** 채우기 전으로 되돌린다 — 옛 요약에서 옮긴 프록시 몫만 있는 상태(094 직후). */
function unfilled(): void {
  drain();
  db.exec(`DELETE FROM usage_by_session_hour WHERE estimated = 1; DELETE FROM api_calls; DELETE FROM metadata WHERE key = '${API_CALLS_COVERED_KEY}'`);
}

describe('채우는 동안', () => {
  const daily = () => getSessionDailyStats(db, { tz: 'UTC' }).map((r) => [r.date, r.session_id, r.requests, r.tokens_total]);
  const now = () => ({ totals: getTokenUsageTotals(db), byModel: getTokenUsageByModel(db), hourly: getTokenUsageHourly(db), top: getTopUsageSessions(db, {}, 9), daily: daily(), proxy: getProxyHourlyStats(db) });

  it('어느 걸음에서 읽어도 다 채운 뒤와 값이 같다 — 덜 센 값을 보이지 않는다', () => {
    fill(7, 300);
    drain();
    const done = now();
    unfilled();
    expect(now()).toEqual(done);
    let steps = 0;
    // 첫 걸음은 지금 시간까지 채우므로, 지난 자료에서는 한 걸음씩 보게 경계를 먼저 둔다.
    setMetadata(db, API_CALLS_COVERED_KEY, String(T0 + 7 * HOUR));
    for (let ended = false; !ended; steps++) {
      ended = backfillApiCalls(db, 40);
      expect(now()).toEqual(done);
    }
    expect(steps).toBeGreaterThan(3);
    same();
  });

  it('채우는 도중에 들어오고 고쳐진 기록도 맞다', () => {
    fill(9, 300);
    unfilled();
    setMetadata(db, API_CALLS_COVERED_KEY, String(T0 + 7 * HOUR));
    backfillApiCalls(db, 40);
    hook({ id: 'late', s: 'a', ts: T0 + 5 * HOUR, key: 'msg_late', t: [100, 0, 0, 0] });
    db.run('UPDATE requests SET tokens_output = 50 WHERE id IN (SELECT id FROM requests ORDER BY id LIMIT 20)');
    drain();
    while (!backfillApiCalls(db, 40)) drain();
    same();
  });

  it('원본의 앞부분이 이미 지워진 시간은 옛 요약의 프록시 몫을 지킨다', () => {
    const H = T0 + 2000 - 30 * 24 * HOUR;
    proxy({ id: 'p1', s: 'a', ts: H + 60_000, key: 'msg_1', t: [1, 0, 0, 0] });
    proxy({ id: 'p2', s: 'a', ts: H + 120_000, key: 'msg_2', t: [2, 0, 0, 0] });
    hook({ id: 'h3', s: 'a', ts: H + 180_000, key: 'msg_3', t: [4, 0, 0, 0] });
    unfilled();
    db.run("DELETE FROM proxy_requests WHERE id = 'p1'");
    db.run('DELETE FROM recount_queue');
    while (!backfillApiCalls(db)) { /* 한 걸음씩 */ }
    expect(hours()).toMatchObject([{ calls: 3, tokens: 7, estimated: 1 }]);
    db.run("UPDATE requests SET tokens_input = 5 WHERE id = 'h3'"); // 잘린 시간은 남은 원본의 몫만 다시 센다
    drain();
    expect(hours()).toMatchObject([{ calls: 3, tokens: 8 }]);
  });
});

describe('원본이 없는 시간의 합계는 비우지 않는다 — 옛 시각의 행이 하나 섞여 있어도', () => {
  const DAY = 24 * HOUR;
  /** 열흘의 프록시·훅 기록. 하루에 넷씩. */
  const tenDays = () => {
    for (let i = 0; i < 40; i++) {
      const ts = Date.now() - 12 * DAY + i * 6 * HOUR;
      if (i % 2) proxy({ id: `p${i}`, s: 'a', ts, key: `msg_${i}`, t: [i, 1, 0, 0] });
      else hook({ id: `h${i}`, s: 'a', ts, key: `msg_${i}`, t: [i, 1, 0, 0] });
    }
  };
  const cutoff = () => Date.now() - 7 * DAY;
  /** 5.3.4 의 하루 정리 — 경계를 적지 않고 원본만 지운다. 가장 이른 행 하나는 뒤늦게 다시 들어온 것으로 남긴다. */
  const cleanedByOldVersion = () => {
    db.run("DELETE FROM requests WHERE timestamp < ? AND id <> 'h0'", [cutoff()]);
    db.run('DELETE FROM proxy_requests WHERE timestamp < ?', [cutoff()]);
  };

  it('옛 요약만 남은 날들을 채우기가 지나가도 남는다', () => {
    tenDays();
    unfilled(); // 옛 요약은 프록시 몫만 갖고 있다
    const before = hours();
    cleanedByOldVersion();
    while (!backfillApiCalls(db, 3)) { /* 한 걸음씩 */ }
    drain();
    const after = new Map(hours().map((h) => [`${h.hour}|${h.session_id}`, h]));
    for (const h of before) expect(after.get(`${h.hour}|${h.session_id}`)).toMatchObject({ calls: h.calls, tokens: h.tokens });
  });

  it('다 센 뒤에 옛 판이 지운 날들을 대기열이 비우지 않는다', () => {
    tenDays();
    drain();
    const before = hours();
    cleanedByOldVersion();
    keepTrimmedSums(db);
    drain();
    expect(hours()).toEqual(before);
    hook({ id: 'late', s: 'a', ts: Date.now() - 11 * DAY, key: 'msg_late', t: [100, 0, 0, 0] }); // 지워진 날에 행이 뒤늦게 들어온다
    drain();
    const sum = (rows: ReturnType<typeof hours>) => rows.reduce((n, h) => n + h.tokens, 0);
    expect(sum(hours())).toBeGreaterThanOrEqual(sum(before));
  });
});

describe('094 를 다시 실행해도(적용 기록이 뒤로 간 DB)', () => {
  const rerun = (from: number) => {
    db.run('DELETE FROM _migrations WHERE version >= ?', [from]);
    db.run(`PRAGMA user_version = ${from - 1}`);
    runMigrations(db);
  };
  const state = () => [hours(), calls(), db.query("SELECT * FROM recount_queue WHERE kind = 'usage' ORDER BY session_id, item").all(),
    db.query("SELECT * FROM metadata WHERE key LIKE 'api_calls%' OR key = 'usage_kept_from' ORDER BY key").all(), getProxyHourlyStats(db), getSessionDailyStats(db, { tz: 'UTC' })];

  it('다 채운 DB, 채우는 중인 DB, 원본이 지워진 DB 의 값이 그대로다', () => {
    fill(5, 200);
    db.run("UPDATE proxy_requests SET response_time_ms = 700, first_token_ms = 90, cost_usd = 0.5, is_stream = 1, status_code = 500");
    drain();
    const same = () => {
      const before = state();
      for (const from of [94, 94, 72]) { // 72: 옛 요약 표를 만든 파일부터
        rerun(from);
        expect(state()).toEqual(before);
      }
    };
    same();
    setMetadata(db, API_CALLS_COVERED_KEY, String(T0 + 3 * HOUR));
    same();
    setMetadata(db, API_CALLS_COVERED_KEY, '0');
    deleteOldData(db, T0 + 2 * HOUR);
    same();
    hook({ id: 'later', s: 'a', ts: T0 + 5 * HOUR, key: 'msg_later', t: [1, 1, 1, 1] }); // 트리거도 살아 있다
    expect(queued()).toBe(1);
  });
});

describe('기간별 읽기', () => {
  const add = (rows: UsageRow[]) => rows.reduce((t, r) => ({ calls: t.calls + r.calls, tokens: t.tokens + r.input + r.output + r.cacheCreation + r.cacheRead }), { calls: 0, tokens: 0 });
  const inRange = (from: number, to: number) => expected().filter((c) => c.ts >= from && c.ts <= to).reduce((t, c) => ({ calls: t.calls + 1, tokens: t.tokens + c.tokens }), { calls: 0, tokens: 0 });

  it('어느 경계로 묻든 원본에서 센 합과 같다 — 정각, 정각이 아닌 때, 한 시간 안', () => {
    fill(11, 400);
    drain();
    const H = T0 + 2000; // 정각
    for (const [from, to] of [[H, H + 2 * HOUR - 1], [H + 1, H + 3 * HOUR], [T0 + 500, T0 + 1500], [H + 60_000, H + 120_000], [T0, T0 + 5.5 * HOUR]]) {
      expect(add(usageRows(db, from, to))).toEqual(inRange(from, to));
    }
    expect(add(usageRows(db))).toEqual(inRange(0, Number.MAX_SAFE_INTEGER));
    expect(add(sessionUsageRows(db, ['a'])).calls).toBe(expected().filter((c) => c.session_id === 'a').length);
  });

  it('아직 비우지 않은 기록도 바로 보인다 — 고친 것은 옛 값을 뺀다', () => {
    fill(13, 200);
    drain();
    hook({ id: 'new', s: 'a', ts: T0 + HOUR, key: 'msg_new', t: [100, 0, 0, 0] });
    proxy({ id: 'new', s: 'a', ts: T0 + 2 * HOUR, key: 'msg_new', t: [100, 7, 0, 0] });
    db.run("UPDATE requests SET tokens_output = 50 WHERE id IN (SELECT id FROM requests ORDER BY id LIMIT 20)");
    db.run('DELETE FROM proxy_requests WHERE id IN (SELECT id FROM proxy_requests ORDER BY id LIMIT 20)');
    expect(queued()).toBeGreaterThan(0);
    for (const [from, to] of [[T0, T0 + 1.5 * HOUR], [T0 + 1.5 * HOUR, T0 + 6 * HOUR]]) expect(add(usageRows(db, from, to))).toEqual(inRange(from, to));
    expect(add(sessionUsageRows(db, ['a', 'b'])).calls).toBe(expected().filter((c) => c.session_id !== '').length);
  });

  it('기간의 시작이 한 응답의 프록시 기록과 훅 기록 사이여도 한쪽 기간에만 든다', () => {
    // 손으로 센 값: 12:00:10 에 시작한 응답 하나(1+9+90 = 100 토큰). 훅은 번호 없이 12:00:40 에 적혔다.
    const start = T0 + 2000;
    proxy({ id: 'p1', s: 'a', ts: start + 10_000, key: 'msg_1', t: [1, 9, 0, 90] });
    hook({ id: 'h1', s: 'a', ts: start + 40_000, key: null, t: [1, 9, 0, 90] });
    const cut = start + 20_000;
    for (const settle of [() => {}, drain]) {
      settle();
      expect(add(usageRows(db, start, cut - 1))).toEqual({ calls: 1, tokens: 100 });
      expect(add(usageRows(db, cut, start + HOUR))).toEqual({ calls: 0, tokens: 0 });
    }
  });
});
