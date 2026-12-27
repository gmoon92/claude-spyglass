/**
 * 쓰기 Worker(usage-worker.ts) — 메인 연결로 쓴 기록의 표시를 다른 스레드에서 비우고, 지난 기록을 채우고, 멈추면 더 쓰지 않는가.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequest, createSession, SpyglassDatabase } from '@spyglass/storage';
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
    stop = startUsageSync(database.getStatus().path);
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
    expect(seen).toEqual([['recount of usage', false]]);
    db().run('DROP TRIGGER stop_calls');
    step();
    expect(count('SELECT COUNT(*) AS n FROM api_calls')).toBe(2);
  });
});
