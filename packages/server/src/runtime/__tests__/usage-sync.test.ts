/**
 * 쓰기 Worker(usage-worker.ts) — 메인 연결로 쓴 기록의 표시를 다른 스레드에서 비우고, 지난 기록을 채우고, 멈추면 더 쓰지 않는가.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProxyRequest, createRequest, createSession, getProjectToolStats, getProxyHourlyStats, getSessionDailyStats, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../../api';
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

describe('열쇠가 없어 담지 못한 글', () => {
  it('Worker 가 뜰 때 다시 담는다', async () => {
    createRequest(db(), { id: 'p', session_id: 's', timestamp: T0, type: 'prompt', prompt_origin: 'human', preview: '하나' });
    db().exec("DELETE FROM recount_queue; INSERT INTO recount_queue VALUES ('find-locked', '', 'p')");
    stop = startUsageSync(db());
    await until(() => count('SELECT COUNT(*) AS n FROM find_texts') === 1 && count('SELECT COUNT(*) AS n FROM recount_queue') === 0);
  });
});

describe('두 합계를 처음 채울 때(094·096)', () => {
  /** 094·096 을 막 적용한 모습 — 호출은 하나도 세지 않았고, 도구는 시간마다 표시만 있다. 25일의 도구 실행 1,000개. */
  function unfilled(): void {
    db().transaction(() => {
      for (let i = 0; i < 1_000; i++) {
        createRequest(db(), { id: `f${i}`, session_id: 's', timestamp: T0 + i * 36 * 60_000, type: 'tool_call', event_type: 'tool', tool_name: i % 3 ? 'Bash' : 'Read',
          duration_ms: i + 1, tokens_confidence: 'high', api_request_id: `msg_f${i}`, tokens_input: i, tokens_output: 1, tokens_total: i + 1 });
      }
    })();
    db().exec("DELETE FROM recount_queue WHERE kind <> 'tools'; DELETE FROM api_calls; DELETE FROM usage_by_session_hour; DELETE FROM metadata WHERE key = 'api_calls_covered_from'");
  }
  const screens = () => [getProjectToolStats(db(), null, T0).sort((a, b) => a.tool_name.localeCompare(b.tool_name)), getSessionDailyStats(db(), { tz: 'UTC' })];
  const covered = () => count("SELECT COUNT(*) AS n FROM metadata WHERE key = 'api_calls_covered_from' AND value = '0'") === 1;

  it('함께 채우는 동안에도 끝난 뒤에도 화면의 값이 원본과 같다', async () => {
    unfilled();
    const { runs, tokens } = db().query('SELECT COUNT(*) AS runs, SUM(tokens_input + tokens_output) AS tokens FROM requests').get() as { runs: number; tokens: number };
    const before = screens();
    stop = startUsageSync(db());
    let during = 0;
    while (!covered() || count('SELECT COUNT(*) AS n FROM recount_queue') > 0) {
      expect(screens()).toEqual(before);
      if (count('SELECT COUNT(*) AS n FROM tool_runs_by_hour') > 0 && count('SELECT COUNT(*) AS n FROM recount_queue') > 0) during++;
      await Bun.sleep(5);
    }
    expect(during).toBeGreaterThan(0);
    expect(screens()).toEqual(before);
    expect(db().query('SELECT SUM(runs) AS runs, SUM(tokens) AS tokens FROM tool_runs_by_hour').get()).toEqual({ runs, tokens });
    expect(db().query('SELECT SUM(calls) AS runs, SUM(tokens_input + tokens_output) AS tokens FROM usage_by_session_hour').get()).toEqual({ runs, tokens });
  }, 30_000);

  it('도구를 세지 못해도 호출 채우기는 끝난다', () => {
    unfilled();
    db().run("CREATE TRIGGER stop_tools BEFORE INSERT ON tool_runs_by_hour BEGIN SELECT RAISE(ABORT, 'boom'); END");
    for (let i = 0; i < 50 && !covered(); i++) expect(usageStep(db(), () => {})).toBe(5000);
    expect(covered()).toBe(true);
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
  /** 5.3.x 의 하루 정리 — usage_kept_from 을 모르고 원본만 지운다. */
  const cleanedByOldVersion = (cutoff: number) => {
    db().run('DELETE FROM requests WHERE timestamp < ?', [cutoff]);
    db().run('DELETE FROM proxy_requests WHERE timestamp < ?', [cutoff]);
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
  it('호출 채우기가 실패해도 찾을 글은 채운다', () => {
    createRequest(db(), { id: 'p', session_id: 's', timestamp: T0, type: 'prompt', prompt_origin: 'human', preview: '하나' });
    add('old');
    db().exec("DELETE FROM recount_queue; DELETE FROM find_texts; DELETE FROM metadata WHERE key IN ('api_calls_covered_from', 'find_texts_covered_from')");
    db().run("CREATE TRIGGER stop_calls BEFORE INSERT ON api_calls BEGIN SELECT RAISE(ABORT, 'boom'); END");
    expect(usageStep(db(), () => {})).toBe(5000);
    expect(count('SELECT COUNT(*) AS n FROM find_texts')).toBe(1);
  });

  it('새 기록이 끊이지 않아도 지난 기록을 채운다', () => {
    add('old');
    db().exec("DELETE FROM recount_queue; DELETE FROM metadata WHERE key = 'api_calls_covered_from'");
    add('new');
    usageStep(db(), () => {});
    expect(count('SELECT COUNT(*) AS n FROM api_calls')).toBe(2);
  });

  it('훅과 도구는 그 주소를 처음 부른 때부터 모은다', async () => {
    const filling = async () => (await (await apiRouter(new Request('http://localhost/api/hook-tools'), db())).json() as { data: { filling: boolean } }).data.filling;
    const fill = () => { for (let i = 0; i < 1_000 && usageStep(db(), () => {}) !== 400; i++); };
    const filled = () => count("SELECT COUNT(*) AS n FROM metadata WHERE key = 'hook_runs_filled'");
    fill();
    expect(filled()).toBe(0);
    expect(await filling()).toBe(true);
    fill();
    expect(filled()).toBe(1);
    expect(await filling()).toBe(false);
  });

  it('할 일이 없으면 쓰지 않고, 실패하면 알린 뒤 길게 쉰다', () => {
    add('a');
    const seen: Array<[string, boolean]> = [];
    const step = () => usageStep(db(), (what, err) => { seen.push([what, err === null]); });
    // 지난 기록을 다 채울 때까지 — 하루 합계는 한 걸음에 하루다.
    const days = Math.ceil((Date.now() - T0) / 86_400_000);
    for (let i = 0; step() !== 400; i++) expect(i).toBeLessThanOrEqual(days);
    const writes = () => count('SELECT total_changes() AS n');
    const before = writes();
    for (let i = 0; i < 20; i++) expect(step()).toBe(400);
    expect(writes()).toBe(before);

    add('b');
    db().run("CREATE TRIGGER stop_calls BEFORE INSERT ON api_calls BEGIN SELECT RAISE(ABORT, 'boom'); END");
    seen.length = 0;
    expect(step()).toBe(5000);
    // 한 종류가 실패해도 나머지는 센다.
    expect(seen).toEqual([['recount of usage', false], ['recount of tools', true], ['recount of find', true], ['api_calls backfill', true], ['find_texts backfill', true], ['day_totals backfill', true], ['forked skills backfill', true], ['count of walls', true], ['count of said', true], ['tools in talks', true], ['hook runs', true], ['usual speed of the day', true], ['collect of code edits', true]]);
    db().run('DROP TRIGGER stop_calls');
    step();
    expect(count('SELECT COUNT(*) AS n FROM api_calls')).toBe(2);
  });
});
