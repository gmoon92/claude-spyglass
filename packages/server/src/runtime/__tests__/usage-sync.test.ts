/**
 * 쓰기 Worker(usage-worker.ts) — 메인 연결로 쓴 기록의 표시를 다른 스레드에서 비우고, 지난 기록을 채우고, 멈추면 더 쓰지 않는가.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProxyRequest, createRequest, createSession, getProxyHourlyStats, getSessionDailyStats, SpyglassDatabase } from '@spyglass/storage';
import { startUsageSync, usageStep } from '../usage-sync';

const T0 = Date.UTC(2026, 5, 10, 12);
let dir: string;
let database: SpyglassDatabase;
let stop: (() => void) | null = null;

const db = () => database.instance;
const count = (sql: string) => (db().query(sql).get() as { n: number }).n;
const until = async (ok: () => boolean) => { while (!ok()) await Bun.sleep(10); };
const add = (id: string) => createRequest(db(), { id, session_id: 's', timestamp: T0, type: 'tool_call', event_type: 'tool', api_request_id: `msg_${id}`, tokens_input: 1, tokens_output: 2, tokens_total: 3 });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-usage-sync-'));
  database = new SpyglassDatabase({ dbPath: join(dir, 'test.db') });
  createSession(db(), { id: 's', project_name: 'p', started_at: T0 });
});
afterEach(() => {
  stop?.();
  stop = null;
  database.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('쓰기 Worker', () => {
  it('지난 기록을 채우고, 도는 동안 저장한 기록의 표시도 비운다. 멈춘 뒤에는 쓰지 않는다', async () => {
    add('old');
    db().exec("DELETE FROM recount_queue; DELETE FROM metadata WHERE key = 'api_calls_covered_from'");
    stop = startUsageSync(db());
    await until(() => count('SELECT COUNT(*) AS n FROM api_calls') === 1);
    add('new');
    await until(() => count('SELECT COUNT(*) AS n FROM recount_queue') === 0);
    expect(count('SELECT COUNT(*) AS n FROM api_calls')).toBe(2);
    expect(count('SELECT SUM(calls) AS n FROM usage_by_session_hour')).toBe(2);

    stop();
    await Bun.sleep(100);
    add('late');
    await Bun.sleep(600);
    expect(count('SELECT COUNT(*) AS n FROM recount_queue')).toBeGreaterThan(0);
  });
});

describe('5.3.3 으로 되돌렸다가 다시 올린 DB', () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const seed = (id: string, ts: number) => {
    createRequest(db(), { id: `h${id}`, session_id: 's', timestamp: ts, type: 'tool_call', event_type: 'tool', api_request_id: `msg_h${id}`, tokens_input: 1, tokens_output: 2, tokens_total: 3 });
    createProxyRequest(db(), { id: `p${id}`, session_id: 's', timestamp: ts + 1000, method: 'POST', path: '/v1/messages', model: 'opus', api_request_id: `msg_p${id}`, tokens_input: 10, tokens_output: 20 });
  };
  const sums = (before: number) => db().query('SELECT * FROM usage_by_session_hour WHERE hour < ? ORDER BY hour, session_id, model, estimated').all(before);
  const screens = () => [getSessionDailyStats(db(), { tz: 'UTC' }), getProxyHourlyStats(db())];
  const drained = () => until(() => count('SELECT COUNT(*) AS n FROM recount_queue') === 0);
  /** 5.3.3 의 하루 정리 — usage_kept_from 을 모르고 원본만 지운다. 삭제 트리거는 DB 에 남아 있어 표시가 쌓인다. */
  const cleanedByOldVersion = (cutoff: number) => {
    db().run('DELETE FROM requests WHERE timestamp < ?', [cutoff]);
    db().run('DELETE FROM proxy_requests WHERE timestamp < ?', [cutoff]);
    expect(count('SELECT COUNT(*) AS n FROM recount_queue')).toBeGreaterThan(0);
  };

  it('그동안 정리된 날의 합계가 그대로다 — 켠 직후에도, 대기열을 비운 뒤에도', async () => {
    for (let day = 0; day < 6; day++) for (let n = 0; n < 4; n++) seed(`${day}-${n}`, T0 + day * DAY + n * 20 * 60_000);
    stop = startUsageSync(db());
    await drained();
    stop();
    await Bun.sleep(100);
    const before = { sums: sums(T0 + 6 * DAY), screens: screens() };

    // 넷째 날의 첫 시간 가운데까지 지운다 — 잘린 시간의 합계도 줄지 않는다.
    cleanedByOldVersion(T0 + 4 * DAY + 30 * 60_000);
    stop = startUsageSync(db());
    expect(screens()).toEqual(before.screens);
    await drained();
    expect(sums(T0 + 6 * DAY)).toEqual(before.sums);
    expect(screens()).toEqual(before.screens);

    // 되돌린 동안과 그 뒤에 쌓인 기록은 그대로 센다.
    seed('new', T0 + 7 * DAY);
    await drained();
    expect(count(`SELECT SUM(calls) AS n FROM usage_by_session_hour WHERE hour >= ${T0 + 7 * DAY}`)).toBe(2);
  });

  it('원본이 하나도 남지 않아도 합계가 남는다', async () => {
    seed('only', T0);
    stop = startUsageSync(db());
    await drained();
    stop();
    await Bun.sleep(100);
    const before = sums(T0 + DAY);
    cleanedByOldVersion(T0 + DAY);
    stop = startUsageSync(db());
    await drained();
    expect(sums(T0 + DAY)).toEqual(before);
  });
});

describe('한 걸음', () => {
  it('새 기록이 끊이지 않아도 지난 기록을 채운다', () => {
    add('old');
    db().exec("DELETE FROM recount_queue; DELETE FROM metadata WHERE key = 'api_calls_covered_from'");
    add('new');
    usageStep(db(), () => {});
    expect(count('SELECT COUNT(*) AS n FROM api_calls')).toBe(2);
  });

  it('할 일이 없으면 쓰지 않고, 실패하면 알린 뒤 길게 쉰다', () => {
    add('a');
    const seen: Array<[string, boolean]> = [];
    const step = () => usageStep(db(), (what, err) => { seen.push([what, err === null]); });
    step();
    const writes = () => count('SELECT total_changes() AS n');
    const before = writes();
    expect(step()).toBe(400);
    expect(writes()).toBe(before);

    add('b');
    db().run("CREATE TRIGGER stop_calls BEFORE INSERT ON api_calls BEGIN SELECT RAISE(ABORT, 'boom'); END");
    seen.length = 0;
    expect(step()).toBe(5000);
    // 한 종류가 실패해도 나머지는 센다.
    expect(seen).toEqual([['recount of usage', false], ['recount of tools', true]]);
    db().run('DROP TRIGGER stop_calls');
    step();
    expect(count('SELECT COUNT(*) AS n FROM api_calls')).toBe(2);
  });
});
